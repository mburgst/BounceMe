import { getPattern } from './patterns';
import { mixerSettings, mixModes } from './mixer';
import type { GeneratorSettings, PatternSettings } from './types';
export const limits = Object.freeze({
  minimumPointCount: 1,
  maximumPointCount: 999_999,
  maximumPercent: 100,
  minimumPhaseCount: 0,
  maximumPhaseCount: 999_999,
  minimumOutputValue: -999_999,
  maximumOutputValue: 999_999,
  minimumSeed: -2_147_483_648,
  maximumSeed: 2_147_483_647,
});

/** Validate untrusted/imported settings as well as normal TypeScript callers. */
export function validateSettings(settings: GeneratorSettings): void {
  if (settings === null || typeof settings !== 'object' || Array.isArray(settings)) {
    throw new TypeError('Settings must be an object.');
  }
  integerInRange(settings.pointCount, limits.minimumPointCount, limits.maximumPointCount, 'pointCount');
  integerInRange(settings.minimum, limits.minimumOutputValue, limits.maximumOutputValue, 'minimum');
  integerInRange(settings.maximum, limits.minimumOutputValue, limits.maximumOutputValue, 'maximum');
  if (settings.minimum > settings.maximum) {
    throw new RangeError('minimum must not be greater than maximum.');
  }
  integerInRange(settings.activePattern, 0, 1, 'activePattern');
  booleanValue(settings.mix, 'mix');
  const mixer = mixerSettings(settings);
  if (typeof mixer.mixMode !== 'string' || !Object.hasOwn(mixModes, mixer.mixMode))
    throw new RangeError('Unknown mixer mode.');
  percentage(mixer.gainA, 'gainA');
  percentage(mixer.gainB, 'gainB');
  percentage(mixer.crossfade, 'crossfade');
  booleanValue(settings.delta, 'delta');
  validatePattern(settings.pattern1, 'pattern1');
  validatePattern(settings.pattern2, 'pattern2');
}

function validatePattern(settings: PatternSettings, name: string): void {
  if (settings === null || typeof settings !== 'object' || Array.isArray(settings)) {
    throw new TypeError(`${name} must be an object.`);
  }
  if (typeof settings.patternId !== 'string' || settings.patternId.trim() === '') {
    throw new TypeError(`${name}.patternId is required.`);
  }
  getPattern(settings.patternId);
  integerInRange(settings.phases, limits.minimumPhaseCount, limits.maximumPhaseCount, `${name}.phases`);
  if (!Number.isFinite(settings.phaseShift)) throw new RangeError(`${name}.phaseShift must be a finite number.`);
  percentage(settings.startPercent, `${name}.startPercent`);
  percentage(settings.endPercent, `${name}.endPercent`);
  percentage(settings.randomPercent, `${name}.randomPercent`);
  booleanValue(settings.invert, `${name}.invert`);
  booleanValue(settings.randomize, `${name}.randomize`);
  integerInRange(settings.seed, limits.minimumSeed, limits.maximumSeed, `${name}.seed`);
}

function integerInRange(value: number, minimum: number, maximum: number, name: string): void {
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new RangeError(`${name} must be an integer between ${minimum} and ${maximum}.`);
  }
}

function percentage(value: number, name: string): void {
  if (!Number.isFinite(value) || value < 0 || value > limits.maximumPercent) {
    throw new RangeError(`${name} must be a finite percentage between 0 and 100.`);
  }
}

function booleanValue(value: boolean, name: string): void {
  if (typeof value !== 'boolean') throw new TypeError(`${name} must be true or false.`);
}
