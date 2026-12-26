import type { ByteLayout } from './source-layout';

/** Read and write only the supplied byte range, even for an unaligned subarray. */
export function byteView(bytes: Uint8Array) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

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

// Select the comparison once per run, including the verified separator.
// Two four-byte reads cover 4–8 bytes. Compare other lengths byte by byte.
export function repeatedEntries(
  view: DataView,
  offset: number,
  size: number,
  values: Int32Array,
  index: number,
  limit: number,
) {
  let next = index;
  if (size < 4 || size > 8) {
    while (++next < limit && values[next] === values[index]) {
      const end = offset + size;
      if (end > view.byteLength) return -1;
      while (offset < end) {
        if (view.getUint8(offset) !== view.getUint8(offset - size)) return -1;
        offset++;
      }
    }
  } else {
    while (++next < limit && values[next] === values[index]) {
      if (
        offset + size > view.byteLength ||
        view.getInt32(offset) !== view.getInt32(offset - size) ||
        view.getInt32(offset + size - 4) !== view.getInt32(offset - 4)
      )
        return -1;
      offset += size;
    }
  }
  return next - index - 1;
}
