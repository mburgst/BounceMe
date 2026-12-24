import type { ByteLayout } from './source-layout';

export function matchesToken(bytes: Uint8Array, offset: number, token: string) {
  for (let i = 0; i < token.length; i++) if (bytes[offset + i] !== token.charCodeAt(i)) return false;
  return true;
}

/** Start a row or consume one value separator. Both numeric readers use the
 * same layout and report a malformed token as a negative byte offset. */
export function delimiterEnd(bytes: Uint8Array, offset: number, i: number, layout: ByteLayout) {
  if (i % layout.columns === 0) {
    const prefix = i === 0 ? layout.head : layout.row;
    return matchesToken(bytes, offset, prefix) ? offset + prefix.length : -1;
  }
  if (bytes[offset++] !== layout.comma) return -1;
  if (layout.space && bytes[offset++] !== layout.space) return -1;
  return offset;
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
