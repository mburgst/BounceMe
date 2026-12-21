import { getPattern } from './patterns';
import { createMixer, mixerSettings, mixModes } from './mixer';
import { createPhaseSampler } from './phase';
import { createExactUnitScale, ExactMix, type ExactRounding } from './exact-scaling';
import type { GenerationResult, GeneratorSettings, PatternSettings } from './types';

export const limits = Object.freeze({
  maximumPointCount: 999_999,
  minimumPhaseCount: 0,
  maximumPhaseCount: 999_999,
  minimumOutputValue: -999_999,
  maximumOutputValue: 999_999,
  minimumSeed: -2_147_483_648,
  maximumSeed: 2_147_483_647,
});

/** Round exact halfway values toward the even integer, including negative inputs. */
export function roundToEven(value: number): number {
  if (!Number.isFinite(value)) throw new RangeError('Cannot round a non-finite number.');
  const lower = Math.floor(value);
  const fraction = value - lower;
  const rounded = fraction < 0.5 ? lower : fraction > 0.5 ? lower + 1 : lower % 2 === 0 ? lower : lower + 1;
  return rounded === 0 ? 0 : rounded;
}

/** Validate untrusted/imported settings as well as normal TypeScript callers. */
export function validateSettings(settings: GeneratorSettings): void {
  if (settings === null || typeof settings !== 'object' || Array.isArray(settings)) {
    throw new TypeError('Settings must be an object.');
  }
  integerInRange(settings.pointCount, 1, limits.maximumPointCount, 'pointCount');
  integerInRange(settings.minimum, limits.minimumOutputValue, limits.maximumOutputValue, 'minimum');
  integerInRange(settings.maximum, limits.minimumOutputValue, limits.maximumOutputValue, 'maximum');
  if (settings.minimum > settings.maximum) {
    throw new RangeError('minimum must not be greater than maximum.');
  }
  integerInRange(settings.activePattern, 0, 1, 'activePattern');
  booleanValue(settings.mix, 'mix');
  const mixer = mixerSettings(settings);
  if (typeof mixer.mixMode !== 'string' || !Object.hasOwn(mixModes, mixer.mixMode))
    throw new RangeError('Unknown mixer mode.');
  percentage(mixer.gainA, 'gainA');
  percentage(mixer.gainB, 'gainB');
  percentage(mixer.crossfade, 'crossfade');
  booleanValue(settings.delta, 'delta');
  validatePattern(settings.pattern1, 'pattern1');
  validatePattern(settings.pattern2, 'pattern2');
}

/**
 * Pure, synchronous calculation with no DOM, server or platform dependency.
 * Run this function in a worker when generating large tables in the UI.
 */
export function generate(settings: GeneratorSettings): GenerationResult {
  validateSettings(settings);
  return generateTable(settings, false);
}

interface MixerSource {
  raw: Float64Array;
  signs?: Int8Array;
  preview: Int32Array;
}

export interface MixerInputs {
  pattern1?: MixerSource;
  pattern2?: MixerSource;
}

/** Reuse the pre-quantization value and the proof of exact scaling together.
 * The rounded chart alone cannot reproduce a fractional mix. */
function tableSource(
  settings: GeneratorSettings,
  key: 'pattern1' | 'pattern2',
  preview: Int32Array,
  inputs?: MixerInputs,
) {
  const { sample, exact } = createPatternSampler(settings[key], settings);
  const cached = inputs?.[key];
  if (cached) {
    return {
      exact,
      sample(index: number) {
        if (exact) {
          const sign = cached.signs![index]!;
          exact.index = index;
          exact.sign = sign === 2 ? undefined : (sign as -1 | 0 | 1);
        }
        return cached.raw[index]!;
      },
    };
  }
  const band = roundingBand(settings);
  const saved =
    inputs &&
    (inputs[key] = {
      raw: new Float64Array(preview.length),
      signs: exact ? new Int8Array(preview.length) : undefined,
      preview,
    });
  return {
    exact,
    sample(index: number) {
      const value = sample(index);
      preview[index] = quantize(value, settings.minimum, settings.maximum, exact, band);
      if (saved) {
        saved.raw[index] = value;
        if (saved.signs) saved.signs[index] = exact!.sign ?? 2;
      }
      return value;
    },
  };
}

/** The engine owns its immutable samples. Public generate() callers receive independent arrays. */
export function generateTable(
  settings: GeneratorSettings,
  share: boolean,
  inputs?: MixerInputs,
): GenerationResult {
  const count = settings.pointCount;
  const pattern1Values = inputs?.pattern1?.preview ?? new Int32Array(count);
  const constant = settings.minimum === settings.maximum;
  const pattern2Values = share && constant ? pattern1Values : (inputs?.pattern2?.preview ?? new Int32Array(count));
  const absoluteValues =
    share && (!settings.mix || constant)
      ? settings.activePattern === 0
        ? pattern1Values
        : pattern2Values
      : new Int32Array(count);

  if (settings.minimum === settings.maximum) {
    // Valid equal bounds determine every sample independently of the patterns.
    pattern1Values.fill(settings.minimum);
    if (!share) {
      pattern2Values.fill(settings.minimum);
      absoluteValues.fill(settings.minimum);
    }
    const values = share && !settings.delta ? absoluteValues : new Int32Array(count);
    if (settings.delta) values[0] = settings.minimum;
    else if (!share) values.fill(settings.minimum);
    return { values, absoluteValues, pattern1Values, pattern2Values, startValue: absoluteValues[0]! };
  }

  const first = tableSource(settings, 'pattern1', pattern1Values, inputs);
  const second = tableSource(settings, 'pattern2', pattern2Values, inputs);
  const mixer = mixerSettings(settings);
  const mix = settings.mix ? createMixer(mixer, settings.minimum, settings.maximum) : undefined;
  const fullGain = mixer.gainA === 100 && mixer.gainB === 100;
  const mixed = mix ? new ExactMix(first.exact, second.exact, mixer, settings) : undefined;
  // At the crossfade stops use the same exact rounding as the selected input.
  const useA = mixer.mixMode === 'crossfade' && mixer.crossfade === 0 && mixer.gainA === 100;
  const useB = mixer.mixMode === 'crossfade' && mixer.crossfade === 100 && mixer.gainB === 100;
  const verificationBand = roundingBand(settings);
  for (let i = 0; i < count; i++) {
    const a = first.sample(i);
    const b = second.sample(i);

    // Arithmetic uses unrounded samples. Monotonic rounding commutes with min/max.
    if (!mix) {
      if (!share) absoluteValues[i] = settings.activePattern === 0 ? pattern1Values[i]! : pattern2Values[i]!;
    } else if (useA) absoluteValues[i] = pattern1Values[i]!;
    else if (useB) absoluteValues[i] = pattern2Values[i]!;
    else if (fullGain && mixer.mixMode === 'minimum')
      absoluteValues[i] = Math.min(pattern1Values[i]!, pattern2Values[i]!);
    else if (fullGain && mixer.mixMode === 'maximum')
      absoluteValues[i] = Math.max(pattern1Values[i]!, pattern2Values[i]!);
    else absoluteValues[i] = quantize(mix(a, b), settings.minimum, settings.maximum, mixed, verificationBand);
  }

  const values = share && !settings.delta ? absoluteValues : outputValues(absoluteValues, settings.delta);
  return { values, absoluteValues, pattern1Values, pattern2Values, startValue: absoluteValues[0]! };
}

function roundingBand(settings: GeneratorSettings) {
  // Qualified samples have an exact unit raw value or a proven muted midpoint. This conservative
  // band covers the bounded percentage/scaling operations and decimal input
  // conversion. It only selects exact verification; it never snaps a value.
  return 64 * Number.EPSILON * Math.max(1, Math.abs(settings.minimum), Math.abs(settings.maximum));
}

/** Refresh a single preview after validation. Mixing still needs both unrounded samplers. */
export function samplePattern(pattern: PatternSettings, settings: GeneratorSettings): Int32Array {
  const values = new Int32Array(settings.pointCount);
  if (settings.minimum === settings.maximum) return values.fill(settings.minimum);
  const sampler = createPatternSampler(pattern, settings);
  const band = roundingBand(settings);
  for (let i = 0; i < values.length; i++) {
    values[i] = quantize(sampler.sample(i), settings.minimum, settings.maximum, sampler.exact, band);
  }
  return values;
}

/** Keep the first absolute sample as the anchor of a signed delta stream. */
export function outputValues(absolute: Int32Array, delta: boolean): Int32Array {
  if (!delta) return absolute.slice();
  const values = new Int32Array(absolute.length);
  values[0] = absolute[0]!;
  for (let i = 1; i < absolute.length; i++) {
    values[i] = absolute[i]! - absolute[i - 1]!;
  }
  return values;
}

/** Prepare coefficients and independent noise state once, without waveform temporaries. */
function createPatternSampler(settings: PatternSettings, output: GeneratorSettings) {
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

function quantize(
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
function guardRange(value: number, minimum: number, maximum: number, source: string): number {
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

function validatePattern(settings: PatternSettings, name: string): void {
  if (settings === null || typeof settings !== 'object' || Array.isArray(settings)) {
    throw new TypeError(`${name} must be an object.`);
  }
  if (typeof settings.patternId !== 'string' || settings.patternId.trim() === '') {
    throw new TypeError(`${name}.patternId is required.`);
  }
  getPattern(settings.patternId);
  integerInRange(settings.phases, limits.minimumPhaseCount, limits.maximumPhaseCount, `${name}.phases`);
  if (!Number.isFinite(settings.phaseShift)) throw new RangeError(`${name}.phaseShift must be a finite number.`);
  percentage(settings.startPercent, `${name}.startPercent`);
  percentage(settings.endPercent, `${name}.endPercent`);
  percentage(settings.randomPercent, `${name}.randomPercent`);
  booleanValue(settings.invert, `${name}.invert`);
  booleanValue(settings.randomize, `${name}.randomize`);
  integerInRange(settings.seed, limits.minimumSeed, limits.maximumSeed, `${name}.seed`);
}

function integerInRange(value: number, minimum: number, maximum: number, name: string): void {
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new RangeError(`${name} must be an integer between ${minimum} and ${maximum}.`);
  }
}

function percentage(value: number, name: string): void {
  if (!Number.isFinite(value) || value < 0 || value > 100) {
    throw new RangeError(`${name} must be a finite percentage between 0 and 100.`);
  }
}

function booleanValue(value: boolean, name: string): void {
  if (typeof value !== 'boolean') throw new TypeError(`${name} must be true or false.`);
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
