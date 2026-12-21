import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultSettings, generate, patterns, type GeneratorSettings } from '../src/lib/core';

test('equal bounds produce independent constant previews and correctly anchored delta output', () => {
  for (const bound of [-999999, -12, 0, 999999]) {
    for (const count of [1, 17]) {
      for (const delta of [false, true]) {
        const settings = defaultSettings();
        Object.assign(settings, { pointCount: count, minimum: bound, maximum: bound, delta, mix: true });
        Object.assign(settings.pattern1, {
          randomize: true,
          randomPercent: 100,
          seed: -37,
          startPercent: 0,
          endPercent: 100,
        });
        Object.assign(settings.pattern2, {
          invert: true,
          randomize: true,
          randomPercent: 75,
          seed: 91,
          startPercent: 100,
          endPercent: 0,
        });
        const result = generate(settings);
        const constant = Array(count).fill(bound);
        for (const values of [result.absoluteValues, result.pattern1Values, result.pattern2Values]) {
          assert.deepEqual([...values], constant);
        }
        assert.deepEqual([...result.values], delta ? [bound, ...Array(count - 1).fill(0)] : constant);
        assert.equal(result.startValue, bound);
        assert.equal(
          new Set([
            result.values.buffer,
            result.absoluteValues.buffer,
            result.pattern1Values.buffer,
            result.pattern2Values.buffer,
          ]).size,
          4,
        );
      }
    }
  }
});

test('equal bounds cannot bypass validation of either pattern or output settings', () => {
  const changes: Array<(settings: GeneratorSettings) => void> = [
    settings => {
      settings.pattern1.seed = 2147483648;
    },
    settings => {
      settings.pattern2.patternId = 'unknown-pattern';
    },
    settings => {
      settings.pattern2.startPercent = 101;
    },
    settings => {
      settings.activePattern = 2;
    },
    settings => {
      settings.pointCount = 0;
    },
  ];
  for (const change of changes) {
    const settings = defaultSettings();
    settings.minimum = settings.maximum = 12;
    change(settings);
    assert.throws(() => generate(settings));
  }
});

test('constant raw phase preserves varying envelopes and independent seeded noise', () => {
  const envelope = defaultSettings();
  Object.assign(envelope, { pointCount: 5, minimum: -100, maximum: 100 });
  Object.assign(envelope.pattern1, {
    patternId: 'SinusComplete',
    phaseShift: 45,
    phases: 0,
    startPercent: 0,
    endPercent: 100,
  });
  assert.deepEqual([...generate(envelope).values], [0, 25, 50, 75, 100]);
  envelope.pattern1.phases = 10;
  assert.deepEqual([...generate(envelope).values], [0, 25, 50, 75, 100]);
  envelope.pattern1.invert = true;
  assert.deepEqual([...generate(envelope).values], [0, -25, -50, -75, -100]);

  for (const pattern of patterns) {
    const settings = defaultSettings();
    Object.assign(settings, { pointCount: 17, minimum: -1000, maximum: 1000, mix: true, delta: true });
    Object.assign(settings.pattern1, {
      patternId: pattern.id,
      phases: 0,
      phaseShift: -45.125,
      startPercent: 0,
      endPercent: 100,
      randomize: true,
      randomPercent: 100,
      seed: -37,
    });
    Object.assign(settings.pattern2, {
      phases: 0,
      phaseShift: 405.25,
      startPercent: 100,
      endPercent: 12.5,
      randomize: true,
      randomPercent: 75,
      seed: 91,
    });
    const zeroCycles = generate(settings);
    settings.pattern1.phases = 34;
    settings.pattern2.phases = 51;
    assert.deepEqual(generate(settings), zeroCycles, pattern.id);
    assert.ok(
      new Set(zeroCycles.absoluteValues).size > 1,
      'A constant raw phase must not freeze the complete output.',
    );
  }
});
