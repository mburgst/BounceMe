import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultSettings, generate, patterns, type GeneratorSettings } from '../src/lib/core';
import { createPatternSampler, samplePattern } from '../src/lib/core/pattern-sampler';
import { quantize, roundingBand } from '../src/lib/core/quantization';

// Independent of the repeat detection and the optimized bulk copy.
function everySample(s: GeneratorSettings) {
  const sampler = createPatternSampler(s.pattern1, s);
  const band = roundingBand(s);
  return Int32Array.from({ length: s.pointCount }, (_, i) =>
    quantize(sampler.sample(i), s.minimum, s.maximum, sampler.exact, band),
  );
}

test('repeating previews agree with sequential sampling across every pattern, envelope and noise regime', () => {
  const s = defaultSettings();
  Object.assign(s, { minimum: -999999, maximum: 999998 });
  for (const [i, p] of patterns.entries()) {
    for (const [count, phases] of [
      [1, 1],
      [41, 0],
      [36, 36],
      [42, 18],
      [55, 10],
      [64, 16],
      [31, 6],
      [81, 999999],
    ] as const) {
      s.pointCount = count;
      Object.assign(s.pattern1, {
        patternId: p.id,
        phases,
        phaseShift: [-Number.MIN_VALUE, 45, -0.01][i % 3],
        invert: i % 2 === 1,
        seed: -24,
      });
      for (const [startPercent, endPercent, randomize, randomPercent] of [
        [100, 100, false, 35],
        [0.7, 0.7, true, 0],
        [0, 0, true, 99],
        [37, 83, false, 0],
        [93, 93, true, 12.5],
        [Number.MIN_VALUE, 0, true, 100],
      ] as const) {
        Object.assign(s.pattern1, { startPercent, endPercent, randomize, randomPercent });
        assert.deepEqual(samplePattern(s.pattern1, s), everySample(s), JSON.stringify(s.pattern1));
      }
    }
  }
});

test('delta differences cross every repeated boundary including the last partial doubling at maximum length', () => {
  const s = defaultSettings();
  Object.assign(s, { pointCount: 999999, delta: true, minimum: -999999, maximum: 999999 });
  Object.assign(s.pattern1, { phases: 333333, patternId: 'Sawtooth' });
  Object.assign(s.pattern2, { phases: 0 });
  const result = generate(s);
  const expected = everySample(s);
  assert.deepEqual(result.absoluteValues, expected);
  assert.deepEqual(
    result.values,
    expected.map((value, i) => (i ? value - expected[i - 1]! : value)),
  );
  assert.notEqual(result.values[3], result.startValue);
});
