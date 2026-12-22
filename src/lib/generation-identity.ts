import { defaultSettings, type GeneratorSettings, type PatternSettings } from './core/types';
import { phaseRemainder } from './core/phase';
import { isZeroMix, mixerSettings, selectedInput } from './core/mixer';

/** Canonicalize only settings that cannot affect either generated pattern. */
export function canonicalGenerationSettings(settings: GeneratorSettings): GeneratorSettings {
  const { minimum, maximum, pointCount, delta } = settings;
  // Equal bounds determine both previews and the output, including the delta anchor.
  if (minimum === maximum) return { ...defaultSettings(), minimum, maximum, pointCount, delta };
  const pattern = (value: PatternSettings): PatternSettings => {
    const endPercent = pointCount === 1 ? value.startPercent : value.endPercent;
    const muted = value.startPercent === 0 && endPercent === 0;
    const noise = value.randomize && value.randomPercent > 0;
    // A muted, asymmetric pattern still depends on the noise span and inversion.
    // Retain the signed remainder used by the exact sampler, without decimal rounding.
    return {
      // Emit the same validated fields in a fixed order even for imported drafts.
      patternId: value.patternId,
      startPercent: value.startPercent,
      endPercent,
      invert: value.invert,
      phases: muted ? 0 : value.phases % pointCount,
      phaseShift: muted ? 0 : phaseRemainder(value.phaseShift),
      randomize: noise,
      randomPercent: noise ? value.randomPercent : 0,
      seed: noise && !muted ? value.seed : 1,
    };
  };
  const selected = selectedInput(settings);
  const mixer = mixerSettings(selected === undefined ? settings : undefined);
  // Only the calculation snapshot is normalized. The UI keeps both original levels.
  if (isZeroMix(mixer)) {
    mixer.mixMode = 'average';
    mixer.gainA = mixer.gainB = 0;
    mixer.crossfade = 50;
  } else if (mixer.mixMode === 'crossfade') {
    if (mixer.crossfade === 50) mixer.mixMode = 'average';
    if (mixer.crossfade === 0) mixer.gainB = 0;
    if (mixer.crossfade === 100) mixer.gainA = 0;
  } else mixer.crossfade = 50;
  return {
    pointCount,
    minimum,
    maximum,
    pattern1: pattern(settings.pattern1),
    pattern2: pattern(settings.pattern2),
    mix: selected === undefined,
    ...mixer,
    activePattern: selected ?? 0,
    delta,
  };
}

/** Validate original settings before using this identity to reuse a result. */
export function generationSettingsKey(settings: GeneratorSettings): string {
  return JSON.stringify(canonicalGenerationSettings(settings));
}

/** A preview depends only on its own canonical settings and the shared output bounds. */
function patternKeys(settings: GeneratorSettings) {
  const { pointCount, minimum, maximum, pattern1, pattern2 } = settings;
  const bounds = [pointCount, minimum, maximum];
  return { keyA: JSON.stringify([bounds, pattern1]), keyB: JSON.stringify([bounds, pattern2]) };
}

export function describeGeneration(input: GeneratorSettings) {
  const settings = canonicalGenerationSettings(input);
  Object.freeze(settings.pattern1);
  Object.freeze(settings.pattern2);
  Object.freeze(settings);
  return { settings, generationKey: JSON.stringify(settings), ...patternKeys(settings) };
}

export function generationIdentity(settings: GeneratorSettings) {
  const { settings: canonical, generationKey, keyA, keyB } = describeGeneration(settings);
  const output = canonical.mix ? 'mix' : canonical.activePattern === 0 ? 'a' : 'b';
  const mixerKey = canonical.mix ? JSON.stringify(mixerSettings(canonical)) : '';
  return { generationKey, keyA, keyB, output, mixerKey, delta: canonical.delta } as const;
}

/** Independent checks on each side of the worker boundary. */
export function generationChanges(
  before: ReturnType<typeof generationIdentity>,
  after: ReturnType<typeof generationIdentity>,
) {
  const pattern1Values = before.keyA !== after.keyA;
  const pattern2Values = before.keyB !== after.keyB;
  // When two previews coincide a change of selected channel can reuse the same array.
  const absoluteValues =
    before.output === 'mix' || after.output === 'mix'
      ? before.output !== after.output || before.mixerKey !== after.mixerKey || pattern1Values || pattern2Values
      : (before.output === 'a' ? before.keyA : before.keyB) !== (after.output === 'a' ? after.keyA : after.keyB);
  return {
    pattern1Values,
    pattern2Values,
    absoluteValues,
    values: absoluteValues || before.delta !== after.delta,
  };
}
