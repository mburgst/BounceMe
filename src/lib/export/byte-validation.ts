import type { ByteLayout } from './source-layout';

export function matchesToken(bytes: Uint8Array, offset: number, token: string) {
  for (let i = 0; i < token.length; i++) if (bytes[offset + i] !== token.charCodeAt(i)) return false;
  return true;
}

export function rowPrefixEnd(bytes: Uint8Array, offset: number, i: number, layout: ByteLayout) {
  const prefix = i === 0 ? layout.head : layout.row;
  return matchesToken(bytes, offset, prefix) ? offset + prefix.length : -1;
}

/** Keep the inner loops synchronous. Yield between blocks so the UI can
 * interrupt validation, then require exactly one final LF and no extra data. */
export function* checkBlocks(
  count: number,
  bytes: Uint8Array,
  tail: string,
  blockEnd: (start: number, end: number, offset: number) => number,
) {
  const block = 1024;
  let offset = 0;
  for (let start = 0; start < count; start += block) {
    if (start) yield;
    offset = blockEnd(start, Math.min(start + block, count), offset);
    if (offset < 0) return false;
  }
  return (
    offset + tail.length + 1 === bytes.length &&
    matchesToken(bytes, offset, tail) &&
    bytes[offset + tail.length] === 10
  );
}
