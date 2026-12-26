import { checkBlocks, matchesToken, rowPrefixEnd } from './byte-validation';
import {
  COMMA,
  ascii,
  C_INT32_MIN,
  punctuationSize,
  unsigned,
  byteLayout,
  type ByteLayout,
  type TextFormat,
} from './source-layout';
import { INT32_MIN, type ExportResult, type TypeInfo } from './settings';

const ENCODING_CHUNK_CHARACTERS = 64 * 1024;
const NON_ASCII = /\P{ASCII}/u;

export interface TextSource {
  parts: string[];
  separator: string;
}

export function joinSource(source: TextSource): string {
  return source.parts.join(source.separator) + '\n';
}

/** ASCII source takes the fast path; count other UTF-8 text without a temporary byte buffer. */
function utf8Length(text: string): number {
  if (!NON_ASCII.test(text)) return text.length;
  let length = 0;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    if (code < 0x80) length++;
    else if (code < 0x800) length += 2;
    else if (
      code >= 0xd800 &&
      code <= 0xdbff &&
      index + 1 < text.length &&
      text.charCodeAt(index + 1) >= 0xdc00 &&
      text.charCodeAt(index + 1) <= 0xdfff
    ) {
      length += 4;
      index++;
    } else length += 3;
  }
  return length;
}

/** Encode bounded row groups directly into one exact-size final buffer. */
export function encodeSource(source: TextSource): { bytes: Uint8Array; text?: string } {
  const separatorCount = source.parts.length - 1;
  const characterCount =
    source.parts.reduce((total, part) => total + part.length, 1) + separatorCount * source.separator.length;
  const encoder = new TextEncoder();
  if (characterCount <= ENCODING_CHUNK_CHARACTERS) {
    const text = joinSource(source);
    return { text, bytes: encoder.encode(text) };
  }
  const byteCount =
    source.parts.reduce((total, part) => total + utf8Length(part), 1) +
    separatorCount * utf8Length(source.separator);
  const bytes = new Uint8Array(byteCount);
  let offset = 0;
  let groupCharacters = 0;
  let group: string[] = [];
  const flush = (): void => {
    if (groupCharacters === 0) return;
    const text = group.join('');
    const result = encoder.encodeInto(text, bytes.subarray(offset));
    if (result.read !== text.length) throw new Error('The source text exceeded its UTF-8 buffer.');
    offset += result.written;
    group = [];
    groupCharacters = 0;
  };
  for (let index = 0; index < source.parts.length; index++) {
    const part = source.parts[index]!;
    const ending = index + 1 === source.parts.length ? '\n' : source.separator;
    // Each source row has at most 4096 Int32 literals, well below this bound.
    if (groupCharacters + part.length + ending.length > ENCODING_CHUNK_CHARACTERS) flush();
    group.push(part, ending);
    groupCharacters += part.length + ending.length;
  }
  flush();
  if (offset !== bytes.length) throw new Error('The source text did not fill its UTF-8 buffer.');
  return { bytes };
}

// Cover all 16-bit magnitudes, including unsigned memory directives.
const decimalWidths = new Uint8Array(65536);
for (let n = 1, start = 0; start < decimalWidths.length; n++) {
  const end = 10 ** n;
  decimalWidths.fill(n, start, end);
  start = end;
}

function decimalSize(n: number) {
  const m = Math.abs(n);
  const sign = n < 0 ? 1 : 0;
  if (m < 65536) return sign + decimalWidths[m]!;
  if (m < 1000000) return sign + (m < 100000 ? 5 : 6);
  return sign + (m < 10000000 ? 7 : m < 100000000 ? 8 : m < 1000000000 ? 9 : 10);
}

// Pack ASCII digits in DataView's default big-endian order, preserving interior zeroes.
const decimalPairs = Uint16Array.from(
  { length: 100 },
  (_, i) => ((48 + Math.floor(i / 10)) << 8) | (48 + (i % 10)),
);

const decimalGroups = new Uint32Array(10000);
for (let i = 0; i < decimalGroups.length; i++) {
  decimalGroups[i] = (decimalPairs[Math.floor(i / 100)]! << 16) | decimalPairs[i % 100]!;
}

function prependDecimal(view: DataView, cursor: number, value: number) {
  let n = Math.abs(value);
  while (n >= 10000) {
    const high = (n / 10000) >>> 0;
    view.setUint32(cursor - 4, decimalGroups[n - high * 10000]!);
    cursor -= 4;
    n = high;
  }
  if (n < 10) view.setUint8(--cursor, 48 + n);
  else if (n < 100) {
    cursor -= 2;
    view.setUint16(cursor, decimalPairs[n]!);
  } else if (cursor >= 4) {
    // For three digits, the next sign, separator or header overwrites the padding byte.
    view.setUint32(cursor - 4, decimalGroups[n]!);
    cursor -= n < 1000 ? 3 : 4;
  } else {
    view.setUint16(1, decimalPairs[n % 100]!);
    view.setUint8(0, 48 + ((n / 100) >>> 0));
    cursor = 0;
  }
  if (value < 0) view.setUint8(--cursor, 45);
  return cursor;
}

function prependText(bytes: Uint8Array, end: number, text: string) {
  const offset = end - text.length;
  ascii(bytes, offset, text);
  return offset;
}

// A nonzero leading digit makes the accumulator strictly increasing. Once
// it reaches the expected magnitude the next byte must be punctuation.
// Even a malformed Int32 literal needs at most ten digits to reach that bound.
function decimalEnd(bytes: Uint8Array, offset: number, value: number) {
  if (value < 0 && bytes[offset++] !== 45) return -1;
  const magnitude = Math.abs(value);
  let actual = bytes[offset++]! - 48;
  if (actual === 0) return magnitude === 0 ? offset : -1;
  if (!(actual >= 1 && actual <= 9)) return -1;
  while (actual < magnitude) {
    const digit = bytes[offset++]! - 48;
    if (!(digit >= 0 && digit <= 9)) return -1;
    actual = actual * 10 + digit;
  }
  return actual === magnitude ? offset : -1;
}

// Compare the entire verified separator and literal. Two four-byte reads
// cover spans of 4–8 bytes, overlapping for the shorter ones.
function repeatedEntries(
  view: DataView,
  offset: number,
  size: number,
  values: Int32Array,
  index: number,
  limit: number,
) {
  if (size < 4 || size > 8) return 0;
  let next = index;
  while (++next < limit && values[next] === values[index]) {
    if (
      offset + size > view.byteLength ||
      view.getInt32(offset) !== view.getInt32(offset - size) ||
      view.getInt32(offset + size - 4) !== view.getInt32(offset - 4)
    )
      return -1;
    offset += size;
  }
  return next - index - 1;
}

/** Validate decimal digits and C's signed minimum directly from the file. */
export function matchesDecimalList(values: Int32Array, bytes: Uint8Array, layout: ByteLayout) {
  // Wide values change frequently and often exceed the eight-byte comparison window.
  const view = layout.width !== 4 && new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const { memoryWidth, c, tail, columns, space } = layout;
  return checkBlocks(values.length, bytes, tail, (start, end, offset) => {
    // A block can start partway through a row. Locate the first boundary once.
    let nextRow = Math.ceil(start / columns) * columns;
    for (let i = start; i < end; i++) {
      const begin = offset;
      const rowStart = i === nextRow;
      if (rowStart) {
        offset = rowPrefixEnd(bytes, offset, i, layout);
        if (offset < 0) return -1;
        nextRow += columns;
      } else {
        if (bytes[offset++] !== COMMA) return -1;
        if (space && bytes[offset++] !== space) return -1;
      }
      const n = memoryWidth ? unsigned(values[i]!, memoryWidth) : values[i]!;
      if (c && n === INT32_MIN) {
        if (!matchesToken(bytes, offset, C_INT32_MIN)) return -1;
        offset += C_INT32_MIN.length;
        continue;
      }
      offset = decimalEnd(bytes, offset, n);
      if (offset < 0) return -1;
      // Row prefixes are distinct. Stop before the next row or validation yield.
      if (view && !rowStart) {
        const size = offset - begin;
        const repeats = repeatedEntries(view, offset, size, values, i, Math.min(end, nextRow));
        if (repeats < 0) return -1;
        offset += size * repeats;
        i += repeats;
      }
    }
    return offset;
  });
}

// One table covers signed literals and unsigned memory directives. Allocate it
// only on the first large 16-bit decimal export per worker.
let wordTable: readonly [Uint32Array, Uint32Array] | undefined;

function wordDigits() {
  if (wordTable) return wordTable;
  const highDigits = new Uint32Array(98304);
  const lowDigits = new Uint32Array(98304);
  for (let index = 0; index < highDigits.length; index++) {
    const value = index - 32768;
    const n = Math.abs(value);
    const width = decimalWidths[n]!;
    // The upper byte holds the length. The two low bytes are "-1" through "-6"
    // for five-digit magnitudes, or just "-" for four-digit negatives.
    // Earlier punctuation or values overwrite all unused leading bytes.
    highDigits[index] = ((width + (value >>> 31)) << 24) | (width === 5 ? 0x2d30 + ((n / 10000) >>> 0) : 45);
    // XOR changes the preceding ASCII zero (0x30) to a minus (0x2d).
    lowDigits[index] = decimalGroups[n % 10000]! ^ (value < 0 && width < 4 ? 0x1d << (width * 8) : 0);
  }

  wordTable = [highDigits, lowDigits];
  return wordTable;
}

// A byte literal fits in three ASCII bytes. Store its length in the high
// byte, followed by its three zero-padded digits in display order.
const byteDigits = new Uint32Array(256);
for (let n = 0; n < byteDigits.length; n++) {
  byteDigits[n] = (decimalWidths[n]! << 24) | (decimalGroups[n]! & 0xffffff);
}

function checkedDecimal(bytes: Uint8Array, offset: number) {
  if (offset !== 0) throw new Error('Decimal size mismatch.');
  return bytes;
}

function compactList(
  values: Int32Array,
  layout: ByteLayout,
  mask: number,
  bias: number,
  high: Uint32Array,
  low?: Uint32Array,
) {
  const { head, row, tail, columns, space } = layout;
  let length = punctuationSize(layout, values.length);
  for (let i = 0; i < values.length; i++) length += high[(values[i]! & mask) + bias]! >>> 24;
  const bytes = new Uint8Array(length);
  const view = new DataView(bytes.buffer);
  bytes[length - 1] = 10;
  let offset = prependText(bytes, length - 1, tail);
  let rowStart = Math.floor((values.length - 1) / columns) * columns;
  let rowEnd = offset;
  const separator = (COMMA << 8) | space;
  for (let i = values.length - 1; i >= 0; i--) {
    const n = values[i]! & mask;
    const index = n + bias;
    const prefix = high[index]!;
    if (offset >= 6) {
      if (low) {
        view.setUint32(offset - 4, low[index]!);
        view.setUint16(offset - 6, prefix);
      } else view.setUint32(offset - 4, prefix);
      offset -= prefix >>> 24;
    } else offset = prependDecimal(view, offset, n);
    if (i === rowStart) {
      offset = prependText(bytes, offset, i === 0 ? head : row);
      // Only complete rows have the same prefix and number of elements.
      // Compare with the following row, stopping before the distinct header.
      if (i >= 2 * columns && i + columns <= values.length) {
        let start = i;
        while (start > columns && values[start - 1] === values[start - 1 + columns]) start--;
        const repeats = Math.floor((i - start) / columns);
        i -= repeats * columns;
        // The encoded suffix doubles with each copy, even on a long plateau.
        let remaining = repeats * (rowEnd - offset);
        while (remaining > 0) {
          const size = Math.min(remaining, rowEnd - offset);
          bytes.copyWithin(offset - size, offset, offset + size);
          offset -= size;
          remaining -= size;
        }
      }
      rowEnd = offset;
      rowStart = i - columns;
    } else if (space) {
      offset -= 2;
      view.setUint16(offset, separator);
    } else bytes[--offset] = COMMA;
  }
  return checkedDecimal(bytes, offset);
}

/** Fill a single exact-size UTF-8 buffer with ASCII punctuation and digits. */
export function decimalList(values: Int32Array, format: TextFormat, info: TypeInfo) {
  const layout = byteLayout(format, info, values.length);
  if (info.width === 1 && (info.minimum === 0 || layout.memoryWidth))
    return compactList(values, layout, 255, 0, byteDigits);
  if (info.width === 2) {
    const [high, low] = wordDigits();
    return compactList(values, layout, layout.memoryWidth ? 65535 : -1, 32768, high, low);
  }
  return decimalRows(values, layout);
}

function decimalRows(values: Int32Array, layout: ByteLayout) {
  // compactList handles all 8- and 16-bit memory directives. Only 32-bit
  // directives need unsigned conversion here. Source literals stay signed.
  const { head, space, row, tail, columns, memoryWidth, c } = layout;
  let length = punctuationSize(layout, values.length);
  for (let i = 0; i < values.length; i++) {
    const n = memoryWidth ? values[i]! >>> 0 : values[i]!;
    if (c && n === INT32_MIN) length += C_INT32_MIN.length;
    else length += decimalSize(n);
  }
  const bytes = new Uint8Array(length);
  const view = new DataView(bytes.buffer);
  bytes[length - 1] = 10;
  let offset = prependText(bytes, length - 1, tail);
  let rowStart = Math.floor((values.length - 1) / columns) * columns;
  for (let i = values.length - 1; i >= 0; i--) {
    const n = memoryWidth ? values[i]! >>> 0 : values[i]!;
    offset = c && n === INT32_MIN ? prependText(bytes, offset, C_INT32_MIN) : prependDecimal(view, offset, n);
    if (i === rowStart) {
      offset = prependText(bytes, offset, i === 0 ? head : row);
      rowStart -= columns;
    } else {
      if (space) bytes[--offset] = space;
      bytes[--offset] = COMMA;
    }
  }
  return checkedDecimal(bytes, offset);
}

export function textResult(
  bytes: Uint8Array,
  text: string | undefined,
  source: TextSource | undefined,
  metadata: Omit<ExportResult, 'text' | 'bytes'>,
): ExportResult {
  if (text !== undefined) return { text, bytes, ...metadata };
  // The direct API owns immutable rows even after the caller transfers bytes.
  // The worker alone can decode from its private bytes on demand.
  return {
    get text() {
      if (text === undefined) {
        text = source ? joinSource(source) : new TextDecoder().decode(bytes);
        source = undefined;
      }
      return text;
    },
    set text(value: string) {
      text = value;
      source = undefined;
    },
    bytes,
    ...metadata,
  };
}
