import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultSettings, generate, type GeneratorSettings } from '../src/lib/core';
import { generateTable } from '../src/lib/core/generator';
import type { MixerInputs } from '../src/lib/core/mixer-sources';
import { GenerationCache } from '../src/lib/generation-cache';
import { mixModes, type MixerSettings } from '../src/lib/core/mixer';

test('a million-point table retains only its 3 and 9 unrounded samples and packed signs', () => {
  const s = { ...defaultSettings(), mix: true, pointCount: 999999 };
  Object.assign(s.pattern1, { patternId: 'SinusComplete', phases: 333333 });
  Object.assign(s.pattern2, { patternId: 'Triangle', phases: 111111, phaseShift: 45 });
  const inputs: MixerInputs = {};
  const first = generateTable(s, true, inputs);
  const a = inputs.pattern1!,
    b = inputs.pattern2!;
  assert.deepEqual([a.raw.byteLength, b.raw.byteLength, a.signs!.byteLength, b.signs!.byteLength], [24, 72, 1, 3]);
  assert.equal(a.preview.length, s.pointCount);
  assert.equal(b.preview.length, s.pointCount);
  const next = { ...s, gainA: 72.4, gainB: 19.1, delta: true };
  const second = generateTable(next, true, inputs);
  assert.equal(inputs.pattern1, a);
  assert.equal(inputs.pattern2, b);
  assert.equal(first.pattern1Values, second.pattern1Values);
  assert.deepEqual(second, generate(next));
});

test('each source wraps independently, even when its partner cannot repeat', () => {
  for (const noise of [false, true])
    for (const swap of [false, true]) {
      const s: GeneratorSettings = {
        ...defaultSettings(),
        mix: true,
        pointCount: 420,
        minimum: -101,
        maximum: 99,
      };
      Object.assign(s.pattern1, {
        patternId: 'Square',
        phases: 84,
        phaseShift: 45,
        startPercent: 70.5,
        endPercent: 70.5,
      });
      Object.assign(s.pattern2, {
        patternId: 'Triangle',
        phases: 60,
        endPercent: noise ? 100 : 43.5,
        randomize: noise,
        randomPercent: 35,
        seed: -12,
      });
      if (swap) [s.pattern1, s.pattern2] = [s.pattern2, s.pattern1];
      const inputs: MixerInputs = {};
      for (const mixMode of Object.keys(mixModes) as MixerSettings['mixMode'][]) {
        const task = { ...s, mixMode, crossfade: 33, gainA: 88.5, gainB: 27.5, delta: swap };
        const current = generateTable(task, true, inputs);
        assert.deepEqual(current, generate(task));
        const small = inputs[swap ? 'pattern2' : 'pattern1']!;
        const other = inputs[swap ? 'pattern1' : 'pattern2']!;
        assert.equal(small.raw.length, 5);
        assert.equal(small.signs!.length, 2);
        assert.equal(other.raw.length, 420);
      }
    }
});

test('muting either source drops its raw cache, keeps the full preview and rebuilds on demand', () => {
  for (const swap of [false, true]) {
    const silent = swap ? 'pattern1' : 'pattern2';
    const live = swap ? 'pattern2' : 'pattern1';
    const gain = swap ? 'gainA' : 'gainB';
    const s = { ...defaultSettings(), mix: true, pointCount: 8191, gainA: 72.5, gainB: 33.25 };
    Object.assign(s[silent], { patternId: 'Square', endPercent: 50.5 });
    const inputs: MixerInputs = {};
    const first = generateTable(s, true, inputs);
    const original = inputs[silent]!;
    const active = inputs[live]!;
    assert.equal(original.raw.length, s.pointCount);
    assert.ok(original.signs);
    for (const input of [
      { ...s, [gain]: 0 },
      { ...s, mixMode: 'crossfade' as const, crossfade: swap ? 100 : 0 },
    ]) {
      const muted = generateTable(input, true, inputs);
      assert.equal(inputs[silent], undefined);
      assert.equal(inputs[live], active);
      assert.deepEqual(muted, generate(input));
      const restored = generateTable(s, true, inputs);
      assert.notEqual(inputs[silent], original);
      assert.deepEqual(restored, first);
    }
    const zero = generateTable({ ...s, gainA: 0, gainB: 0 }, true, inputs);
    assert.equal(inputs.pattern1, undefined);
    assert.equal(inputs.pattern2, undefined);
    assert.deepEqual(zero.pattern1Values, first.pattern1Values);
    assert.deepEqual(zero.pattern2Values, first.pattern2Values);
  }
});

test('a silent long input needs only its preview when the audible period is three', () => {
  const s = { ...defaultSettings(), pointCount: 999999, mix: true, gainB: 0 };
  s.pattern1.phases = 333333;
  const inputs: MixerInputs = {};
  const result = generateTable(s, true, inputs);
  assert.equal(inputs.pattern1!.raw.byteLength, 24);
  assert.equal(inputs.pattern2, undefined);
  assert.equal(result.pattern2Values.byteLength, 3999996);
  assert.deepEqual(result.pattern2Values, generate({ ...s, mix: false, activePattern: 1 }).values);
});

test('silent edits, delta switches and cache release retain only matching published arrays', () => {
  const cache = new GenerationCache();
  const base = { ...defaultSettings(), pointCount: 511, mix: true, gainB: 0 };
  const initial = cache.calculate(base);
  const edited = { ...base, pattern2: { ...base.pattern2, randomize: true, randomPercent: 33, seed: -18 } };
  const silent = cache.calculate(edited);
  assert.equal(silent.values, initial.values);
  assert.equal(silent.pattern1Values, initial.pattern1Values);
  assert.notEqual(silent.pattern2Values, initial.pattern2Values);
  const delta = cache.calculate({ ...edited, delta: true });
  assert.equal(delta.absoluteValues, initial.values);
  assert.notEqual(delta.values, initial.values);
  const restored = cache.calculate(edited);
  assert.equal(restored.values, initial.values);
  assert.equal(restored.pattern2Values, silent.pattern2Values);
  cache.releaseMixer();
  const audible = { ...edited, gainB: 63.5 };
  const next = cache.calculate(audible);
  assert.equal(next.pattern1Values, initial.pattern1Values);
  assert.equal(next.pattern2Values, silent.pattern2Values);
  assert.deepEqual(next, generate(audible));
  assert.throws(() => cache.calculate({ ...audible, gainA: NaN }));
  assert.equal(cache.calculate(audible), next);
  assert.deepEqual(initial, generate(base));
});

test('a constant source and its exact sign occupy a single slot even with a non-repeating partner', () => {
  const s = { ...defaultSettings(), pointCount: 997, mix: true };
  Object.assign(s.pattern1, { patternId: 'Square', phases: 0, startPercent: 25, endPercent: 25 });
  const inputs: MixerInputs = {};
  assert.deepEqual(generateTable(s, true, inputs), generate(s));
  assert.equal(inputs.pattern1!.raw.length, 1);
  assert.equal(inputs.pattern1!.signs!.length, 1);
  assert.equal(inputs.pattern2!.raw.length, 997);
});
