import { validateSettings } from './settings';
import { getPattern } from './patterns';
import { createMixer, isZeroMix, mixerSettings, selectedInput } from './mixer';
import { createPhaseSampler } from './phase';
import { createExactUnitScale, ExactMix, type ExactRounding } from './exact-scaling';
import type { GenerationResult, GeneratorSettings, PatternSettings } from './types';

/** Round exact halfway values toward the even integer, including negative inputs. */
export function roundToEven(value: number): number {
  if (!Number.isFinite(value)) throw new RangeError('Cannot round a non-finite number.');
  const lower = Math.floor(value);
  const fraction = value - lower;
  const rounded = fraction < 0.5 ? lower : fraction > 0.5 ? lower + 1 : lower % 2 === 0 ? lower : lower + 1;
  return rounded === 0 ? 0 : rounded;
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
  signs?: Uint8Array;
  preview: Int32Array;
}

export interface MixerInputs {
  same?: boolean;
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
  reusePreview = false,
) {
  const { sample, exact } = createPatternSampler(settings[key], settings);
  const cached = inputs?.[key];
  if (cached) {
    return {
      exact,
      sample(index: number) {
        if (exact) {
          const sign = ((cached.signs![index >> 2]! >> ((index & 3) * 2)) & 3) - 1;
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
      signs: exact ? new Uint8Array(Math.ceil(preview.length / 4)) : undefined,
      preview,
    });
  return {
    exact,
    sample(index: number) {
      const value = sample(index);
      if (!reusePreview) preview[index] = quantize(value, settings.minimum, settings.maximum, exact, band);
      if (saved) {
        saved.raw[index] = value;
        // Each position is written once. Codes 0..2 mean -1, 0, +1 and 3 means unavailable.
        if (saved.signs) saved.signs[index >> 2]! |= ((exact!.sign ?? 2) + 1) << ((index & 3) * 2);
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
  previews?: Partial<Pick<GenerationResult, 'pattern1Values' | 'pattern2Values'>>,
): GenerationResult {
  const count = settings.pointCount;
  const selected = selectedInput(settings);
  if (inputs?.same) inputs.pattern1 ??= inputs.pattern2;
  // A cold mixer may already have the rounded, immutable channel previews.
  const previewA = previews?.pattern1Values ?? (inputs?.same ? previews?.pattern2Values : undefined);
  const pattern1Values = inputs?.pattern1?.preview ?? previewA ?? new Int32Array(count);
  const constant = settings.minimum === settings.maximum;
  const pattern2Values =
    share && (constant || inputs?.same)
      ? pattern1Values
      : (inputs?.pattern2?.preview ?? previews?.pattern2Values ?? new Int32Array(count));
  const absoluteValues =
    share && (selected !== undefined || constant)
      ? selected === 0
        ? pattern1Values
        : pattern2Values
      : new Int32Array(count);

  const mixer = mixerSettings(settings);
  const silent = selected === undefined && isZeroMix(mixer);
  if (constant || silent) {
    // Valid equal bounds determine every sample independently of the patterns.
    const midpoint = roundToEven((settings.minimum + settings.maximum) / 2);
    if (constant) {
      pattern1Values.fill(midpoint);
      if (!share) pattern2Values.fill(midpoint);
    } else {
      // Only missing previews need sampling. Keep any warm unrounded sources.
      if (!inputs?.pattern1 && !previewA) fillPreview(pattern1Values, settings.pattern1, settings);
      if (pattern2Values !== pattern1Values && !inputs?.pattern2 && !previews?.pattern2Values)
        fillPreview(pattern2Values, settings.pattern2, settings);
    }
    if (!constant || !share) absoluteValues.fill(midpoint);
    const values = share && !settings.delta ? absoluteValues : new Int32Array(count);
    if (settings.delta) values[0] = midpoint;
    else if (!share) values.fill(midpoint);
    return { values, absoluteValues, pattern1Values, pattern2Values, startValue: absoluteValues[0]! };
  }

  const first = tableSource(settings, 'pattern1', pattern1Values, inputs, !!previewA);
  const second = inputs?.same
    ? first
    : tableSource(settings, 'pattern2', pattern2Values, inputs, !!previews?.pattern2Values);
  if (inputs?.same) inputs.pattern2 = inputs.pattern1;
  const verificationBand = roundingBand(settings);
  const extremum = mixer.mixMode === 'minimum' || mixer.mixMode === 'maximum';
  // A single channel is the linear sum of its scaled amplitude and zero.
  // Its exact rounding must be independent of the other channel's phase.
  const level = (source: typeof first, gain: number) =>
    gain === 100
      ? source.exact
      : new ExactMix(source.exact, undefined, { ...mixer, mixMode: 'add', gainA: gain, gainB: 0 }, settings);
  const levels =
    selected === undefined && extremum ? [level(first, mixer.gainA), level(second, mixer.gainB)] : undefined;
  const mix =
    selected === undefined
      ? createMixer(mixer, settings.minimum, settings.maximum, (value, channel) =>
          quantize(value, settings.minimum, settings.maximum, levels![channel], verificationBand),
        )
      : undefined;
  const mixed = mix && !extremum ? new ExactMix(first.exact, second.exact, mixer, settings) : undefined;
  for (let i = 0; i < count; i++) {
    const a = first.sample(i);
    const b = second === first ? a : second.sample(i);

    // Arithmetic uses unrounded samples. Monotonic rounding commutes with min/max.
    if (!mix) {
      if (!share) absoluteValues[i] = selected === 0 ? pattern1Values[i]! : pattern2Values[i]!;
    } else if (extremum) absoluteValues[i] = mix(a, b);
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
  fillPreview(values, pattern, settings);
  return values;
}

function fillPreview(values: Int32Array, pattern: PatternSettings, settings: GeneratorSettings) {
  const sampler = createPatternSampler(pattern, settings);
  const band = roundingBand(settings);
  for (let i = 0; i < values.length; i++) {
    values[i] = quantize(sampler.sample(i), settings.minimum, settings.maximum, sampler.exact, band);
  }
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
