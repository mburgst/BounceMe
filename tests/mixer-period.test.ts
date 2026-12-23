import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultSettings, generate, patterns } from '../src/lib/core';
import { mixModes, type MixerSettings } from '../src/lib/core/mixer';
import { mixPeriods } from '../src/lib/core/pattern-sampler';
import { GenerationCache } from '../src/lib/generation-cache';

const modes = Object.keys(mixModes) as MixerSettings['mixMode'][];

test('all seven modes agree with one complete 3-by-5 period across the catalog, including delta seams', () => {
  const cache = new GenerationCache();
  for (const [i, p] of patterns.entries()) {
    const s = {
      ...defaultSettings(),
      mix: true,
      pointCount: 420,
      minimum: -999999,
      maximum: 999998,
      crossfade: 37.5,
    };
    Object.assign(s.pattern1, {
      patternId: p.id,
      phases: 140,
      phaseShift: i % 2 ? 45 : -0.1,
      invert: i % 3 === 0,
    });
    Object.assign(s.pattern2, {
      patternId: patterns.at(-1 - i)!.id,
      phases: 84,
      phaseShift: 22.5,
      startPercent: 70.1,
      endPercent: 70.1,
    });
    assert.equal(mixPeriods(s).joint, 15);
    for (const mixMode of modes)
      for (const gainA of [100, 73.5]) {
        const input = { ...s, mixMode, gainA, delta: true };
        const one = generate({
          ...input,
          pointCount: 15,
          pattern1: { ...s.pattern1, phases: 5 },
          pattern2: { ...s.pattern2, phases: 3 },
        });
        const full = generate(input);
        assert.deepEqual(cache.calculate(input), full);
        for (const field of ['pattern1Values', 'pattern2Values', 'absoluteValues'] as const) {
          assert.deepEqual(
            full[field],
            Int32Array.from({ length: 420 }, (_, j) => one[field][j % 15]!),
          );
        }
        const absolute = full.absoluteValues;
        assert.deepEqual(
          full.values,
          absolute.map((v, j) => (j ? v - absolute[j - 1]! : v)),
        );
      }
  }
});

test('noise, slopes, fixed phases and non-dividing periods retain the correct number of unique samples', () => {
  const s = { ...defaultSettings(), pointCount: 60, mix: true };
  s.pattern1.phases = 15;
  s.pattern2.phases = 6;
  assert.equal(mixPeriods(s).joint, 20);
  s.pattern2.phases = 0;
  assert.equal(mixPeriods(s).joint, 4);
  s.pattern2.randomize = true;
  s.pattern2.randomPercent = 0.1;
  assert.equal(mixPeriods(s).joint, 60);
  s.pattern2.startPercent = 0;
  s.pattern2.endPercent = 0;
  assert.equal(mixPeriods(s).joint, 4);
  s.pattern1.phases = 120;
  assert.equal(mixPeriods(s).joint, 1);
  s.pattern1.endPercent = 99.5;
  assert.equal(mixPeriods(s).joint, 60);
});

test('a silent ramp or noise does not lengthen the mix, but its full preview survives unmuting', () => {
  for (const mixMode of modes)
    for (const swap of [false, true]) {
      const cache = new GenerationCache();
      const base = {
        ...defaultSettings(),
        pointCount: 315,
        mix: true,
        mixMode,
        delta: true,
        minimum: -92,
        maximum: 111,
        crossfade: 31.25,
      };
      const short = { ...base.pattern1, phases: 105, patternId: 'Square', phaseShift: 45 };
      const long = { ...base.pattern2, randomize: swap, randomPercent: 33, endPercent: 50 };
      const muted = swap ? 'gainA' : 'gainB';
      const live = swap ? 'gainB' : 'gainA';
      const s = { ...base, pattern1: swap ? long : short, pattern2: swap ? short : long, [muted]: 0 };
      assert.equal(mixPeriods(s).joint, mixMode === 'multiply' ? 1 : 3);
      for (const gain of [71.25, 40, 100]) {
        const input = { ...s, [live]: gain };
        const result = cache.calculate(input);
        const reference = generate({ ...input, mix: false, activePattern: swap ? 0 : 1 });
        assert.deepEqual(swap ? result.pattern1Values : result.pattern2Values, reference.absoluteValues);
        const unit = generate({
          ...input,
          pointCount: 3,
          pattern1: { ...input.pattern1, phases: 1 },
          pattern2: { ...input.pattern2, phases: 1 },
        });
        assert.deepEqual(
          result.absoluteValues,
          Int32Array.from({ length: 315 }, (_, i) => unit.absoluteValues[i % 3]!),
        );
      }
      const restored = { ...s, [muted]: 45.25 };
      assert.equal(mixPeriods(restored).joint, 315);
      assert.deepEqual(cache.calculate(restored), generate(restored));
    }
});

test('partial crossfade endpoints ignore only the opposite period', () => {
  const s = {
    ...defaultSettings(),
    mix: true,
    mixMode: 'crossfade' as const,
    pointCount: 45,
    gainA: 40,
    gainB: 75,
  };
  s.pattern1.phases = 15;
  s.pattern2.phases = 9;
  assert.equal(mixPeriods({ ...s, crossfade: 0 }).joint, 3);
  assert.equal(mixPeriods({ ...s, crossfade: 100 }).joint, 5);
  assert.equal(mixPeriods({ ...s, crossfade: 0.1 }).joint, 15);
});

test('partner edits can lengthen the joint period without changing a published channel or its exact signs', () => {
  const cache = new GenerationCache();
  const s = { ...defaultSettings(), pointCount: 180, mix: true, gainA: 70.5, gainB: 52.25, delta: true };
  Object.assign(s.pattern1, { patternId: 'Square', phases: 36, startPercent: 50, endPercent: 50 });
  const outputs = [];
  for (const phases of [0, 12, 1, 18, 0, 45, 2]) {
    s.pattern2.phases = phases;
    const actual = cache.calculate(s);
    const expected = generate(s);
    assert.deepEqual(actual, expected);
    outputs.push({ actual, expected });
  }
  for (const { actual, expected } of outputs) assert.deepEqual(actual, expected);
});
