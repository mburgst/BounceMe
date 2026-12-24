import { HEX_PAIRS } from './literals';
import { INT32_MIN, type TypeInfo, type Width } from './settings';
import {
  ascii,
  C_INT32_MIN,
  hexPrefix,
  isDirective,
  masmDigit,
  needsLong,
  punctuationSize,
  sourceLayout,
  type TextFormat,
  unsigned,
} from './source-layout';

// The text preview and the byte writer share the same uppercase alphabet.
// Pack the pairs once in display order, independent of host byte order.
const hexBytes = new Uint8Array(2 * HEX_PAIRS.length);
for (let i = 0; i < HEX_PAIRS.length; i++) {
  hexBytes[2 * i] = HEX_PAIRS[i]!.charCodeAt(0);
  hexBytes[2 * i + 1] = HEX_PAIRS[i]!.charCodeAt(1);
}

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

/** Fixed-width ASCII is already UTF-8. Never allocate a token or string per sample. */
function hexWriter(values: Int32Array, format: TextFormat, info: TypeInfo) {
  const layout = sourceLayout(format, info, values.length, true);
  const { head, separator, row, columns } = layout;
  const tail = layout.tail + '\n';
  const c = format === 'c';
  const masm = format === 'masm';
  const signed = !isDirective(format);
  const prefix = hexPrefix(format, values.length);
  const { width } = info;
  const comma = separator.charCodeAt(0);
  const space = separator.length === 2 ? separator.charCodeAt(1) : 0;
  const first = prefix.length ? prefix.charCodeAt(0) : 0;
  const second = prefix.length === 2 ? prefix.charCodeAt(1) : 0;

  function size() {
    const token = 2 * width + prefix.length + Number(masm);
    return (
      punctuationSize(layout, values.length) + values.length * token + extraBytes(values, format, width, signed)
    );
  }

  function literal(bytes: Uint8Array, offset: number, value: number) {
    if (c && value === INT32_MIN) return ascii(bytes, offset, C_INT32_MIN);
    if (signed && value < 0) bytes[offset++] = 45;
    if (masm && masmDigit(value, width)) bytes[offset++] = 48;
    if (first) bytes[offset++] = first;
    if (second) bytes[offset++] = second;
    const magnitude = signed ? Math.abs(value) : value;
    for (let bit = (width - 1) * 8; bit >= 0; bit -= 8) {
      const index = ((magnitude >>> bit) & 255) * 2;
      bytes[offset++] = hexBytes[index]!;
      bytes[offset++] = hexBytes[index + 1]!;
    }
    if (masm) bytes[offset++] = 104;
    if (c && needsLong(value)) bytes[offset++] = 76;
    return offset;
  }

  function write(bytes: Uint8Array) {
    let offset = 0;
    for (let i = 0; i < values.length; i++) {
      if (i % columns === 0) offset = ascii(bytes, offset, i === 0 ? head : row);
      else {
        bytes[offset++] = comma;
        if (space) bytes[offset++] = space;
      }
      offset = literal(bytes, offset, values[i]!);
    }
    return ascii(bytes, offset, tail);
  }
  return { size, write };
}

export function encodeHex(values: Int32Array, format: TextFormat, info: TypeInfo) {
  const writer = hexWriter(values, format, info);
  const bytes = new Uint8Array(writer.size());
  if (writer.write(bytes) !== bytes.length) throw new Error('Incorrect hex export size.');
  return bytes;
}

// Decode canonical uppercase digits independently of the writer. Mark every
// other byte invalid, including lowercase, whitespace and non-ASCII bytes.
const nibbles = new Uint8Array(256).fill(255);
for (let i = 0; i < 10; i++) nibbles[48 + i] = i;
for (let i = 0; i < 6; i++) nibbles[65 + i] = 10 + i;

function matchesToken(bytes: Uint8Array, offset: number, token: string) {
  for (let i = 0; i < token.length; i++) if (bytes[offset + i] !== token.charCodeAt(i)) return false;
  return true;
}

function hexEnd(bytes: Uint8Array, offset: number, digits: number, expected: number) {
  const end = offset + digits;
  if (end > bytes.length) return -1;
  let actual = 0;
  while (offset < end) {
    const digit = nibbles[bytes[offset++]!]!;
    if (digit > 15) return -1;
    actual = (actual << 4) | digit;
  }
  return actual >>> 0 === expected ? end : -1;
}

/** Validate the downloaded bytes in place. A full export uses Java chunks
 * above the preview limit, so its hexadecimal literals carry no prefix. */
export function* matchesHex(values: Int32Array, format: TextFormat, info: TypeInfo, bytes: Uint8Array) {
  const { head, separator, row, tail, columns } = sourceLayout(format, info, values.length, true);
  const c = format === 'c';
  const masm = format === 'masm';
  const memory = isDirective(format);
  const { width } = info;
  const prefix = hexPrefix(format, values.length);

  function literalEnd(offset: number, value: number) {
    if (c && value === INT32_MIN)
      return matchesToken(bytes, offset, C_INT32_MIN) ? offset + C_INT32_MIN.length : -1;
    if (!memory && value < 0 && bytes[offset++] !== 45) return -1;
    if (masm && masmDigit(value, width) && bytes[offset++] !== 48) return -1;
    if (!matchesToken(bytes, offset, prefix)) return -1;
    const expected = memory ? unsigned(value, width) : Math.abs(value);
    return hexEnd(bytes, offset + prefix.length, 2 * width, expected);
  }

  function blockEnd(start: number, end: number, offset: number) {
    for (let i = start; i < end; i++) {
      const token = i === 0 ? head : i % columns === 0 ? row : separator;
      if (!matchesToken(bytes, offset, token)) return -1;
      const n = values[i]!;
      offset = literalEnd(offset + token.length, n);
      if (offset < 0) return -1;
      if (masm && bytes[offset++] !== 104) return -1;
      if (c && n !== INT32_MIN && needsLong(n) && bytes[offset++] !== 76) return -1;
    }
    return offset;
  }

  let offset = 0;
  for (let start = 0; start < values.length; start += 1024) {
    if (start) yield;
    offset = blockEnd(start, Math.min(start + 1024, values.length), offset);
    if (offset < 0) return false;
  }
  return (
    offset + tail.length + 1 === bytes.length &&
    matchesToken(bytes, offset, tail) &&
    bytes[offset + tail.length] === 10
  );
}
