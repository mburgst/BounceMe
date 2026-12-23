import { mixPeriods, repeatPeriod } from './pattern-sampler';
import type { GenerationResult, GeneratorSettings } from './types';
import { activeChannels, createMixer, type MixerSettings } from './mixer';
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
  const active = activeChannels(mixer);
  const useFirst = active.a || a === b;
  const first = tableSource(settings, 'pattern1', a, periods.a, inputs, !!available.pattern1Values, useFirst);
  const second =
    a === b
      ? first
      : tableSource(settings, 'pattern2', b, periods.b, inputs, !!available.pattern2Values, active.b);
  if (inputs?.same) inputs.pattern2 = inputs.pattern1;
  const mix = rounding(settings, mixer, first, second);
  const absolute = new Int32Array(settings.pointCount);
  for (let i = 0; i < periods.joint; i++) {
    const left = first.sample(i);
    absolute[i] = mix(left, second === first ? left : second.sample(i));
  }
  if (useFirst && !available.pattern1Values) repeatPeriod(a, periods.a);
  if (active.b && a !== b && !available.pattern2Values) repeatPeriod(b, periods.b);
  return repeatPeriod(absolute, periods.joint);
}
