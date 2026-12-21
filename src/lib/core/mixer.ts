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

/** Work in signed amplitudes around the output midpoint. Apply gain before combining.
 * Keep percentages in the numerator until the final division. Equal bounds bypass the mixer. */
export function createMixer(settings: MixerSettings, minimum: number, maximum: number) {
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
        return center + Math.min(x, y) / 100;
      case 'maximum':
        return center + Math.max(x, y) / 100;
    }
  };
}
