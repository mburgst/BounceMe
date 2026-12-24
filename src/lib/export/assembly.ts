import type { Width } from './settings';
import { chunk, hex, signedLiteral, VALUES_PER_LINE } from './literals';
/** Memory directives encode the bits only after the mathematical range is valid. */
function bits(value: number, width: Width): number {
  const unsigned = value >>> 0;
  return width === 1 ? unsigned & 0xff : width === 2 ? unsigned & 0xffff : unsigned;
}

export function* kickList(values: ArrayLike<number>, hexadecimal: boolean, width: Width): Iterable<string> {
  yield '.var sineTable = List()';
  const format = (value: number) => signedLiteral(value, hexadecimal, '$', width);
  const decimal = !hexadecimal && values instanceof Int32Array && ArrayBuffer.isView(values) ? values : null;
  for (let start = 0; start < values.length; start += VALUES_PER_LINE) {
    const row = decimal
      ? decimal.subarray(start, start + VALUES_PER_LINE).join(', ')
      : chunk(values, start, format);
    yield '.eval sineTable.add(' + row + ')';
  }
}

function* assemblyLines(
  values: ArrayLike<number>,
  directive: string,
  hexadecimal: boolean,
  width: Width,
  masm = false,
): Iterable<string> {
  const format = (value: number): string => {
    const unsigned = bits(value, width);
    if (!hexadecimal) return String(unsigned);
    const literal = hex(unsigned, width * 2);
    // MASM hex literals need a decimal digit before an initial A..F.
    return masm ? (/^[A-F]/.test(literal) ? '0' : '') + literal + 'h' : '$' + literal;
  };

  for (let start = 0; start < values.length; start += VALUES_PER_LINE) {
    yield `    ${directive} ` + chunk(values, start, format);
  }
}

export function assemblyDirective(format: 'turbo' | 'acme' | 'dasm' | 'masm', width: Width) {
  return {
    turbo: '.byte',
    acme: width === 1 ? '!byte' : width === 2 ? '!word' : '!32',
    dasm: width === 1 ? 'dc.b' : width === 2 ? 'dc.w' : 'dc.l',
    masm: width === 1 ? 'db' : width === 2 ? 'dw' : 'dd',
  }[format];
}

export function assemblyRows(
  values: ArrayLike<number>,
  format: 'turbo' | 'acme' | 'dasm' | 'masm',
  hexadecimal: boolean,
  width: Width,
) {
  const directive = assemblyDirective(format, width);
  return assemblyLines(values, directive, hexadecimal, width, format === 'masm');
}
