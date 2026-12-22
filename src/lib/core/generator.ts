import { validateSettings } from './settings';
import { isZeroMix, mixerSettings, selectedInput } from './mixer';
import type { GenerationResult, GeneratorSettings } from './types';
import { roundToEven } from './quantization';
import { samplePattern } from './pattern-sampler';
import type { MixerInputs } from './mixer-sources';
import { renderMix } from './render-mix';

type Previews = Pick<GenerationResult, 'pattern1Values' | 'pattern2Values'>;
type Available = Partial<Previews> & { same?: boolean };

/** Public callers always receive independent arrays. Only the engine shares immutable buffers. */
export function generate(settings: GeneratorSettings): GenerationResult {
  validateSettings(settings);
  return generateTable(settings, false);
}

function availablePreviews(share: boolean, inputs?: MixerInputs, previews?: Available) {
  const same = share && (inputs?.same ?? previews?.same);
  const a = inputs?.pattern1?.preview ?? previews?.pattern1Values;
  const b = inputs?.pattern2?.preview ?? previews?.pattern2Values;
  return { same, pattern1Values: a ?? (same ? b : undefined), pattern2Values: b };
}

/** Selected or silent output only needs the rounded previews. */
export function channels(settings: GeneratorSettings, available: Available): Previews {
  const pattern1Values =
    available.pattern1Values ??
    (available.same ? available.pattern2Values : undefined) ??
    samplePattern(settings.pattern1, settings);
  const pattern2Values = available.same
    ? pattern1Values
    : (available.pattern2Values ?? samplePattern(settings.pattern2, settings));
  return { pattern1Values, pattern2Values };
}

function assemble(
  previews: Previews,
  absoluteValues: Int32Array,
  delta: boolean,
  share: boolean,
  constant = false,
): GenerationResult {
  const values = share && !delta ? absoluteValues : outputValues(absoluteValues, delta, constant);
  return { ...previews, absoluteValues, startValue: absoluteValues[0]!, values };
}

function constantTable(settings: GeneratorSettings, share: boolean): GenerationResult {
  const absolute = new Int32Array(settings.pointCount).fill(settings.minimum);
  const previews = {
    pattern1Values: share ? absolute : absolute.slice(),
    pattern2Values: share ? absolute : absolute.slice(),
  };
  return assemble(previews, absolute, settings.delta, share, true);
}

export function generateTable(
  settings: GeneratorSettings,
  share: boolean,
  inputs?: MixerInputs,
  previews?: Available,
): GenerationResult {
  const { minimum, maximum, pointCount, delta } = settings;
  if (minimum === maximum) return constantTable(settings, share);
  const available = availablePreviews(share, inputs, previews);
  const selected = selectedInput(settings);
  if (selected !== undefined) {
    const pair = channels(settings, available);
    const active = selected === 0 ? pair.pattern1Values : pair.pattern2Values;
    return assemble(pair, share ? active : active.slice(), delta, share);
  }
  const mixer = mixerSettings(settings);
  if (isZeroMix(mixer)) {
    const absolute = new Int32Array(pointCount).fill(roundToEven((minimum + maximum) / 2));
    return assemble(channels(settings, available), absolute, delta, share, true);
  }
  const pattern1Values = available.pattern1Values ?? new Int32Array(pointCount);
  const pattern2Values = available.same
    ? pattern1Values
    : (available.pattern2Values ?? new Int32Array(pointCount));
  const pair = { pattern1Values, pattern2Values };
  const absolute = renderMix(settings, mixer, inputs, pair, available);
  return assemble(pair, absolute, delta, share);
}

/** Keep the first absolute sample as the anchor of a signed delta stream. */
export function outputValues(absolute: Int32Array, delta: boolean, constant = false): Int32Array {
  if (!delta) return absolute.slice();
  const values = new Int32Array(absolute.length);
  values[0] = absolute[0]!;
  if (constant) return values;
  for (let i = 1; i < absolute.length; i++) {
    values[i] = absolute[i]! - absolute[i - 1]!;
  }
  return values;
}
