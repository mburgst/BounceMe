import { ascii, punctuationSize, unsigned, type DecimalLayout } from './source-layout';
import type { ExportResult } from './settings';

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

/** Move the worker-owned allocation when supported. Older browsers copy only on resize. */
function resize(bytes: Uint8Array<ArrayBuffer>, size: number) {
  if (bytes.length === size) return bytes;
  const buffer = bytes.buffer as ArrayBuffer & { transferToFixedLength?(length: number): ArrayBuffer };
  if (typeof buffer.transferToFixedLength === 'function')
    return new Uint8Array(buffer.transferToFixedLength(size));
  const replacement = new Uint8Array(size);
  replacement.set(bytes.subarray(0, size));
  return replacement;
}

function digitCount(n: number) {
  if (n < 1000) return n < 10 ? 1 : n < 100 ? 2 : 3;
  if (n < 1000000) return n < 10000 ? 4 : n < 100000 ? 5 : 6;
  return n < 10000000 ? 7 : n < 100000000 ? 8 : n < 1000000000 ? 9 : 10;
}

function writeDecimal(bytes: Uint8Array, offset: number, magnitude: number) {
  if (magnitude < 0) {
    bytes[offset++] = 45;
    magnitude = -magnitude;
  }
  if (magnitude < 1000) {
    if (magnitude >= 100) bytes[offset++] = 48 + Math.floor(magnitude / 100);
    if (magnitude >= 10) bytes[offset++] = 48 + (Math.floor(magnitude / 10) % 10);
    bytes[offset++] = 48 + (magnitude % 10);
  } else {
    offset += digitCount(magnitude);
    let cursor = offset;
    do {
      bytes[--cursor] = 48 + (magnitude % 10);
      magnitude = Math.trunc(magnitude / 10);
    } while (magnitude);
  }
  return offset;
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

/** Validate every decimal digit and every delimiter, including the final newline. */
export function* matchesDecimalList(values: Int32Array, bytes: Uint8Array, layout: DecimalLayout) {
  const { head, separator, row, tail, columns, memoryWidth } = layout;
  let offset = 0;
  for (let i = 0; i < values.length; i++) {
    if (i % 1024 === 1023) yield;
    const token = i === 0 ? head : i % columns === 0 ? row : separator;
    if (!matchesToken(bytes, offset, token)) return false;
    const n = memoryWidth ? unsigned(values[i]!, memoryWidth) : values[i]!;
    offset = decimalEnd(bytes, offset + token.length, n);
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
  const { head, separator, row, tail, columns, memoryWidth } = layout;
  let length = punctuationSize(layout, values.length);
  for (let i = 0; i < values.length; i++) {
    const n = memoryWidth ? unsigned(values[i]!, memoryWidth) : values[i]!;
    length += n < 0 ? 1 + digitCount(-n) : digitCount(n);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (let i = 0; i < values.length; i++) {
    offset = ascii(bytes, offset, i === 0 ? head : i % columns === 0 ? row : separator);
    const n = memoryWidth ? unsigned(values[i]!, memoryWidth) : values[i]!;
    offset = writeDecimal(bytes, offset, n);
  }
  offset = ascii(bytes, offset, tail);
  if (offset !== length - 1) throw new Error('Incorrect decimal export size.');
  bytes[offset] = 10;
  return bytes;
}

/** Format each row once. Limit live strings to one encoding block, even at a million samples. */
export function encodeWorkerRows(rows: Iterable<string>, separator: string, count: number) {
  const encoder = new TextEncoder();
  let bytes = new Uint8Array(Math.max(ENCODING_CHUNK_CHARACTERS, count * 4));
  let offset = 0;
  let characters = 0;
  const block: string[] = [];
  function flush() {
    if (!characters) return;
    const text = block.join('');
    const required = offset + utf8Length(text);
    if (required > bytes.length) bytes = resize(bytes, Math.max(required, Math.ceil(bytes.length * 1.5)));
    const encoded = encoder.encodeInto(text, bytes.subarray(offset));
    if (encoded.read !== text.length) throw new Error('Incomplete source encoding.');
    offset += encoded.written;
    block.length = 0;
    characters = 0;
  }
  let prefix = '';
  for (const row of rows) {
    if (characters + prefix.length + row.length + 1 > ENCODING_CHUNK_CHARACTERS) flush();
    block.push(prefix, row);
    characters += prefix.length + row.length;
    prefix = separator;
  }
  block.push('\n');
  characters++;
  flush();
  return resize(bytes, offset);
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
