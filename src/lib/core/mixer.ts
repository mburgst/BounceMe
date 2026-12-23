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
function activeChannels({ mixMode, gainA, gainB, crossfade }: MixerSettings, same: boolean) {
  if (same && mixMode === 'subtract' && gainA === gainB) return { a: false, b: false };
  const a = gainA !== 0 && (mixMode !== 'crossfade' || crossfade !== 100);
  const b = gainB !== 0 && (mixMode !== 'crossfade' || crossfade !== 0);
  if (mixMode === 'multiply' && !(a && b)) return { a: false, b: false };
  return { a, b };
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
function selectedInput(s: GeneratorSettings, mixer: MixerSettings, same: boolean) {
  if (!s.mix) return s.activePattern;
  if (same && reproducesInput(mixer)) return 0;
  if (s.mixMode === 'crossfade') {
    if (s.crossfade === 0 && (s.gainA ?? 100) === 100) return 0;
    if (s.crossfade === 100 && (s.gainB ?? 100) === 100) return 1;
  }
}

/** Plan the output once from validated controls and proven input equality.
 * The same decision controls cache keys, source retention and rendering. */
export function planMix(settings: GeneratorSettings, same = false) {
  const mixer = mixerSettings(settings);
  const selected = selectedInput(settings, mixer, same);
  if (selected !== undefined) {
    return {
      kind: 'channel',
      selected,
      mixer: mixerSettings(),
      active: { a: selected === 0, b: selected === 1 },
    } as const;
  }
  const active = activeChannels(mixer, same);
  if (!active.a && !active.b) {
    return {
      kind: 'midpoint',
      selected,
      mixer: mixerSettings({ gainA: 0, gainB: 0 }),
      active: { a: false, b: false },
    } as const;
  }

  // Normalize only the calculation. The UI keeps its original controls.
  if (usesAverage(mixer)) mixer.mixMode = 'average';
  // With B at zero, x + 0 and x - 0 produce the same samples. Muting A
  // instead still leaves the sign of B dependent on the selected operation.
  if (!active.b && mixer.mixMode === 'subtract') mixer.mixMode = 'add';
  if (mixer.mixMode !== 'crossfade') mixer.crossfade = 50;
  if (!active.a) mixer.gainA = 0;
  if (!active.b) mixer.gainB = 0;
  // Rounding is monotone. At unity gain the rounded previews suffice.
  const extremum =
    mixer.gainA === 100 && mixer.gainB === 100 && (mixer.mixMode === 'minimum' || mixer.mixMode === 'maximum');
  return { kind: extremum ? 'extremum' : 'mix', selected, mixer, active } as const;
}

export type MixPlan = ReturnType<typeof planMix>;

/** Work in signed amplitudes around the output midpoint. Apply gain before combining.
 * Keep percentages in the numerator until the final division. Equal bounds bypass the mixer. */
export function createMixer(
  settings: MixerSettings,
  minimum: number,
  maximum: number,
  roundLevel: (value: number, channel: 0 | 1) => number,
) {
  const { mixMode: mode, crossfade, gainA, gainB } = settings;
  const center = (minimum + maximum) / 2;
  const radius = (maximum - minimum) / 2;
  const clamp = (value: number) => Math.min(maximum, Math.max(minimum, value));
  // Preserve the original operation order for all existing mixed tables.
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
