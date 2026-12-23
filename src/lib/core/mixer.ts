import type { GeneratorSettings } from './types';

export const mixModes = {
  average: 'Average',
  crossfade: 'Crossfade',
  add: 'Add',
  subtract: 'Subtract',
  multiply: 'Multiply',
  minimum: 'Minimum',
  maximum: 'Maximum',
} as const;

export interface MixerSettings {
  mixMode: keyof typeof mixModes;
  crossfade: number;
  gainA: number;
  gainB: number;
}

// Older presets contain only the mix flag.
export function mixerSettings({
  mixMode = 'average',
  crossfade = 50,
  gainA = 100,
  gainB = 100,
}: Partial<MixerSettings> = {}): MixerSettings {
  return { mixMode, crossfade, gainA, gainB };
}

function usesAverage({ mixMode, crossfade }: MixerSettings) {
  return mixMode === 'average' || (mixMode === 'crossfade' && crossfade === 50);
}

/** A zero envelope can have an asymmetric natural range. Test the controls. */
export function activeChannels({ mixMode, gainA, gainB, crossfade }: MixerSettings) {
  const a = gainA !== 0 && (mixMode !== 'crossfade' || crossfade !== 100);
  const b = gainB !== 0 && (mixMode !== 'crossfade' || crossfade !== 0);
  if (mixMode === 'multiply' && !(a && b)) return { a: false, b: false };
  return { a, b };
}

export function isZeroMix(mixer: MixerSettings, same = false) {
  const { a, b } = activeChannels(mixer);
  return (!a && !b) || (same && mixer.mixMode === 'subtract' && mixer.gainA === mixer.gainB);
}

/** Only proven identical inputs can skip arithmetic at unity gain.
 * Matching rounded samples alone cannot prove equality of raw amplitudes. */
function reproducesInput(settings: MixerSettings) {
  const { gainA, gainB, mixMode } = settings;
  return (
    gainA === 100 && gainB === 100 && (usesAverage(settings) || mixMode === 'minimum' || mixMode === 'maximum')
  );
}

/** When possible, the absolute result is one of the rounded previews. */
export function selectedInput(s: GeneratorSettings, same = false) {
  if (!s.mix) return s.activePattern;
  if (same && reproducesInput(mixerSettings(s))) return 0;
  if (s.mixMode === 'crossfade') {
    if (s.crossfade === 0 && (s.gainA ?? 100) === 100) return 0;
    if (s.crossfade === 100 && (s.gainB ?? 100) === 100) return 1;
  }
}

/** Work in signed amplitudes around the output midpoint. Apply gain before combining.
 * Keep percentages in the numerator until the final division. Equal bounds bypass the mixer. */
export function createMixer(
  settings: MixerSettings,
  minimum: number,
  maximum: number,
  roundLevel: (value: number, channel: 0 | 1) => number,
) {
  const { mixMode, crossfade, gainA, gainB } = settings;
  const center = (minimum + maximum) / 2;
  const radius = (maximum - minimum) / 2;
  const clamp = (value: number) => Math.min(maximum, Math.max(minimum, value));
  // Preserve the original operation order for all existing mixed tables.
  const mode = usesAverage(settings) ? 'average' : mixMode;
  if (mode === 'average' && gainA === 100 && gainB === 100) return (a: number, b: number) => (a + b) / 2;
  return (a: number, b: number) => {
    const x = (a - center) * gainA;
    const y = (b - center) * gainB;
    switch (mode) {
      case 'average':
        return center + (x + y) / 200;
      case 'crossfade':
        return center + (x * (100 - crossfade) + y * crossfade) / 10_000;
      case 'add':
        return clamp(center + (x + y) / 100);
      case 'subtract':
        return clamp(center + (x - y) / 100);
      case 'multiply':
        return center + (x * y) / (radius * 10_000);
      case 'minimum':
      case 'maximum': {
        // Rounding is monotone. Compare the individually scaled and rounded channels.
        const left = roundLevel(gainA === 100 ? a : center + x / 100, 0);
        const right = roundLevel(gainB === 100 ? b : center + y / 100, 1);
        return mode === 'minimum' ? Math.min(left, right) : Math.max(left, right);
      }
    }
  };
}
