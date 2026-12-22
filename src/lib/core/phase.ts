const period = 180;
const axisStep = 45 / 8;
const axisCount = 32;
const bits = new DataView(new ArrayBuffer(8));

/** The actual adjacent binary64 value, used only after an exact side comparison. */
function adjacent(value: number, direction: -1 | 1): number {
  if (value === 0) return direction < 0 ? -Number.MIN_VALUE : Number.MIN_VALUE;
  bits.setFloat64(0, value);
  bits.setBigUint64(0, bits.getBigUint64(0) + BigInt(direction));
  return bits.getFloat64(0);
}

const belowPeriod = adjacent(period, -1);

/** Preserve the side of exact axes, even for tiny negative offsets. */
export function phaseRemainder(value: number): number {
  const offset = value % period;
  return offset === 0 ? 0 : offset;
}

/** Wrap a finite phase into [0, 180), including negative and large values. */
export function normalizePhase(phase: number): number {
  const remainder = phase % period;
  let normalized = remainder;
  if (remainder < 0) {
    normalized += period;
    // Adding 180 can land on a branch/analytic axis even though the original
    // remainder is on one side. The axis minus 180 is an exact binary boundary.
    // This also preserves a tiny negative remainder just before the wrap.
    if (normalized % axisStep === 0 && remainder !== normalized - period) {
      normalized = adjacent(normalized, remainder < normalized - period ? -1 : 1);
    }
  }
  return normalized === 0 ? 0 : normalized;
}

/** Represent the finite binary64 input exactly, independently of decimal text. */
function binaryRatio(value: number): { numerator: bigint; denominator: bigint } {
  if (value === 0) return { numerator: 0n, denominator: 1n };
  bits.setFloat64(0, value);
  const encoded = bits.getBigUint64(0);
  const exponent = Number((encoded >> 52n) & 2047n);
  const mantissa = (encoded & ((1n << 52n) - 1n)) + (exponent === 0 ? 0n : 1n << 52n);
  const signed = encoded >> 63n ? -mantissa : mantissa;
  const power = exponent === 0 ? -1074 : exponent - 1075;
  return power < 0
    ? { numerator: signed, denominator: 1n << BigInt(-power) }
    : { numerator: signed << BigInt(power), denominator: 1n };
}

/** Round a positive phase ratio to binary64, including subnormal residuals. */
function ratioToNumber(numerator: bigint, denominator: bigint): number {
  if (numerator === 0n) return 0;
  let exponent = numerator.toString(2).length - denominator.toString(2).length;
  if (exponent >= 0 ? numerator < denominator << BigInt(exponent) : numerator << BigInt(-exponent) < denominator)
    exponent--;
  const shift = Math.min(1074, 52 - exponent);
  const scaled = numerator << BigInt(shift);
  let significand = scaled / denominator;
  const remainder = scaled % denominator;
  if (2n * remainder > denominator || (2n * remainder === denominator && significand % 2n !== 0n)) significand++;
  return Number(significand) * 2 ** -shift;
}

function circularSide(value: number, axis: number): number {
  if (axis === period && value === 0) return 0;
  const difference = value - axis;
  // Return the side directly: subtracting and then adding 180 would erase a
  // tiny positive residual when comparing it with the axis at the period end.
  if (difference > period / 2) return -1;
  if (difference < -period / 2) return 1;
  return Math.sign(difference);
}

function besideAxis(axisIndex: number, side: -1 | 1) {
  return axisIndex === 0 || axisIndex === axisCount
    ? side < 0
      ? belowPeriod
      : Number.MIN_VALUE
    : adjacent(axisIndex * axisStep, side);
}

/**
 * Preserve phase/axis provenance after adding an exact integer cycle fraction.
 * Inputs come from validated generator settings; cycleNumerator is in [0, N).
 */
export function createPhaseSampler(phaseShift: number, pointCount: number): (cycleNumerator: number) => number {
  const signedShift = phaseRemainder(phaseShift);
  const shift = normalizePhase(phaseShift);
  const cache = new Map<number, number>();
  let exact: { base: bigint; step: bigint; denominator: bigint; period: bigint } | undefined;
  // This only selects exact verification, never snaps a phase. The fast path
  // has a bounded multiply/divide/add/wrap sequence with magnitudes below 360.
  const candidateDistance = 8 * Number.EPSILON * 360;

  return (cycleNumerator: number): number => {
    const phase = normalizePhase(shift + (period * cycleNumerator) / pointCount);
    const axisIndex = Math.round(phase / axisStep);
    const axis = axisIndex * axisStep;
    if (Math.abs(phase - axis) > candidateDistance) return phase;
    const cached = cache.get(cycleNumerator);
    if (cached !== undefined) return cached;

    if (!exact) {
      const fraction = binaryRatio(signedShift);
      const denominator = fraction.denominator * BigInt(pointCount);
      exact = {
        base: fraction.numerator * BigInt(pointCount),
        step: 180n * fraction.denominator,
        denominator,
        period: 180n * denominator,
      };
    }
    let numerator = (exact.base + exact.step * BigInt(cycleNumerator)) % exact.period;
    if (numerator < 0n) numerator += exact.period;
    let difference = 8n * numerator - BigInt(axisIndex * 45) * exact.denominator;
    if (difference > 4n * exact.period) difference -= 8n * exact.period;
    else if (difference < -4n * exact.period) difference += 8n * exact.period;
    const side = difference < 0n ? -1 : difference > 0n ? 1 : 0;

    let result = phase;
    if (side === 0) result = axis === period ? 0 : axis;
    else if (circularSide(phase, axis) !== side) {
      result = ratioToNumber(numerator, exact.denominator);
      if (result >= period) result = 0;
      // Some exact positions cannot be represented without landing on an axis.
      // Keep their proven side; exact axes themselves were handled above.
      if (circularSide(result, axis) !== side) result = besideAxis(axisIndex, side);
    }
    // N <= 999999 makes distinct cycle residues at least 180/999999 apart.
    // That is far wider than the verification band, so at most one residue
    // can approach each of the 32 axes. The explicit cap also bounds storage.
    if (cache.size < axisCount) cache.set(cycleNumerator, result);
    return result;
  };
}
