import { mixPeriods, repeatPeriod } from './pattern-sampler';
import type { GenerationResult, GeneratorSettings } from './types';
import { createMixer, type MixerSettings } from './mixer';
import { tableSource, type MixerInputs } from './mixer-sources';
import { ExactMix } from './exact-scaling';
import { quantize, roundingBand } from './quantization';

type Source = ReturnType<typeof tableSource>;
type Previews = Pick<GenerationResult, 'pattern1Values' | 'pattern2Values'>;

/** Arithmetic combines unrounded channels. For min/max, monotone rounding
 * allows each gain to be verified independently of the other phase. */
function rounding(settings: GeneratorSettings, mixer: MixerSettings, first: Source, second: Source) {
  const { minimum, maximum } = settings;
  const band = roundingBand(settings);
  const extremum = mixer.mixMode === 'minimum' || mixer.mixMode === 'maximum';
  const level = (source: Source, gain: number) =>
    gain === 100
      ? source.exact
      : new ExactMix(source.exact, undefined, { ...mixer, mixMode: 'add', gainA: gain, gainB: 0 }, settings);
  const levels = extremum ? [level(first, mixer.gainA), level(second, mixer.gainB)] : [];
  const mix = createMixer(mixer, minimum, maximum, (value, channel) =>
    quantize(value, minimum, maximum, levels[channel], band),
  );
  if (extremum) return mix;
  const exact = new ExactMix(first.exact, second.exact, mixer, settings);
  return (a: number, b: number) => quantize(mix(a, b), minimum, maximum, exact, band);
}

// A silent input can have a longer period than the output. Complete its
// preview and raw samples once, never during a warm gain-only edit.
function completeSource(source: Source, joint: number, period: number) {
  if (!source.cached) for (let i = joint; i < period; i++) source.sample(i);
}

/** Set up caches and rounding once per table. The inner loop does not allocate rows. */
export function renderMix(
  settings: GeneratorSettings,
  mixer: MixerSettings,
  inputs: MixerInputs | undefined,
  pair: Previews,
  available: Partial<Previews>,
) {
  const { pattern1Values: a, pattern2Values: b } = pair;
  if (inputs?.same) inputs.pattern1 ??= inputs.pattern2;
  const periods = mixPeriods(settings);
  const first = tableSource(settings, 'pattern1', a, periods.a, inputs, !!available.pattern1Values);
  const second =
    a === b ? first : tableSource(settings, 'pattern2', b, periods.b, inputs, !!available.pattern2Values);
  if (inputs?.same) inputs.pattern2 = inputs.pattern1;
  const mix = rounding(settings, mixer, first, second);
  const absolute = new Int32Array(settings.pointCount);
  for (let i = 0; i < periods.joint; i++) {
    const left = first.sample(i);
    absolute[i] = mix(left, second === first ? left : second.sample(i));
  }
  completeSource(first, periods.joint, periods.a);
  if (second !== first) completeSource(second, periods.joint, periods.b);
  if (!available.pattern1Values) repeatPeriod(a, periods.a);
  if (a !== b && !available.pattern2Values) repeatPeriod(b, periods.b);
  return repeatPeriod(absolute, periods.joint);
}
