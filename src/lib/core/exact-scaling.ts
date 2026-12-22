import type { MixerSettings } from './mixer';
import type { GeneratorSettings, PatternSettings } from './types';

export interface ExactRounding {
  readonly available: boolean;
  round(approximation: number): number;
}

type RawSign = -1 | 0 | 1;
type Scope = 'square' | 'half-period' | 'quadrants' | 'midpoint';
type IntegerLine = { base: number; slope: number; denominator: number };
type FractionLine = { base: bigint; slope: bigint; denominator: bigint };
type Crossing = { lower: number; direction: -1 | 1; index: number; tie: boolean };

/** Eligibility comes from the formula and phase, never from a rounded raw value alone. */
function exactScope(id: string): Scope | undefined {
  switch (id) {
    case 'Square':
      return 'square';
    case 'SinusLo':
    case 'SinusHi':
      return 'half-period';
    case 'SinusComplete':
    case 'RisingWaves':
    case 'Whatever':
    case 'SunglassesOrBra':
    case 'IvoryTowerWithMoat':
    case 'Triangle':
    case 'Sawtooth':
      return 'quadrants';
    default:
      return undefined;
  }
}

function evenTie(lower: number): number {
  return lower % 2 === 0 ? lower : lower + 1;
}

function roundIntegerRatio(numerator: number, denominator: number): number {
  const lower = Math.floor(numerator / denominator);
  const twiceRemainder = 2 * (numerator - lower * denominator);
  const rounded = twiceRemainder < denominator ? lower : twiceRemainder > denominator ? lower + 1 : evenTie(lower);
  return rounded === 0 ? 0 : rounded;
}

/** The canonical decimal of a validated Number, not arbitrary original field text. */
function decimalRatio(value: number): { numerator: bigint; denominator: bigint } {
  const [significand, exponent = '0'] = String(value).split('e');
  const fractionalDigits = significand!.split('.')[1]?.length ?? 0;
  const power = Number(exponent) - fractionalDigits;
  const digits = BigInt(significand!.replace('.', ''));
  // Finite percentages are in [0, 100]. Their canonical decimal expansion has
  // at most 324 fractional places, even for the smallest positive Number.
  return power < 0
    ? { numerator: digits, denominator: 10n ** BigInt(-power) }
    : { numerator: digits * 10n ** BigInt(power), denominator: 1n };
}

/** A scaled value is (base + slope * sampleIndex) / denominator. */
class ExactLine {
  private fractional?: FractionLine;
  private crossing?: Crossing;
  private constantRound?: number;

  private constructor(
    private readonly lastIndex: number,
    private readonly integer: IntegerLine | undefined,
    fractional?: FractionLine,
  ) {
    this.fractional = fractional;
  }

  static integers(lastIndex: number, line: IntegerLine): ExactLine {
    return new ExactLine(lastIndex, line);
  }

  static fractions(lastIndex: number, line: FractionLine): ExactLine {
    return new ExactLine(lastIndex, undefined, line);
  }

  asFraction(): FractionLine {
    return (this.fractional ??= {
      base: BigInt(this.integer!.base),
      slope: BigInt(this.integer!.slope),
      denominator: BigInt(this.integer!.denominator),
    });
  }

  round(index: number, approximation: number): number {
    if (this.integer) {
      return roundIntegerRatio(this.integer.base + this.integer.slope * index, this.integer.denominator);
    }
    if (this.constantRound !== undefined) return this.constantRound;
    const lower = Math.floor(approximation);
    if (this.crossing?.lower !== lower) {
      const { base, slope, denominator } = this.asFraction();
      let offset = BigInt(2 * lower + 1) * denominator - 2n * base;
      if (slope === 0n) {
        this.constantRound = offset > 0n ? lower : offset < 0n ? lower + 1 : evenTie(lower);
        return this.constantRound;
      }
      const direction = slope < 0n ? -1 : 1;
      let rate = 2n * slope;
      if (direction < 0) {
        rate = -rate;
        offset = -offset;
      }
      let boundary = offset / rate;
      let remainder = offset % rate;
      if (remainder < 0n) {
        boundary--;
        remainder += rate;
      }
      // Cache the exact crossing of this half integer. Dense decimal-envelope
      // candidates then compare ordinary sample indices, without BigInt work
      // on every sample. Each line holds at most one crossing.
      this.crossing = {
        lower,
        direction,
        index: boundary < 0n ? -1 : boundary > BigInt(this.lastIndex) ? this.lastIndex + 1 : Number(boundary),
        tie: remainder === 0n,
      };
    }
    return roundCrossing(index, this.crossing!);
  }
}

function roundCrossing(index: number, crossing: Crossing) {
  const { lower } = crossing;
  const position = index < crossing.index ? -1 : index > crossing.index ? 1 : crossing.tie ? 0 : -1;
  const comparison = position * crossing.direction;
  const rounded = comparison < 0 ? lower : comparison > 0 ? lower + 1 : evenTie(lower);
  return rounded === 0 ? 0 : rounded;
}

function isExactPhase(scope: Scope, phase: number) {
  return (
    scope === 'square' ||
    (scope === 'half-period' && (phase === 0 || phase === 90)) ||
    (scope === 'quadrants' && (phase === 0 || phase === 45 || phase === 90 || phase === 135))
  );
}

/** Prepared, bounded state; no per-sample fraction objects or unbounded cache. */
export class ExactUnitScale implements ExactRounding {
  private readonly lines: (ExactLine | undefined)[] = new Array(3);
  private decimalEndpoints?: { start: bigint; difference: bigint; denominator: bigint };
  private readonly distance: number;
  private readonly integerEndpoints: boolean;
  index = 0;
  sign: RawSign | undefined;

  constructor(
    private readonly scope: Scope,
    private readonly pattern: PatternSettings,
    private readonly output: GeneratorSettings,
    private readonly inverted: boolean,
    private readonly zeroAmplitudeMidpoint = false,
  ) {
    this.distance = Math.max(1, output.pointCount - 1);
    this.integerEndpoints = Number.isInteger(pattern.startPercent) && Number.isInteger(pattern.endPercent);
  }

  get available(): boolean {
    return this.sign !== undefined;
  }

  select(index: number, phase: number, raw: number): void {
    this.index = index;
    // Nonnegative envelope endpoints prove these zeros without relying on an
    // interpolated value that might have rounded or underflowed to zero. Noise
    // is also annihilated; symmetric raw bounds then map to the exact midpoint.
    if (
      this.zeroAmplitudeMidpoint &&
      (index === 0 || this.output.pointCount === 1
        ? this.pattern.startPercent === 0
        : index === this.output.pointCount - 1
          ? this.pattern.endPercent === 0
          : this.pattern.startPercent === 0 && this.pattern.endPercent === 0)
    ) {
      this.sign = 0;
      return;
    }
    this.sign =
      isExactPhase(this.scope, phase) && (raw === -1 || raw === 0 || raw === 1)
        ? ((this.inverted ? -raw : raw) as RawSign)
        : undefined;
  }

  line(): ExactLine {
    const sign = this.sign!;
    const key = sign + 1;
    let line = this.lines[key];
    if (line) return line;
    const { minimum, maximum } = this.output;
    const span = maximum - minimum;
    const distance = this.distance;
    if (this.integerEndpoints || sign === 0) {
      // All products are integers: |base| and |slope * index| are below 4e14
      // individually. Their sum, mixed sums, division remainder products and
      // doubled remainders remain below Number.MAX_SAFE_INTEGER.
      const start = sign === 0 ? 0 : this.pattern.startPercent;
      const difference = sign === 0 ? 0 : this.pattern.endPercent - start;
      line = ExactLine.integers(distance, {
        base: 100 * (minimum + maximum) * distance + sign * span * start * distance,
        slope: sign * span * difference,
        denominator: 200 * distance,
      });
    } else {
      if (!this.decimalEndpoints) {
        const start = decimalRatio(this.pattern.startPercent);
        const end = decimalRatio(this.pattern.endPercent);
        const denominator = start.denominator > end.denominator ? start.denominator : end.denominator;
        const first = start.numerator * (denominator / start.denominator);
        const last = end.numerator * (denominator / end.denominator);
        this.decimalEndpoints = { start: first, difference: last - first, denominator };
      }
      const { start, difference, denominator } = this.decimalEndpoints;
      const scaledSign = BigInt(sign * span);
      const count = BigInt(distance);
      line = ExactLine.fractions(distance, {
        base: 100n * BigInt(minimum + maximum) * count * denominator + scaledSign * start * count,
        slope: scaledSign * difference,
        denominator: 200n * count * denominator,
      });
    }
    this.lines[key] = line;
    return line;
  }

  round(approximation: number): number {
    return this.line().round(this.index, approximation);
  }
}

export function createExactUnitScale(
  pattern: PatternSettings,
  output: GeneratorSettings,
  inverted: boolean,
  symmetricRawBounds = false,
): ExactUnitScale | undefined {
  const scope = !pattern.randomize || pattern.randomPercent === 0 ? exactScope(pattern.patternId) : undefined;
  const zeroAmplitudeMidpoint =
    symmetricRawBounds && (pattern.startPercent === 0 || (output.pointCount > 1 && pattern.endPercent === 0));
  return scope || zeroAmplitudeMidpoint
    ? new ExactUnitScale(scope ?? 'midpoint', pattern, output, inverted, zeroAmplitudeMidpoint)
    : undefined;
}

// Use twice the signed amplitude to keep half-integer range centers exact.
function amplitude(input: ExactUnitScale | undefined, gain: number, centerSum: bigint) {
  if (!gain || !input) return { base: 0n, slope: 0n, denominator: 1n };
  const line = input.line().asFraction();
  const level = decimalRatio(gain);
  return {
    base: (2n * line.base - centerSum * line.denominator) * level.numerator,
    slope: 2n * line.slope * level.numerator,
    denominator: 100n * line.denominator * level.denominator,
  };
}

/** Resolve only samples near a rounding boundary. Cache one evaluator per raw sign pair. */
export class ExactMix implements ExactRounding {
  private readonly evaluators: (((index: number, approximation: number) => number) | undefined)[] = new Array(9);
  private readonly gainA: number;
  private readonly gainB: number;
  constructor(
    private readonly first: ExactUnitScale | undefined,
    private readonly second: ExactUnitScale | undefined,
    private readonly mixer: MixerSettings,
    private readonly output: GeneratorSettings,
  ) {
    this.gainA = mixer.mixMode === 'crossfade' && mixer.crossfade === 100 ? 0 : mixer.gainA;
    this.gainB = mixer.mixMode === 'crossfade' && mixer.crossfade === 0 ? 0 : mixer.gainB;
  }
  get available() {
    return (!this.gainA || !!this.first?.available) && (!this.gainB || !!this.second?.available);
  }
  round(approximation: number) {
    const key = ((this.first?.sign ?? 0) + 1) * 3 + (this.second?.sign ?? 0) + 1;
    const evaluate = (this.evaluators[key] ??= this.prepare());
    return evaluate(this.first?.index ?? this.second?.index ?? 0, approximation);
  }
  private prepare() {
    const { minimum, maximum, pointCount } = this.output;
    const sum = BigInt(minimum + maximum);
    const a = amplitude(this.first, this.gainA, sum);
    const b = amplitude(this.second, this.gainB, sum);
    const mode = this.mixer.mixMode;
    const common = a.denominator * b.denominator;
    const ax = a.base * b.denominator,
      ay = a.slope * b.denominator;
    const bx = b.base * a.denominator,
      by = b.slope * a.denominator;
    if (mode === 'multiply') {
      const denominator = BigInt(maximum - minimum) * common * common;
      let fixed: number | undefined;
      return (index: number, approximation: number) => {
        if (fixed !== undefined) return fixed;
        const x = ax + ay * BigInt(index),
          y = bx + by * BigInt(index);
        const lower = Math.floor(approximation);
        const diff = x * y + (sum - BigInt(2 * lower + 1)) * denominator;
        const rounded = diff === 0n ? evenTie(lower) : diff < 0n ? lower : lower + 1;
        if (!ay && !by) fixed = rounded;
        return rounded;
      };
    }
    const balance = mode === 'crossfade' ? decimalRatio(this.mixer.crossfade) : undefined;
    const scale = balance ? 100n * balance.denominator : mode === 'average' ? 2n : 1n;
    const left = balance ? scale - balance.numerator : 1n;
    const right = balance ? balance.numerator : mode === 'subtract' ? -1n : 1n;
    const line = ExactLine.fractions(pointCount - 1, {
      base: sum * common * scale + ax * left + bx * right,
      slope: ay * left + by * right,
      denominator: 2n * common * scale,
    });
    return (index: number, approximation: number) => line.round(index, approximation);
  }
}
