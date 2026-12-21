import { normalizePhase } from '../lib/core/phase';

const decimalSyntax = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

/** Parse decimal syntax only. Overflow remains nonfinite so callers can explain it. */
export function parseDecimalInput(raw: string): number | undefined {
  const input = raw.trim();
  if (!decimalSyntax.test(input)) return undefined;
  const value = Number(input);
  // A nonzero decimal that completely underflows must not silently become zero.
  const significand = input.split(/[eE]/, 1)[0]!;
  if (value === 0 && /[1-9]/.test(significand)) return undefined;
  return value;
}

/** Check exact decimal integrality before Number conversion can hide a fraction. */
export function isWholeDecimalInput(raw: string): boolean {
  const input = raw.trim();
  if (!decimalSyntax.test(input)) return false;
  const [significand, exponent = '0'] = input.split(/[eE]/);
  const digits = significand!.replace(/[+.-]/g, '');
  if (!/[1-9]/.test(digits)) return true;
  const dot = significand!.indexOf('.');
  const fractionalDigits = dot < 0 ? 0 : significand!.length - dot - 1;
  let trailingZeros = 0;
  for (let index = digits.length - 1; index >= 0 && digits[index] === '0'; index--) trailingZeros++;
  // Only compare the exponent with input-length counts. Never expand it into
  // a huge integer or a zero-filled string, even for extreme exponent text.
  return Number(exponent) + trailingZeros >= fractionalDigits;
}

function decimalPlaces(value: number): number {
  const [significand, exponent = '0'] = String(value).split('e');
  return Math.max(0, (significand!.split('.')[1]?.length ?? 0) - Number(exponent));
}

function cleanDecimal(value: number, precision: number): number {
  // Preserve useful typed precision without exposing binary addition artifacts.
  return precision <= 100 && Math.abs(value) < 1e21 ? Number(value.toFixed(precision)) : value;
}

/** Keep decimal slider editing free of modulo residue without crossing a boundary. */
function phasePosition(value: number): number {
  const normalized = normalizePhase(value);
  const cleaned = cleanDecimal(normalized, decimalPlaces(value));
  return normalized !== 0 && (cleaned === 0 || cleaned >= 180) ? normalized : cleaned;
}

/** Invalid text stays untouched; valid decimal input advances by the requested step. */
export function stepDecimalInput(
  raw: string,
  delta: number,
  minimum = -Infinity,
  maximum = Infinity,
  integer = false,
): string | undefined {
  const value = parseDecimalInput(raw);
  if (value === undefined || !Number.isFinite(value) || !Number.isFinite(delta)) return undefined;
  if (integer && !isWholeDecimalInput(raw)) return undefined;
  const next = Math.min(maximum, Math.max(minimum, value + delta));
  if (!Number.isFinite(next)) return undefined;
  return String(cleanDecimal(next, Math.max(decimalPlaces(value), decimalPlaces(delta))));
}

/** Project a field onto a slider without changing the original text or its precision. */
export function sliderPosition(raw: string, minimum: number, maximum: number, wrapPhase = false): number {
  const value = parseDecimalInput(raw);
  if (value === undefined || !Number.isFinite(value)) return minimum;
  return wrapPhase ? phasePosition(value) : Math.min(maximum, Math.max(minimum, value));
}

/** Pointer interaction uses the slider's configured resolution, then wraps phases. */
export function sliderInputValue(
  raw: string,
  minimum: number,
  maximum: number,
  step: number,
  wrapPhase = false,
): string | undefined {
  const value = parseDecimalInput(raw);
  if (value === undefined || !Number.isFinite(value) || !Number.isFinite(step) || step <= 0) return undefined;
  const bounded = Math.min(maximum, Math.max(minimum, value));
  const snapped = minimum + Math.round((bounded - minimum) / step) * step;
  const precise = cleanDecimal(snapped, Math.max(decimalPlaces(minimum), decimalPlaces(step)));
  const next = Math.min(maximum, Math.max(minimum, precise));
  return String(wrapPhase ? phasePosition(next) : next);
}
