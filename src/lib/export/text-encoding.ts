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

export function textResult(
  bytes: Uint8Array,
  text: string | undefined,
  source: TextSource | undefined,
  metadata: Omit<ExportResult, 'text' | 'bytes'>,
): ExportResult {
  if (text !== undefined) return { text, bytes, ...metadata };
  // Preserve the direct API's text even if callers mutate or transfer bytes.
  // Formatting already consumed the input samples; only immutable strings
  // remain here, and their references are released after the first read/write.
  return {
    get text() {
      if (text === undefined) {
        text = joinSource(source!);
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
