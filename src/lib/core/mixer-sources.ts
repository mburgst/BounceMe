import type { GeneratorSettings } from './types';
import { createPatternSampler } from './pattern-sampler';
import { quantize, roundingBand } from './quantization';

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
export function tableSource(
  settings: GeneratorSettings,
  key: 'pattern1' | 'pattern2',
  preview: Int32Array,
  period: number,
  inputs?: MixerInputs,
  reusePreview = false,
) {
  const { sample, exact } = createPatternSampler(settings[key], settings);
  // The slot belongs to this input's period. The exact mixer still needs
  // the table index, particularly if the other channel has a ramp.
  function replay(source: MixerSource, index: number) {
    const slot = index < period ? index : index % period;
    if (exact) {
      const sign = ((source.signs![slot >> 2]! >> ((slot & 3) * 2)) & 3) - 1;
      exact.index = index;
      exact.sign = sign === 2 ? undefined : (sign as -1 | 0 | 1);
    }
    return source.raw[slot]!;
  }
  const cached = inputs?.[key];
  if (cached) return { exact, cached: true, sample: (index: number) => replay(cached, index) };
  const band = roundingBand(settings);
  const saved =
    inputs &&
    (inputs[key] = {
      raw: new Float64Array(period),
      signs: exact ? new Uint8Array(Math.ceil(period / 4)) : undefined,
      preview,
    });
  return {
    exact,
    cached: false,
    sample(index: number) {
      if (saved && index >= period) return replay(saved, index);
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
