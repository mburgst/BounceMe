import { INT32_MAX, type ActualElementType, type Width, typeInfo } from './settings';
import { hex } from './literals';
import { previewPlan } from './preview';
export function encodeBinary(values: ArrayLike<number>, width: Width, limit = Infinity): Uint8Array {
  const byteCount = values.length * width;
  if (byteCount > INT32_MAX) throw new RangeError('The binary export is too large.');
  const bytes = new Uint8Array(Math.min(byteCount, limit));
  const count = bytes.length / width;
  // DataView makes byte order explicit even on big-endian hosts.
  const view = new DataView(bytes.buffer);
  if (width === 1) {
    for (let i = 0; i < count; i++) bytes[i] = values[i]!;
  } else if (width === 2) {
    for (let i = 0; i < count; i++) view.setUint16(i * 2, values[i]!, true);
  } else {
    for (let i = 0; i < count; i++) view.setInt32(i * 4, values[i]!, true);
  }
  return bytes;
}

export function binaryPreview(bytes: Uint8Array, type: ActualElementType, count: number): string {
  const { binaryBytes: total, shown: shownCount, width } = previewPlan(count, type, true);
  const lines = [
    `${count} ${count === 1 ? 'element' : 'elements'} · ${typeInfo[type].name} · ${total} ${total === 1 ? 'byte' : 'bytes'} · little-endian`,
    '',
  ];
  const shown = shownCount * width;
  for (let offset = 0; offset < shown; offset += 16) {
    const line: string[] = [];
    for (let index = offset; index < Math.min(offset + 16, shown); index++) line.push(hex(bytes[index]!, 2));
    lines.push(hex(offset, 8) + '  ' + line.join(' '));
  }
  if (shown < total) {
    const remaining = total - shown;
    lines.push(
      `… ${remaining} additional ${remaining === 1 ? 'byte' : 'bytes'}; the saved file contains every element.`,
    );
  }
  return lines.join('\n') + '\n';
}
