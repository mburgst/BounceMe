import { assemblyDirective } from './assembly';
import { javaHead, javaTail, JAVA_VALUES_PER_CHUNK, cHeader } from './languages';
import { HEX_PAIRS, VALUES_PER_LINE } from './literals';
import { INT32_MIN, type TypeInfo, type ExportFormat } from './settings';

type TextFormat = Exclude<ExportFormat, 'binary'>;

// For large files each row boundary replaces one ordinary separator. The first
// and last row include the surrounding program, even for a partial last row.
function layout(format: TextFormat, info: TypeInfo, count: number) {
  const columns = VALUES_PER_LINE;
  const separator = ', ';
  switch (format) {
    case 'csv':
      return { head: '', separator: ',', row: ',', tail: '\n', columns };
    case 'kick':
      return {
        head: '.var sineTable = List()\n.eval sineTable.add(',
        separator,
        row: ')\n.eval sineTable.add(',
        tail: ')\n',
        columns,
      };
    case 'java':
      return {
        head: javaHead(count).join('\n') + '\n        "',
        separator: ',',
        row: '",\n        "',
        tail: '"\n' + javaTail(true).join('\n') + '\n',
        columns: JAVA_VALUES_PER_CHUNK,
      };
    case 'c':
    case 'javascript':
      return {
        head: (format === 'c' ? cHeader(info) : 'const sineTable = [') + '\n    ',
        separator,
        row: ',\n    ',
        tail: format === 'c' ? '\n};\n' : '\n];\n',
        columns,
      };
    default: {
      const head = '    ' + assemblyDirective(format, info.width) + ' ';
      return { head, separator, row: '\n' + head, tail: '\n', columns };
    }
  }
}

function ascii(target: Uint8Array, offset: number, text: string) {
  for (let i = 0; i < text.length; i++) target[offset++] = text.charCodeAt(i);
  return offset;
}

function extraBytes(values: Int32Array, format: TextFormat, shift: number, signed: boolean) {
  let extra = 0;
  if (format === 'masm') {
    for (let i = 0; i < values.length; i++) extra += Number(((values[i]! >>> shift) & 15) >= 10);
  } else if (signed) {
    for (let i = 0; i < values.length; i++) {
      const value = values[i]!;
      if (value >= 0) continue;
      // C spells the smallest Int32 as INT32_MIN instead of a ten-character literal.
      if (format === 'c' && value === INT32_MIN) extra--;
      else extra += format === 'c' && value < -32767 ? 2 : 1;
    }
  }
  return extra;
}

/** Fixed-width ASCII is already UTF-8. Never allocate a token or string per sample. */
function hexWriter(values: Int32Array, format: TextFormat, info: TypeInfo) {
  const { head, separator, row, tail, columns } = layout(format, info, values.length);
  const c = format === 'c';
  const masm = format === 'masm';
  const signed = c || format === 'javascript' || format === 'csv' || format === 'java' || format === 'kick';
  const prefix = format === 'java' || masm ? '' : !signed || format === 'kick' ? '$' : '0x';
  const shift = info.width * 8 - 4;

  function size() {
    const breaks = Math.floor((values.length - 1) / columns);
    const gaps = (values.length - 1 - breaks) * separator.length + breaks * row.length;
    const token = 2 * info.width + prefix.length + Number(masm);
    return head.length + gaps + tail.length + values.length * token + extraBytes(values, format, shift, signed);
  }

  function literal(bytes: Uint8Array, offset: number, value: number) {
    if (c && value === INT32_MIN) return ascii(bytes, offset, 'INT32_MIN');
    if (signed && value < 0) bytes[offset++] = 45;
    if (masm && ((value >>> shift) & 15) >= 10) bytes[offset++] = 48;
    offset = ascii(bytes, offset, prefix);
    const magnitude = signed ? Math.abs(value) : value;
    for (let bit = shift - 4; bit >= 0; bit -= 8) {
      const pair = HEX_PAIRS[(magnitude >>> bit) & 255]!;
      bytes[offset++] = pair.charCodeAt(0);
      bytes[offset++] = pair.charCodeAt(1);
    }
    if (masm) bytes[offset++] = 104;
    if (c && value < -32767) bytes[offset++] = 76;
    return offset;
  }

  function write(bytes: Uint8Array, start: number, end: number) {
    let offset = 0;
    for (let i = start; i < end; i++) {
      offset = ascii(bytes, offset, i === 0 ? head : i % columns === 0 ? row : separator);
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
