import { INT32_MIN, type TypeInfo, type ExportSettings } from './settings';
import {
  type TextFormat,
  C_INT32_MIN,
  hexPrefix,
  isDirective,
  JAVA_LITERAL_LIMIT,
  masmDigit,
  needsLong,
  sourceLayout,
  unsigned,
} from './source-layout';

// Shared by preview, streaming output and validation. Never retain arbitrary table values.
export const HEX_PAIRS = Array.from({ length: 256 }, (_, i) => i.toString(16).toUpperCase().padStart(2, '0'));
export function hex(value: number, digits: number): string {
  const low = HEX_PAIRS[value & 255]!;
  if (digits === 2) return low;
  const word = HEX_PAIRS[(value >>> 8) & 255]! + low;
  if (digits === 4) return word;
  return HEX_PAIRS[value >>> 24]! + HEX_PAIRS[(value >>> 16) & 255]! + word;
}

function literalFormatter(format: TextFormat, info: TypeInfo, count: number, hexadecimal: boolean) {
  const { width } = info;
  const directive = isDirective(format);
  const c = format === 'c';
  const javaLiteral = format === 'java' && count <= JAVA_LITERAL_LIMIT;
  const prefix = hexPrefix(format, count);
  return (value: number) => {
    if (c && value === INT32_MIN) return C_INT32_MIN;
    const number = directive ? unsigned(value, width) : value;
    if (!hexadecimal) return String(number);
    if (javaLiteral && value === INT32_MIN) return 'Integer.MIN_VALUE';
    const digits = hex(Math.abs(number), width * 2);
    if (format === 'masm') return (masmDigit(value, width) ? '0' : '') + digits + 'h';
    return (number < 0 ? '-' : '') + prefix + digits + (c && needsLong(value) ? 'L' : '');
  };
}

export function formattedRows(values: ArrayLike<number>, settings: ExportSettings, info: TypeInfo) {
  const { format, numberBase } = settings;
  if (format === 'binary') throw new TypeError('Binary data does not have source text.');
  const hexadecimal = numberBase === 'hex';
  const { head, tail, columns, row, separator } = sourceLayout(format, info, values.length, hexadecimal);
  const literal = literalFormatter(format, info, values.length, hexadecimal);
  const plain =
    !hexadecimal &&
    !isDirective(format) &&
    format !== 'c' &&
    values instanceof Int32Array &&
    ArrayBuffer.isView(values)
      ? values
      : undefined;

  function* parts() {
    for (let start = 0; start < values.length; start += columns) {
      const end = Math.min(start + columns, values.length);
      let text: string;
      if (plain) text = plain.subarray(start, end).join(separator);
      else {
        const tokens: string[] = [];
        for (let i = start; i < end; i++) tokens.push(literal(values[i]!));
        text = tokens.join(separator);
      }
      yield (start ? '' : head) + text + (end === values.length ? tail : '');
    }
  }
  return { parts: parts(), separator: row };
}
