import { ascii, C_INT32_MIN, punctuationSize, unsigned, type DecimalLayout } from './source-layout';
import { INT32_MIN, type ExportResult } from './settings';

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
  if (n < 1000) return n < 10 ? 1 : n < 100 ? 2 : 3;
  if (n < 1000000) return n < 10000 ? 4 : n < 100000 ? 5 : 6;
  return n < 10000000 ? 7 : n < 100000000 ? 8 : n < 1000000000 ? 9 : 10;
}

// Store 00..99 once, so each division can emit two digits, including interior zeroes.
const decimalPairs = new Uint8Array(200);
for (let i = 0; i < 100; i++) {
  decimalPairs[2 * i] = 48 + Math.floor(i / 10);
  decimalPairs[2 * i + 1] = 48 + (i % 10);
}

function writeDecimal(bytes: Uint8Array, offset: number, magnitude: number) {
  if (magnitude < 0) {
    bytes[offset++] = 45;
    magnitude = -magnitude;
  }
  const end = offset + digitCount(magnitude);
  let cursor = end;
  while (magnitude >= 100) {
    const hundreds = (magnitude / 100) >>> 0;
    const index = 2 * (magnitude - hundreds * 100);
    bytes[--cursor] = decimalPairs[index + 1]!;
    bytes[--cursor] = decimalPairs[index]!;
    magnitude = hundreds;
  }
  if (magnitude < 10) bytes[offset] = 48 + magnitude;
  else {
    bytes[offset] = decimalPairs[2 * magnitude]!;
    bytes[offset + 1] = decimalPairs[2 * magnitude + 1]!;
  }
  return end;
}

// Compare canonical ASCII without creating a row string. The known digit count
// forbids leading zeroes and keeps the accumulator exact even on malformed input.
function decimalEnd(bytes: Uint8Array, offset: number, value: number) {
  if (value < 0 && bytes[offset++] !== 45) return -1;
  const magnitude = Math.abs(value);
  const end = offset + digitCount(magnitude);
  let actual = 0;
  while (offset < end) {
    const digit = bytes[offset++]! - 48;
    if (!(digit >= 0 && digit <= 9)) return -1;
    actual = actual * 10 + digit;
  }
  return actual === magnitude ? end : -1;
}

function matchesToken(bytes: Uint8Array, offset: number, token: string) {
  for (let i = 0; i < token.length; i++) if (bytes[offset + i] !== token.charCodeAt(i)) return false;
  return true;
}

function decimalBlockEnd(
  values: Int32Array,
  bytes: Uint8Array,
  layout: DecimalLayout,
  offset: number,
  start: number,
  end: number,
) {
  const { head, comma, space, row, columns, memoryWidth, c } = layout;
  for (let i = start; i < end; i++) {
    if (i % columns === 0) {
      const prefix = i === 0 ? head : row;
      if (!matchesToken(bytes, offset, prefix)) return -1;
      offset += prefix.length;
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
    offset = decimalEnd(bytes, offset, n);
    if (offset < 0) return -1;
  }
  return offset;
}

/** Validate every decimal digit and every delimiter, including the final newline. */
export function* matchesDecimalList(values: Int32Array, bytes: Uint8Array, layout: DecimalLayout) {
  const { tail } = layout;
  let offset = 0;
  const block = 1024;
  for (let start = 0; start < values.length; start += block) {
    if (start) yield;
    offset = decimalBlockEnd(values, bytes, layout, offset, start, Math.min(start + block, values.length));
    if (offset < 0) return false;
  }
  return (
    offset + tail.length + 1 === bytes.length &&
    matchesToken(bytes, offset, tail) &&
    bytes[offset + tail.length] === 10
  );
}

/** Fill a single exact-size UTF-8 buffer with ASCII punctuation and digits. */
export function decimalList(values: Int32Array, layout: DecimalLayout) {
  const { head, comma, space, row, tail, columns, memoryWidth, c } = layout;
  let length = punctuationSize(layout, values.length);
  for (let i = 0; i < values.length; i++) {
    const n = memoryWidth ? unsigned(values[i]!, memoryWidth) : values[i]!;
    if (c && n === INT32_MIN) length += C_INT32_MIN.length;
    else length += n < 0 ? 1 + digitCount(-n) : digitCount(n);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (let i = 0; i < values.length; i++) {
    if (i % columns === 0) offset = ascii(bytes, offset, i === 0 ? head : row);
    else {
      bytes[offset++] = comma;
      if (space) bytes[offset++] = space;
    }
    const n = memoryWidth ? unsigned(values[i]!, memoryWidth) : values[i]!;
    offset = c && n === INT32_MIN ? ascii(bytes, offset, C_INT32_MIN) : writeDecimal(bytes, offset, n);
  }
  offset = ascii(bytes, offset, tail);
  if (offset !== length - 1) throw new Error('Incorrect decimal export size.');
  bytes[offset] = 10;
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
