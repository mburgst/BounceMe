import { validateSettings } from './settings';
import { createMixer, isZeroMix, mixerSettings, selectedInput } from './mixer';
import { ExactMix } from './exact-scaling';
import type { GenerationResult, GeneratorSettings } from './types';
import { quantize, roundingBand, roundToEven } from './quantization';
import { fillPreview } from './pattern-sampler';
import { tableSource, type MixerInputs } from './mixer-sources';

/**
 * Pure, synchronous calculation with no DOM, server or platform dependency.
 * Run this function in a worker when generating large tables in the UI.
 */
export function generate(settings: GeneratorSettings): GenerationResult {
  validateSettings(settings);
  return generateTable(settings, false);
}

/** The engine owns its immutable samples. Public generate() callers receive independent arrays. */
export function generateTable(
  settings: GeneratorSettings,
  share: boolean,
  inputs?: MixerInputs,
  previews?: Partial<Pick<GenerationResult, 'pattern1Values' | 'pattern2Values'>> & { same?: boolean },
): GenerationResult {
  const count = settings.pointCount;
  const selected = selectedInput(settings);
  const same = share && (inputs?.same ?? previews?.same);
  if (inputs?.same) inputs.pattern1 ??= inputs.pattern2;
  // A cold mixer may already have the rounded, immutable channel previews.
  const previewA = previews?.pattern1Values ?? (same ? previews?.pattern2Values : undefined);
  const pattern1Values = inputs?.pattern1?.preview ?? previewA ?? new Int32Array(count);
  const constant = settings.minimum === settings.maximum;
  const pattern2Values =
    share && (constant || same)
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
  const second = same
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
