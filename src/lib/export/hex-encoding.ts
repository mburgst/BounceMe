import { checkBlocks, repeatedEntries, rowPrefixEnd, matchesToken } from './byte-validation';
import { HEX_PAIRS } from './literals';
import { INT32_MIN, type TypeInfo, type Width } from './settings';
import {
  COMMA,
  ascii,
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
  const { head, space, row, tail, columns, c, memoryWidth, width } = layout;
  const signed = !memoryWidth;
  const masm = format === 'masm';
  const prefix = hexPrefix(format, values.length);
  const first = prefix.charCodeAt(0) || 0;
  const second = prefix.charCodeAt(1) || 0;
  const token = 2 * width + prefix.length + Number(masm);
  const size =
    punctuationSize(layout, values.length) + values.length * token + extraBytes(values, format, width, signed);
  const bytes = new Uint8Array(size);

  // A 16-bit value takes one four-byte write, even at an odd offset.
  const view = new DataView(bytes.buffer);
  function writeDigits(offset: number, magnitude: number) {
    if (width === 1) {
      view.setUint16(offset, hexPairs[magnitude & 255]!);
      return offset + 2;
    }
    if (width === 4) {
      view.setUint32(offset, packedWord(hexPairs, magnitude >>> 16));
      offset += 4;
    }
    view.setUint32(offset, packedWord(hexPairs, magnitude));
    return offset + 4;
  }

  // Keep the digit writer one call away from both loops, including when
  // a browser does not inline a second helper for each numeric literal.
  function writeRows() {
    let offset = 0;
    let nextRow = 0;
    let rowPrefix = head;
    for (let i = 0; i < values.length; i++) {
      if (i === nextRow) {
        offset = ascii(bytes, offset, rowPrefix);
        rowPrefix = row;
        nextRow += columns;
      } else {
        bytes[offset++] = COMMA;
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

  let offset = 0;
  if (layout.csv) {
    for (let i = 0; i < values.length; i++) {
      const value = values[i]!;
      if (value < 0) bytes[offset++] = 45;
      bytes[offset++] = first;
      bytes[offset++] = second;
      offset = writeDigits(offset, Math.abs(value));
      bytes[offset++] = COMMA;
    }
    // The final comma occupies the byte reserved for LF.
    offset--;
  } else offset = ascii(bytes, writeRows(), tail);
  if (offset !== size - 1) throw new Error('Incorrect hex export size.');
  bytes[offset] = 10;
  return bytes;
}

// Build the receiver's uppercase pairs directly from the ASCII alphabet.
const alphabet = '0123456789ABCDEF';
const expectedPairs = Uint16Array.from(
  { length: 256 },
  (_, n) => (alphabet.charCodeAt(n >>> 4) << 8) | alphabet.charCodeAt(n & 15),
);

function packedWord(pairs: Uint16Array, n: number) {
  return (pairs[(n >>> 8) & 255]! << 16) | pairs[n & 255]!;
}

function hexEnd(view: DataView, offset: number, digits: number, expected: number) {
  const end = offset + digits;
  if (end > view.byteLength) return -1;
  if (digits === 2) return view.getUint16(offset) === expectedPairs[expected] ? end : -1;
  if (digits === 8 && view.getInt32(offset) !== packedWord(expectedPairs, expected >>> 16)) return -1;
  if (digits === 4 && expected > 65535) return -1;
  return view.getInt32(end - 4) === packedWord(expectedPairs, expected) ? end : -1;
}

/** Validate the downloaded bytes in place. A full export uses Java chunks
 * above the preview limit, so its hexadecimal literals carry no prefix. */
export function matchesHex(values: Int32Array, format: TextFormat, info: TypeInfo, bytes: Uint8Array) {
  const layout = byteLayout(format, info, values.length, true);
  const { c, tail, memoryWidth, columns, space, width } = layout;
  const masm = format === 'masm';
  const prefix = hexPrefix(format, values.length);

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  function literalEnd(offset: number, value: number) {
    if (c && value === INT32_MIN)
      return matchesToken(bytes, offset, C_INT32_MIN) ? offset + C_INT32_MIN.length : -1;
    if (!memoryWidth && value < 0 && bytes[offset++] !== 45) return -1;
    if (masm && masmDigit(value, width) && bytes[offset++] !== 48) return -1;
    if (!matchesToken(bytes, offset, prefix)) return -1;
    offset += prefix.length;
    const expected = memoryWidth ? unsigned(value, memoryWidth) : Math.abs(value);
    offset = hexEnd(view, offset, 2 * width, expected);
    if (offset < 0 || (masm && bytes[offset++] !== 104)) return -1;
    return offset;
  }

  // Int32 entries exceed the repeat window. Keep the direct CSV loop for them.
  if (layout.csv && width === 4) {
    return checkBlocks(values.length, bytes, '', (start, end, offset) => {
      for (let i = start; i < end; i++) {
        if (i && bytes[offset++] !== COMMA) return -1;
        const value = values[i]!;
        if (value < 0 && bytes[offset++] !== 45) return -1;
        // A hexadecimal CSV literal always starts with 0x after its optional sign.
        if (bytes[offset++] !== 48 || bytes[offset++] !== 120) return -1;
        offset = hexEnd(view, offset, 8, Math.abs(value));
        if (offset < 0) return -1;
      }
      return offset;
    });
  }
  return checkBlocks(values.length, bytes, tail, (start, end, offset) => {
    let nextRow = Math.ceil(start / columns) * columns;
    for (let i = start; i < end; i++) {
      const begin = offset;
      const rowStart = i === nextRow;
      if (rowStart) {
        offset = rowPrefixEnd(bytes, offset, i, layout);
        if (offset < 0) return -1;
        nextRow += columns;
      } else {
        if (bytes[offset++] !== COMMA) return -1;
        if (space && bytes[offset++] !== space) return -1;
      }
      const n = values[i]!;
      offset = literalEnd(offset, n);
      if (offset < 0) return -1;
      if (c && n !== INT32_MIN && needsLong(n) && bytes[offset++] !== 76) return -1;
      // Row prefixes are distinct. Stop before the next row or validation yield.
      if (width !== 4 && !rowStart) {
        const size = offset - begin;
        const repeats = repeatedEntries(view, offset, size, values, i, Math.min(end, nextRow));
        if (repeats < 0) return -1;
        offset += size * repeats;
        i += repeats;
      }
    }
    return offset;
  });
}
