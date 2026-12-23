import { defaultSettings, type GeneratorSettings, type PatternSettings } from './core/types';
import { phaseRemainder } from './core/phase';
import { isZeroMix, mixerSettings, selectedInput } from './core/mixer';

function canonicalMixer(input?: GeneratorSettings, same = false) {
  const mixer = mixerSettings(input);
  // Only the calculation snapshot is normalized. The UI keeps both original levels.
  if (isZeroMix(mixer, same)) {
    mixer.mixMode = 'average';
    mixer.gainA = mixer.gainB = 0;
    mixer.crossfade = 50;
  } else if (mixer.mixMode === 'crossfade') {
    if (mixer.crossfade === 50) mixer.mixMode = 'average';
    if (mixer.crossfade === 0) mixer.gainB = 0;
    if (mixer.crossfade === 100) mixer.gainA = 0;
  } else mixer.crossfade = 50;

  return mixer;
}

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
  const pattern1 = pattern(settings.pattern1);
  const pattern2 = pattern(settings.pattern2);
  const same = settings.mixMode === 'subtract' && JSON.stringify(pattern1) === JSON.stringify(pattern2);
  const mixer = canonicalMixer(selected === undefined ? settings : undefined, same);
  return {
    pointCount,
    minimum,
    maximum,
    pattern1,
    pattern2,
    mix: selected === undefined,
    ...mixer,
    activePattern: selected ?? 0,
    delta,
  };
}

/** Validate original settings before using this identity to reuse a result. */
export function generationSettingsKey(settings: GeneratorSettings): string {
  return generationIdentity(settings).generationKey;
}

/** A preview depends only on its own canonical settings and the shared output bounds. */
function patternKeys(settings: GeneratorSettings) {
  const { pointCount, minimum, maximum, pattern1, pattern2 } = settings;
  const bounds = [pointCount, minimum, maximum];
  return { keyA: JSON.stringify([bounds, pattern1]), keyB: JSON.stringify([bounds, pattern2]) };
}

export function generationIdentity(input: GeneratorSettings) {
  const settings = canonicalGenerationSettings(input);
  Object.freeze(settings.pattern1);
  Object.freeze(settings.pattern2);
  Object.freeze(settings);
  const { keyA, keyB } = patternKeys(settings);
  const selected = selectedInput(settings, keyA === keyB);
  const output = selected === undefined ? 'mix' : selected === 0 ? 'a' : 'b';
  // Both previews and the absolute result are the same signal. Only delta
  // can still change its values. Keep the actual controls in settings.
  const generationKey =
    keyA === keyB && output !== 'mix' ? JSON.stringify([keyA, settings.delta]) : JSON.stringify(settings);
  return {
    settings,
    generationKey,
    keyA,
    keyB,
    output,
    absoluteKey: output === 'mix' ? mixKey(settings, keyA, keyB) : output === 'a' ? keyA : keyB,
    delta: settings.delta,
  } as const;
}

export function describeRequest(input: GeneratorSettings) {
  const identity = generationIdentity(input);
  // A full-level stop has the same output key as an unmixed channel. Preserve
  // the active crossfader so the worker can retain its two unrounded sources.
  const settings =
    input.mix && !identity.settings.mix && input.minimum !== input.maximum
      ? Object.freeze({
          ...identity.settings,
          mix: true,
          mixMode: 'crossfade' as const,
          crossfade: input.crossfade,
        })
      : identity.settings;

  return { ...identity, settings };
}
// A silent input can still change its own preview. The absolute output depends
// on the effective (canonical) gains, plus the bounds even when both are zero.
function mixKey(settings: GeneratorSettings, keyA: string, keyB: string) {
  const mixer = mixerSettings(settings);
  return JSON.stringify([
    settings.pointCount,
    settings.minimum,
    settings.maximum,
    mixer,
    mixer.gainA ? keyA : null,
    mixer.gainB ? keyB : null,
  ]);
}

export type GenerationIdentity = ReturnType<typeof generationIdentity>;
export type GenerationChanges = ReturnType<typeof generationChanges>;
type PreviewKeys = Pick<GenerationIdentity, 'keyA' | 'keyB'>;
export function previewChanges(before: PreviewKeys, after: PreviewKeys) {
  return { pattern1Values: before.keyA !== after.keyA, pattern2Values: before.keyB !== after.keyB };
}

/** Independent checks on each side of the worker boundary. */
export function generationChanges(before: GenerationIdentity, after: GenerationIdentity) {
  const absoluteValues = before.absoluteKey !== after.absoluteKey;
  return {
    ...previewChanges(before, after),
    absoluteValues,
    values: absoluteValues || before.delta !== after.delta,
  };
}
