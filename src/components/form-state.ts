import { defaultSettings, type GeneratorSettings, type PatternSettings } from '../lib/core/types';
import { patterns } from '../lib/core/patterns';
import { limits } from '../lib/core/settings';
import { isWholeDecimalInput, parseDecimalInput } from './number-input';
import { mixerSettings, type MixerSettings } from '../lib/core/mixer';

/** Keep what the user typed, including incomplete and invalid numeric input. */
export interface PatternDraft {
  patternId: string;
  phases: string;
  phaseShift: string;
  startPercent: string;
  endPercent: string;
  invert: boolean;
  randomize: boolean;
  randomPercent: string;
  seed: string;
}

export interface FormDraft extends MixerSettings {
  pointCount: string;
  minimum: string;
  maximum: string;
  pattern1: PatternDraft;
  pattern2: PatternDraft;
  mix: boolean;
  activePattern: number;
  delta: boolean;
}

export interface FormValidation {
  settings: GeneratorSettings | null;
  errors: Record<string, string>;
  firstError: string | null;
}

const numberFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 12 });

function patternDraft(settings: PatternSettings): PatternDraft {
  return {
    ...settings,
    phases: String(settings.phases),
    phaseShift: String(settings.phaseShift),
    startPercent: String(settings.startPercent),
    endPercent: String(settings.endPercent),
    randomPercent: String(settings.randomPercent),
    seed: String(settings.seed),
  };
}

export function createForm(settings: GeneratorSettings = defaultSettings()): FormDraft {
  return {
    ...settings,
    ...mixerSettings(settings),
    pointCount: String(settings.pointCount),
    minimum: String(settings.minimum),
    maximum: String(settings.maximum),
    pattern1: patternDraft(settings.pattern1),
    pattern2: patternDraft(settings.pattern2),
  };
}

/** Use a decimal point without grouping; missing/junk values never fall back to old data. */
export function parseForm(form: FormDraft): FormValidation {
  const errors: Record<string, string> = {};
  function number(
    raw: string,
    key: string,
    label: string,
    integer: boolean,
    minimum = -Infinity,
    maximum = Infinity,
  ): number {
    const value = parseDecimalInput(raw);
    if (value === undefined) {
      errors[key] =
        `${label}: Enter a valid number. Use a decimal point for fractions and no thousands separators.`;
      return 0;
    }
    if (!Number.isFinite(value)) {
      errors[key] = `${label}: The number must be finite.`;
    } else if (integer && (!isWholeDecimalInput(raw) || !Number.isInteger(value))) {
      errors[key] = `${label}: Enter a whole number.`;
    } else if (value < minimum || value > maximum) {
      errors[key] =
        `${label}: Enter a value from ${numberFormat.format(minimum)} to ${numberFormat.format(maximum)}.`;
    }
    return value;
  }

  function pattern(draft: PatternDraft, key: string, label: string): PatternSettings {
    if (!patterns.some(item => item.id === draft.patternId)) {
      errors[`${key}.patternId`] = `${label}: Select an available pattern.`;
    }
    return {
      patternId: draft.patternId,
      phases: number(
        draft.phases,
        `${key}.phases`,
        `${label} · Cycles`,
        true,
        limits.minimumPhaseCount,
        limits.maximumPhaseCount,
      ),
      phaseShift: number(draft.phaseShift, `${key}.phaseShift`, `${label} · Phase shift`, false),
      startPercent: number(
        draft.startPercent,
        `${key}.startPercent`,
        `${label} · Start amplitude`,
        false,
        0,
        limits.maximumPercent,
      ),
      endPercent: number(
        draft.endPercent,
        `${key}.endPercent`,
        `${label} · End amplitude`,
        false,
        0,
        limits.maximumPercent,
      ),
      invert: draft.invert,
      randomize: draft.randomize,
      randomPercent: number(
        draft.randomPercent,
        `${key}.randomPercent`,
        `${label} · Noise amount`,
        false,
        0,
        limits.maximumPercent,
      ),
      seed: number(draft.seed, `${key}.seed`, `${label} · Seed`, true, limits.minimumSeed, limits.maximumSeed),
    };
  }

  const pointCount = number(
    form.pointCount,
    'pointCount',
    'Number of values',
    true,
    limits.minimumPointCount,
    limits.maximumPointCount,
  );
  const minimum = number(
    form.minimum,
    'minimum',
    'Minimum',
    true,
    limits.minimumOutputValue,
    limits.maximumOutputValue,
  );
  const maximum = number(
    form.maximum,
    'maximum',
    'Maximum',
    true,
    limits.minimumOutputValue,
    limits.maximumOutputValue,
  );
  if (!errors.minimum && !errors.maximum && minimum > maximum) {
    errors.maximum = 'Maximum: Must be greater than or equal to the minimum.';
  }
  const settings: GeneratorSettings = {
    pointCount,
    minimum,
    maximum,
    pattern1: pattern(form.pattern1, 'pattern1', 'Pattern A'),
    pattern2: pattern(form.pattern2, 'pattern2', 'Pattern B'),
    mix: form.mix,
    ...mixerSettings(form),
    activePattern: form.activePattern,
    delta: form.delta,
  };
  const firstError = Object.values(errors)[0] ?? null;
  return { settings: firstError ? null : settings, errors, firstError };
}
