import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultSettings, generate, patterns } from '../src/lib/core';
import { EngineSession } from '../src/lib/engine-task';
import { defaultExportSettings } from '../src/lib/export';

test('full-level extrema compare exact absolute previews before differencing every pattern', () => {
  for (const [i, pattern] of patterns.entries()) {
    const s = defaultSettings();
    Object.assign(s, { pointCount: 48, minimum: -94517, maximum: 71320 });
    Object.assign(s.pattern1, {
      patternId: pattern.id,
      phases: 3,
      invert: !!(i % 2),
      phaseShift: i % 3 ? 45 : Number.MIN_VALUE,
    });
    Object.assign(s.pattern2, {
      patternId: patterns.at(-i - 1)!.id,
      startPercent: 0,
      endPercent: 73.5,
      randomize: true,
      randomPercent: 37,
      seed: -19,
    });
    const { pattern1Values: a, pattern2Values: b } = generate(s);
    s.mix = true;
    for (const mode of ['minimum', 'maximum'] as const) {
      s.mixMode = mode;
      const combine = mode === 'minimum' ? Math.min : Math.max;
      const expected = a.map((v, j) => combine(v, b[j]!));
      for (const delta of [true, false]) {
        s.delta = delta;
        const result = generate(s);
        assert.deepEqual(result.pattern1Values, a);
        assert.deepEqual(result.pattern2Values, b);
        assert.deepEqual(result.absoluteValues, expected);
        assert.equal(result.startValue, expected[0]);
        assert.deepEqual(result.values, delta ? expected.map((v, j) => (j ? v - expected[j - 1]! : v)) : expected);
        assert.equal(
          new Set([
            result.pattern1Values.buffer,
            result.pattern2Values.buffer,
            result.absoluteValues.buffer,
            result.values.buffer,
          ]).size,
          4,
        );
      }
    }
  }
});

test('moving between full and fractional levels keeps raw inputs lazy and the previous previews intact', () => {
  const s = defaultSettings();
  Object.assign(s, { pointCount: 97, mix: true });
  Object.assign(s.pattern2, { randomize: true, randomPercent: 70.3, seed: -4 });
  const session = new EngineSession();
  const format = defaultExportSettings();
  for (const mode of ['maximum', 'minimum'] as const) {
    s.mixMode = mode;
    const original = generate(s);
    const first = session.run(s, format, true).generation;
    for (const [a, b] of [
      [100, 99.9],
      [33.5, 100],
      [100, 100],
    ] as const) {
      s.gainA = a;
      s.gainB = b;
      assert.deepEqual(session.run(s, format, true).generation, generate(s));
    }
    assert.deepEqual(first, original);
    s.pattern1 = { ...s.pattern2 };
  }
});
