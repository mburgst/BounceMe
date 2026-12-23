import { defaultSettings, type GeneratorSettings, type PatternSettings } from './core/types';
import { phaseRemainder } from './core/phase';
import { mixerSettings, planMix } from './core/mixer';

function resolveGeneration(input: GeneratorSettings) {
  const { minimum, maximum, pointCount, delta } = input;
  // Equal bounds determine both previews and the output.
  const settings = minimum === maximum ? defaultSettings() : input;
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
  const pattern1 = pattern(settings.pattern1);
  const pattern2 = pattern(settings.pattern2);
  const bounds = [pointCount, minimum, maximum];
  const keyA = JSON.stringify([bounds, pattern1]);
  const keyB = JSON.stringify([bounds, pattern2]);
  const plan = planMix(settings, keyA === keyB);
  const normalized: GeneratorSettings = {
    pointCount,
    minimum,
    maximum,
    pattern1,
    pattern2,
    mix: plan.selected === undefined,
    ...plan.mixer,
    activePattern: plan.selected ?? 0,
    delta,
  };
  return { settings: normalized, plan, keyA, keyB };
}

export function canonicalGenerationSettings(input: GeneratorSettings) {
  return resolveGeneration(input).settings;
}

/** Validate original settings before using this identity to reuse a result. */
export function generationSettingsKey(settings: GeneratorSettings): string {
  return generationIdentity(settings).generationKey;
}

export function generationIdentity(input: GeneratorSettings) {
  const { settings, plan, keyA, keyB } = resolveGeneration(input);
  Object.freeze(plan.active);
  Object.freeze(plan.mixer);
  Object.freeze(plan);
  Object.freeze(settings.pattern1);
  Object.freeze(settings.pattern2);
  Object.freeze(settings);
  const { selected } = plan;
  const output = selected === undefined ? 'mix' : selected === 0 ? 'a' : 'b';
  // Both previews and the absolute result are the same signal. Only delta
  // can still change its values. Keep the actual controls in settings.
  const generationKey =
    keyA === keyB && output !== 'mix' ? JSON.stringify([keyA, settings.delta]) : JSON.stringify(settings);
  return {
    settings,
    generationKey,
    plan,
    keyA,
    keyB,
    output,
    absoluteKey: output === 'mix' ? mixKey(settings, plan, keyA, keyB) : output === 'a' ? keyA : keyB,
    delta: settings.delta,
  } as const;
}

export function describeRequest(input: GeneratorSettings) {
  const identity = generationIdentity(input);
  // Preserve the live mixer when its output is equivalent to a selected
  // channel. In particular, keep the warm sources at a full-level stop.
  const settings =
    input.mix && !identity.settings.mix && input.minimum !== input.maximum
      ? Object.freeze({
          ...identity.settings,
          mix: true,
          ...mixerSettings(input),
        })
      : identity.settings;

  return { ...identity, settings };
}
// A silent input can still change its own preview. The absolute output depends
// on the effective (canonical) gains, plus the bounds even when both are zero.
function mixKey(
  settings: GeneratorSettings,
  { mixer, active }: ReturnType<typeof planMix>,
  keyA: string,
  keyB: string,
) {
  return JSON.stringify([
    settings.pointCount,
    settings.minimum,
    settings.maximum,
    mixer,
    active.a ? keyA : null,
    active.b ? keyB : null,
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
