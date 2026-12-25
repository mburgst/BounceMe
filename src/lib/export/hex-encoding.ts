import { checkBlocks, rowPrefixEnd, matchesToken } from './byte-validation';
import { HEX_PAIRS } from './literals';
import { INT32_MIN, type TypeInfo, type Width } from './settings';
import {
  ascii,
  finishCsv,
  C_INT32_MIN,
  hexPrefix,
  masmDigit,
  needsLong,
  punctuationSize,
  byteLayout,
  type TextFormat,
  unsigned,
} from './source-layout';

// The text preview and the byte writer share the same uppercase alphabet.
// Pack the pairs once in display order, independent of host byte order.
const hexPairs = Uint16Array.from(HEX_PAIRS, pair => (pair.charCodeAt(0) << 8) | pair.charCodeAt(1));

function extraBytes(values: Int32Array, format: TextFormat, width: Width, signed: boolean) {
  let extra = 0;
  if (format === 'masm') {
    for (let i = 0; i < values.length; i++) extra += Number(masmDigit(values[i]!, width));
  } else if (signed) {
    for (let i = 0; i < values.length; i++) {
      const value = values[i]!;
      if (value >= 0) continue;
      // C spells the smallest Int32 as INT32_MIN instead of a ten-character literal.
      if (format === 'c' && value === INT32_MIN) extra--;
      else extra += format === 'c' && needsLong(value) ? 2 : 1;
    }
  }
  return extra;
}

/** Write directly into the final buffer. Keep the two-byte lookup and
 * prefix codes outside the per-value loop. */
export function encodeHex(values: Int32Array, format: TextFormat, info: TypeInfo) {
  const layout = byteLayout(format, info, values.length, true);
  const { head, comma, space, row, tail, columns, c, memoryWidth } = layout;
  const signed = !memoryWidth;
  const masm = format === 'masm';
  const prefix = hexPrefix(format, values.length);
  const { width } = info;
  const first = prefix.length ? prefix.charCodeAt(0) : 0;
  const second = prefix.length === 2 ? prefix.charCodeAt(1) : 0;
  const token = 2 * width + prefix.length + Number(masm);
  const size =
    punctuationSize(layout, values.length) + values.length * token + extraBytes(values, format, width, signed);
  const bytes = new Uint8Array(size);

  // DataView writes both characters in display order even at odd offsets.
  const view = new DataView(bytes.buffer);
  function writeDigits(offset: number, magnitude: number) {
    if (width === 4) {
      view.setUint16(offset, hexPairs[magnitude >>> 24]!);
      view.setUint16(offset + 2, hexPairs[(magnitude >>> 16) & 255]!);
      offset += 4;
    }
    if (width !== 1) {
      view.setUint16(offset, hexPairs[(magnitude >>> 8) & 255]!);
      offset += 2;
    }
    view.setUint16(offset, hexPairs[magnitude & 255]!);
    return offset + 2;
  }

  function rowStart(offset: number, index: number) {
    return ascii(bytes, offset, index === 0 ? head : row);
  }

  // Keep the digit writer one call away from both loops, including when
  // a browser does not inline a second helper for each numeric literal.
  function writeRows() {
    let offset = 0;
    let nextRow = 0;
    for (let i = 0; i < values.length; i++) {
      if (i === nextRow) {
        offset = rowStart(offset, i);
        nextRow += columns;
      } else {
        bytes[offset++] = comma;
        if (space) bytes[offset++] = space;
      }
      const value = values[i]!;
      if (c && value === INT32_MIN) {
        offset = ascii(bytes, offset, C_INT32_MIN);
        continue;
      }
      let magnitude = value;
      if (signed && value < 0) {
        bytes[offset++] = 45;
        magnitude = -value;
      }
      if (masm && masmDigit(value, width)) bytes[offset++] = 48;
      if (first) bytes[offset++] = first;
      if (second) bytes[offset++] = second;
      offset = writeDigits(offset, magnitude);
      if (masm) bytes[offset++] = 104;
      if (c && needsLong(value)) bytes[offset++] = 76;
    }
    return offset;
  }

  if (layout.csv) {
    let offset = 0;
    for (let i = 0; i < values.length; i++) {
      const value = values[i]!;
      if (value < 0) bytes[offset++] = 45;
      bytes[offset++] = first;
      bytes[offset++] = second;
      offset = writeDigits(offset, Math.abs(value));
      bytes[offset++] = comma;
    }
    return finishCsv(bytes, offset);
  }
  const offset = ascii(bytes, writeRows(), tail);
  if (offset !== size - 1) throw new Error('Incorrect hex export size.');
  bytes[offset] = 10;
  return bytes;
}

// Decode canonical uppercase digits independently of the writer. Mark every
// other byte invalid, including lowercase, whitespace and non-ASCII bytes.
const nibbles = new Uint8Array(256).fill(255);
for (let i = 0; i < 10; i++) nibbles[48 + i] = i;
for (let i = 0; i < 6; i++) nibbles[65 + i] = 10 + i;

function hexEnd(bytes: Uint8Array, offset: number, digits: number, expected: number) {
  const end = offset + digits;
  if (end > bytes.length) return -1;
  // Decode two nibbles per iteration. A 255 sentinel in either half
  // must be rejected even if subsequent shifts would discard it.
  let actual = 0;
  while (offset < end) {
    const high = nibbles[bytes[offset++]!]!;
    const low = nibbles[bytes[offset++]!]!;
    if ((high | low) > 15) return -1;
    actual = (actual << 8) | (high << 4) | low;
  }
  return actual >>> 0 === expected ? end : -1;
}

/** Validate the downloaded bytes in place. A full export uses Java chunks
 * above the preview limit, so its hexadecimal literals carry no prefix. */
export function matchesHex(values: Int32Array, format: TextFormat, info: TypeInfo, bytes: Uint8Array) {
  const layout = byteLayout(format, info, values.length, true);
  const { c, tail, memoryWidth } = layout;
  const masm = format === 'masm';
  const { width } = info;
  const prefix = hexPrefix(format, values.length);

  function literalEnd(offset: number, value: number) {
    if (c && value === INT32_MIN)
      return matchesToken(bytes, offset, C_INT32_MIN) ? offset + C_INT32_MIN.length : -1;
    if (!memoryWidth && value < 0 && bytes[offset++] !== 45) return -1;
    if (masm && masmDigit(value, width) && bytes[offset++] !== 48) return -1;
    if (!matchesToken(bytes, offset, prefix)) return -1;
    const expected = memoryWidth ? unsigned(value, memoryWidth) : Math.abs(value);
    return hexEnd(bytes, offset + prefix.length, 2 * width, expected);
  }

  if (layout.csv) {
    const { comma } = layout;
    const first = prefix.charCodeAt(0);
    const second = prefix.charCodeAt(1);
    const digits = 2 * width;
    return checkBlocks(values.length, bytes, '', (start, end, offset) => {
      for (let i = start; i < end; i++) {
        if (i && bytes[offset++] !== comma) return -1;
        const value = values[i]!;
        if (value < 0 && bytes[offset++] !== 45) return -1;
        if (bytes[offset++] !== first || bytes[offset++] !== second) return -1;
        offset = hexEnd(bytes, offset, digits, Math.abs(value));
        if (offset < 0) return -1;
      }
      return offset;
    });
  }
  const { columns, comma, space } = layout;
  return checkBlocks(values.length, bytes, tail, (start, end, offset) => {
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
      const n = values[i]!;
      offset = literalEnd(offset, n);
      if (offset < 0) return -1;
      if (masm && bytes[offset++] !== 104) return -1;
      if (c && n !== INT32_MIN && needsLong(n) && bytes[offset++] !== 76) return -1;
    }
    return offset;
  });
}
