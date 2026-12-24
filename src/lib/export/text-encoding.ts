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

const kickHeader = new TextEncoder().encode('.var sineTable = List()\n');
const kickOpening = new TextEncoder().encode('.eval sineTable.add(');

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

function hasPrefix(bytes: Uint8Array, offset: number, token: Uint8Array) {
  for (let i = 0; i < token.length; i++) {
    if (bytes[offset + i] !== token[i]) return false;
  }
  return true;
}

function kickSeparator(bytes: Uint8Array, offset: number, end: boolean) {
  return bytes[offset] === (end ? 41 : 44) && bytes[offset + 1] === (end ? 10 : 32);
}

/** Keep row punctuation, line endings and the entire tail in the integrity check. */
export function* matchesDecimalList(values: Int32Array, bytes: Uint8Array, kick: boolean, columns: number) {
  if (kick && !hasPrefix(bytes, 0, kickHeader)) return false;
  let offset = kick ? kickHeader.length : 0;
  for (let i = 0; i < values.length; i++) {
    if (i % 1024 === 1023) yield;
    if (kick && i % columns === 0) {
      if (!hasPrefix(bytes, offset, kickOpening)) return false;
      offset += kickOpening.length;
    }
    offset = decimalEnd(bytes, offset, values[i]!);
    if (offset < 0) return false;
    const last = i + 1 === values.length;
    if (kick) {
      const end = last || (i + 1) % columns === 0;
      if (!kickSeparator(bytes, offset, end)) return false;
      offset += 2;
    } else if (bytes[offset++] !== (last ? 10 : 44)) return false;
  }
  return offset === bytes.length;
}

/** Decimal CSV and Kick lists need only ASCII digits, minus signs and fixed punctuation.
 * Size the result exactly, then write each magnitude backwards into its own digit span. */
export function decimalList(values: Int32Array, kick: boolean, columns: number) {
  const rows = Math.ceil(values.length / columns);
  let length = kick ? kickHeader.length + rows * kickOpening.length + 2 * values.length : values.length;
  for (let i = 0; i < values.length; i++) {
    const n = values[i]!;
    length += n < 0 ? 1 + digitCount(-n) : digitCount(n);
  }
  const bytes = new Uint8Array(length);
  if (kick) bytes.set(kickHeader);
  let offset = kick ? kickHeader.length : 0;
  for (let i = 0; i < values.length; i++) {
    if (kick && i % columns === 0) {
      bytes.set(kickOpening, offset);
      offset += kickOpening.length;
    }
    offset = writeDecimal(bytes, offset, values[i]!);
    const last = i + 1 === values.length;
    if (kick) {
      const end = last || (i + 1) % columns === 0;
      bytes[offset++] = end ? 41 : 44;
      bytes[offset++] = end ? 10 : 32;
    } else bytes[offset++] = last ? 10 : 44;
  }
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
