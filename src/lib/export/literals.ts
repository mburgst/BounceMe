import type { Width } from './settings';

export const VALUES_PER_LINE = 16;

// Shared by preview, streaming output and validation. Never retain arbitrary table values.
export const HEX_PAIRS = Array.from({ length: 256 }, (_, i) => i.toString(16).toUpperCase().padStart(2, '0'));
export function hex(value: number, digits: number): string {
  const low = HEX_PAIRS[value & 255]!;
  if (digits === 2) return low;
  const word = HEX_PAIRS[(value >>> 8) & 255]! + low;
  if (digits === 4) return word;
  return HEX_PAIRS[value >>> 24]! + HEX_PAIRS[(value >>> 16) & 255]! + word;
}

export function signedLiteral(value: number, hexadecimal: boolean, prefix: string, width: Width): string {
  if (!hexadecimal) return String(value);
  // All Int32 magnitudes, including 2147483648, are exact JavaScript numbers.
  return (value < 0 ? '-' : '') + prefix + hex(Math.abs(value), width * 2);
}

export type LiteralFormatter = (value: number) => string;

export function chunk(
  values: ArrayLike<number>,
  start: number,
  format: LiteralFormatter,
  separator = ', ',
): string {
  const result: string[] = [];
  for (let index = start; index < Math.min(start + VALUES_PER_LINE, values.length); index++) {
    result.push(format(values[index]!));
  }
  return result.join(separator);
}
