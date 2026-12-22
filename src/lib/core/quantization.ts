import type { ExactRounding } from './exact-scaling';
import type { GeneratorSettings } from './types';

/** Round exact halfway values toward the even integer, including negative inputs. */
export function roundToEven(value: number): number {
  if (!Number.isFinite(value)) throw new RangeError('Cannot round a non-finite number.');
  const lower = Math.floor(value);
  const fraction = value - lower;
  const rounded = fraction < 0.5 ? lower : fraction > 0.5 ? lower + 1 : lower % 2 === 0 ? lower : lower + 1;
  return rounded === 0 ? 0 : rounded;
}

export function roundingBand(settings: GeneratorSettings) {
  // Qualified samples have an exact unit raw value or a proven muted midpoint. This conservative
  // band covers the bounded percentage/scaling operations and decimal input
  // conversion. It only selects exact verification; it never snaps a value.
  return 64 * Number.EPSILON * Math.max(1, Math.abs(settings.minimum), Math.abs(settings.maximum));
}

export function quantize(
  value: number,
  minimum: number,
  maximum: number,
  exact?: ExactRounding,
  verificationBand = 0,
): number {
  const bounded = guardRange(value, minimum, maximum, 'Output');
  if (exact?.available && Math.abs(bounded - (Math.floor(bounded) + 0.5)) <= verificationBand) {
    return exact.round(bounded);
  }
  return roundToEven(bounded);
}

/** Snap only a few rounding ulps; significant formula errors remain visible. */
export function guardRange(value: number, minimum: number, maximum: number, source: string): number {
  if (!Number.isFinite(value)) throw new Error(`${source} produced a non-finite value.`);
  const tolerance = 64 * Number.EPSILON * Math.max(1, Math.abs(minimum), Math.abs(maximum));
  if (value < minimum) {
    if (minimum - value > tolerance) {
      throw new Error(`${source} produced ${value}, below the allowed minimum ${minimum}.`);
    }
    return minimum;
  }
  if (value > maximum) {
    if (value - maximum > tolerance) {
      throw new Error(`${source} produced ${value}, above the allowed maximum ${maximum}.`);
    }
    return maximum;
  }
  return value;
}
