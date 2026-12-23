import { getPattern } from './patterns';
import { activeChannels, mixerSettings } from './mixer';
import { createPhaseSampler } from './phase';
import { createExactUnitScale } from './exact-scaling';
import { guardRange, quantize, roundingBand } from './quantization';
import type { GeneratorSettings, PatternSettings } from './types';

function gcd(a: number, b: number) {
  while (b) {
    const remainder = a % b;
    a = b;
    b = remainder;
  }
  return a;
}

/** The phase numerator repeats after count / gcd(count, phases) samples.
 * Noise and changing amplitudes can distinguish equal phases. */
function samplePeriod(pattern: PatternSettings, count: number) {
  if (pattern.startPercent !== pattern.endPercent) return count;
  if (pattern.startPercent === 0) return 1;
  if (pattern.randomize && pattern.randomPercent > 0) return count;
  return count / gcd(count, pattern.phases);
}

/** Previews keep both periods. Only contributing inputs determine the output period. */
export function mixPeriods(settings: GeneratorSettings) {
  const { pattern1, pattern2, pointCount } = settings;
  const a = samplePeriod(pattern1, pointCount);
  const b = samplePeriod(pattern2, pointCount);
  const active = activeChannels(mixerSettings(settings));
  const left = active.a ? a : 1;
  const right = active.b ? b : 1;
  return { a, b, joint: (left / gcd(left, right)) * right };
}

/** Complete a freshly written prefix, never an already published preview. */
export function repeatPeriod(values: Int32Array, period: number) {
  if (period === 1) return values.fill(values[0]!, 1);
  // Double the initialized prefix. copyWithin clips the final partial copy.
  for (let end = period; end < values.length; end *= 2) values.copyWithin(end, 0, end);
  return values;
}

/** Sample with the original phase denominator. Only repeat absolute values. */
export function samplePattern(
  pattern: PatternSettings,
  settings: GeneratorSettings,
  values: Int32Array = new Int32Array(settings.pointCount),
): Int32Array {
  if (settings.minimum === settings.maximum) return values.fill(settings.minimum);
  const sampler = createPatternSampler(pattern, settings);
  const band = roundingBand(settings);
  const period = samplePeriod(pattern, values.length);
  for (let i = 0; i < period; i++) {
    values[i] = quantize(sampler.sample(i), settings.minimum, settings.maximum, sampler.exact, band);
  }
  return repeatPeriod(values, period);
}

/** Prepare coefficients and independent noise state once, without waveform temporaries. */
export function createPatternSampler(settings: PatternSettings, output: GeneratorSettings) {
  const definition = getPattern(settings.patternId);
  const count = output.pointCount;
  const rawSpan = definition.rawMaximum - definition.rawMinimum;
  const noiseSpan = settings.randomize ? rawSpan * (settings.randomPercent / 100) : 0;
  // Ivory's reversed legacy bounds also reversed its raw perturbation. Preserve
  // that sign before applying the explicit default inversion below.
  const noiseDirection = definition.invertedByDefault ? -1 : 1;
  const effectiveMinimum = definition.rawMinimum - noiseSpan / 2;
  const effectiveMaximum = definition.rawMaximum + noiseSpan / 2;
  const effectiveSpan = effectiveMaximum - effectiveMinimum;
  const outputSpan = output.maximum - output.minimum;
  const inverted = settings.invert !== definition.invertedByDefault;
  const exact = createExactUnitScale(settings, output, inverted, definition.rawMinimum === -definition.rawMaximum);
  const scaledSource = `Scaled pattern '${definition.id}'`;

  if (settings.startPercent === 0 && (count === 1 || settings.endPercent === 0)) {
    // Every active amplitude is zero. Preserve the existing natural-zero
    // mapping (including asymmetric/noisy bounds), without evaluating phases,
    // raw formulas or a private noise sequence that cannot affect any sample.
    let fraction = (0 - effectiveMinimum) / effectiveSpan;
    if (inverted) fraction = 1 - fraction;
    const value = guardRange(output.minimum + outputSpan * fraction, output.minimum, output.maximum, scaledSource);
    return {
      sample: (index: number): number => {
        exact?.select(index, 0, 0);
        return value;
      },
      exact,
    };
  }

  const phaseAt = createPhaseSampler(settings.phaseShift, count);
  const shift = phaseAt(0);
  const random = new StableRandom(settings.seed);
  const patternSource = `Pattern '${definition.id}'`;
  const envelopeSource = `Envelope for '${definition.id}'`;
  // Integer cycle counts that are multiples of the sample count return to the
  // same phase at every sample. Noise and the envelope still advance below.
  const constantRaw =
    settings.phases % count === 0
      ? guardRange(definition.evaluate(shift), definition.rawMinimum, definition.rawMaximum, patternSource)
      : undefined;

  const sample = (i: number): number => {
    let phase = shift;
    let raw: number;
    if (constantRaw !== undefined) raw = constantRaw;
    else {
      // The maximum integer product is below 10^12, well below Number's exact
      // integer limit 2^53. Do not use bitwise coercion or Math.imul here.
      const cycleNumerator = (settings.phases * i) % count;
      phase = phaseAt(cycleNumerator);
      raw = guardRange(definition.evaluate(phase), definition.rawMinimum, definition.rawMaximum, patternSource);
    }
    exact?.select(i, phase, raw);
    if (noiseSpan > 0) raw += noiseDirection * (random.nextDouble() - 0.5) * noiseSpan;

    // STYLE scales the raw waveform around its natural zero, which need not be
    // the center of an asymmetric range. EndPercent includes the final sample.
    const percent =
      count === 1 || i === 0
        ? settings.startPercent
        : i === count - 1
          ? settings.endPercent
          : settings.startPercent + ((settings.endPercent - settings.startPercent) * i) / (count - 1);
    raw *= percent / 100;
    raw = guardRange(raw, effectiveMinimum, effectiveMaximum, envelopeSource);

    let fraction = (raw - effectiveMinimum) / effectiveSpan;
    if (inverted) fraction = 1 - fraction;
    return guardRange(output.minimum + outputSpan * fraction, output.minimum, output.maximum, scaledSource);
  };
  return { sample, exact };
}

/** Version-stable uint32 Weyl sequence plus the MurmurHash3 finalizer. */
class StableRandom {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  nextDouble(): number {
    this.state = (this.state + 0x9e3779b9) >>> 0;
    let value = this.state;
    value = Math.imul(value ^ (value >>> 16), 0x85ebca6b);
    value = Math.imul(value ^ (value >>> 13), 0xc2b2ae35);
    value = (value ^ (value >>> 16)) >>> 0;
    return value / 4294967296;
  }
}
