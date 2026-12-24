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

  function write(bytes: Uint8Array, start: number, end: number) {
    let offset = 0;
    for (let i = start; i < end; i++) {
      if (i % columns === 0) offset = ascii(bytes, offset, i === 0 ? head : row);
      else {
        bytes[offset++] = comma;
        if (space) bytes[offset++] = space;
      }
      offset = literal(bytes, offset, values[i]!);
    }
    return end === values.length ? ascii(bytes, offset, tail) : offset;
  }
  return { size, write };
}

export function encodeHex(values: Int32Array, format: TextFormat, info: TypeInfo) {
  const writer = hexWriter(values, format, info);
  const bytes = new Uint8Array(writer.size());
  if (writer.write(bytes, 0, values.length) !== bytes.length) throw new Error('Incorrect hex export size.');
  return bytes;
}

// One bounded scratch block per validation. No second full-size file.
export function* matchesHex(values: Int32Array, format: TextFormat, info: TypeInfo, bytes: Uint8Array) {
  const writer = hexWriter(values, format, info);
  const block = new Uint8Array(32768);
  let offset = 0;
  for (let start = 0; start < values.length; start += 1024) {
    const length = writer.write(block, start, Math.min(start + 1024, values.length));
    if (length > block.length) throw new Error('Hex block overflow.');
    for (let i = 0; i < length; i++) {
      if (bytes[offset++] !== block[i]) return false;
    }
    yield;
  }
  return offset === bytes.length;
}
