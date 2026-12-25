import { checkBlocks, matchesToken, rowPrefixEnd } from './byte-validation';
import {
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

function digitCount(n: number) {
  if (n < 65536) return decimalWidths[n]!;
  if (n < 1000000) return n < 100000 ? 5 : 6;
  return n < 10000000 ? 7 : n < 100000000 ? 8 : n < 1000000000 ? 9 : 10;
}

// Cover all 16-bit magnitudes, including unsigned memory directives.
const decimalWidths = new Uint8Array(65536);
for (let n = 1, start = 0; start < decimalWidths.length; n++) {
  const end = 10 ** n;
  decimalWidths.fill(n, start, end);
  start = end;
}

function decimalSize(n: number) {
  return (n < 0 ? 1 : 0) + digitCount(Math.abs(n));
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
  while (n >= 65536) {
    const high = (n / 10000) >>> 0;
    view.setUint32(cursor - 4, decimalGroups[n - high * 10000]!);
    cursor -= 4;
    n = high;
  }
  if (cursor >= 5) {
    // At most five digits remain. Earlier punctuation and signs replace padding.
    const high = (n / 10000) >>> 0;
    view.setUint32(cursor - 4, decimalGroups[n - high * 10000]!);
    view.setUint8(cursor - 5, 48 + high);
    cursor -= decimalWidths[n]!;
  } else {
    // Only the very first CSV literals can lack room for a padded store.
    do {
      view.setUint8(--cursor, 48 + (n % 10));
      n = (n / 10) >>> 0;
    } while (n);
  }
  if (value < 0) view.setUint8(--cursor, 45);
  return cursor;
}

function prependText(bytes: Uint8Array, end: number, text: string) {
  const offset = end - text.length;
  ascii(bytes, offset, text);
  return offset;
}

function decimalEnd(bytes: Uint8Array, view: DataView, offset: number, value: number) {
  if (value < 0 && bytes[offset++] !== 45) return -1;
  const magnitude = Math.abs(value);
  if (magnitude >= 1000 && magnitude < 100000) {
    const first = (magnitude / 10000) >>> 0;
    if (first && bytes[offset++] !== 48 + first) return -1;
    if (offset + 4 > bytes.length) return -1;
    // Subtract ASCII '0' in four lanes. A valid lane is 0..9, so adding
    // 0x76 leaves its high bit clear. The lowest invalid lane always sets
    // a high bit in one of the two words, even if it borrows from its neighbour.
    const digits = view.getUint32(offset) - 0x30303030;
    if ((digits | (digits + 0x76767676)) & 0x80808080) return -1;
    // Decode the two pairs independently of the writer's lookup tables.
    const pairs = ((digits >>> 8) & 0xff00ff) * 10 + (digits & 0xff00ff);
    return (pairs >>> 16) * 100 + (pairs & 255) === magnitude - first * 10000 ? offset + 4 : -1;
  }
  return scanMagnitude(bytes, offset, magnitude);
}

// A nonzero leading digit makes the accumulator strictly increasing.
// Even a malformed Int32 literal takes at most ten digits to reach the bound.
function scanMagnitude(bytes: Uint8Array, offset: number, magnitude: number) {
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

/** Validate decimal digits and C's signed minimum directly from the file. */
export function matchesDecimalList(values: Int32Array, bytes: Uint8Array, layout: ByteLayout) {
  const { memoryWidth, c, tail, columns, comma, space } = layout;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (layout.csv) {
    return checkBlocks(values.length, bytes, '', (start, end, offset) => {
      if (!start) {
        offset = decimalEnd(bytes, view, offset, values[0]!);
        if (offset < 0) return -1;
        start = 1;
      }
      for (let i = start; i < end; i++) {
        if (bytes[offset++] !== comma) return -1;
        offset = decimalEnd(bytes, view, offset, values[i]!);
        if (offset < 0) return -1;
      }
      return offset;
    });
  }
  return checkBlocks(values.length, bytes, tail, (start, end, offset) => {
    // A block can start partway through a row. Locate the first boundary once.
    let nextRow = Math.ceil(start / columns) * columns;
    for (let i = start; i < end; i++) {
      if (i === nextRow) {
        offset = rowPrefixEnd(bytes, offset, i, layout);
        if (offset < 0) return -1;
        nextRow += columns;
      } else {
        if (bytes[offset++] !== comma) return -1;
        if (space && bytes[offset++] !== space) return -1;
      }
      const n = memoryWidth ? unsigned(values[i]!, memoryWidth) : values[i]!;
      if (c && n === INT32_MIN) {
        if (!matchesToken(bytes, offset, C_INT32_MIN)) return -1;
        offset += C_INT32_MIN.length;
        continue;
      }
      offset = decimalEnd(bytes, view, offset, n);
      if (offset < 0) return -1;
    }
    return offset;
  });
}

// A byte literal fits in three ASCII bytes. Store its length in the high
// byte, followed by its three zero-padded digits in display order.
const byteDigits = new Uint32Array(256);
for (let n = 0; n < byteDigits.length; n++) {
  byteDigits[n] = (digitCount(n) << 24) | ((48 + Math.floor(n / 100)) << 16) | decimalPairs[n % 100]!;
}

function prependByte(view: DataView, cursor: number, digits: number) {
  const width = digits >>> 24;
  if (cursor >= 4) {
    // The next value, separator or header overwrites the unused high bytes.
    view.setUint32(cursor - 4, digits);
  } else {
    // Only the first CSV values can have fewer than four writable bytes.
    for (let i = 0; i < width; i++) view.setUint8(cursor - 1 - i, digits >>> (8 * i));
  }
  return cursor - width;
}

// A byte needs only one group. For assembler directives the low eight bits
// also give the required unsigned representation of a signed byte.
function byteList(values: Int32Array, layout: ByteLayout) {
  const { head, row, tail, columns, comma, space } = layout;
  let length = punctuationSize(layout, values.length);
  for (let i = 0; i < values.length; i++) length += byteDigits[values[i]! & 255]! >>> 24;
  const bytes = new Uint8Array(length);
  const view = new DataView(bytes.buffer);
  bytes[length - 1] = 10;
  let offset = prependText(bytes, length - 1, tail);
  let rowStart = Math.floor((values.length - 1) / columns) * columns;
  let rowEnd = offset;
  const separator = (comma << 8) | space;
  for (let i = values.length - 1; i >= 0; i--) {
    offset = prependByte(view, offset, byteDigits[values[i]! & 255]!);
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
    } else bytes[--offset] = comma;
  }
  if (offset !== 0) throw new Error('Incorrect decimal export size.');
  return bytes;
}

/** Fill a single exact-size UTF-8 buffer with ASCII punctuation and digits. */
export function decimalList(values: Int32Array, format: TextFormat, info: TypeInfo) {
  const layout = byteLayout(format, info, values.length);
  if (info.width === 1 && (info.minimum === 0 || layout.memoryWidth === 1)) return byteList(values, layout);
  // CSV uses an empty header and a single comma even across row boundaries.
  return decimalRows(values, layout);
}

function decimalRows(values: Int32Array, layout: ByteLayout) {
  const { head, comma, space, row, tail, columns, memoryWidth, c } = layout;
  let length = punctuationSize(layout, values.length);
  for (let i = 0; i < values.length; i++) {
    const n = memoryWidth ? unsigned(values[i]!, memoryWidth) : values[i]!;
    if (c && n === INT32_MIN) length += C_INT32_MIN.length;
    else length += decimalSize(n);
  }
  const bytes = new Uint8Array(length);
  const view = new DataView(bytes.buffer);
  bytes[length - 1] = 10;
  let offset = prependText(bytes, length - 1, tail);
  let rowStart = Math.floor((values.length - 1) / columns) * columns;
  for (let i = values.length - 1; i >= 0; i--) {
    const n = memoryWidth ? unsigned(values[i]!, memoryWidth) : values[i]!;
    offset = c && n === INT32_MIN ? prependText(bytes, offset, C_INT32_MIN) : prependDecimal(view, offset, n);
    if (i === rowStart) {
      offset = prependText(bytes, offset, i === 0 ? head : row);
      rowStart -= columns;
    } else {
      if (space) bytes[--offset] = space;
      bytes[--offset] = comma;
    }
  }
  if (offset !== 0) throw new Error('Incorrect decimal export size.');
  return bytes;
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
