import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultSettings, generate, type GeneratorSettings } from '../src/lib/core';
import { generateTable } from '../src/lib/core/generator';
import type { MixerInputs } from '../src/lib/core/mixer-sources';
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

test('a constant source and its exact sign occupy a single slot even with a non-repeating partner', () => {
  const s = { ...defaultSettings(), pointCount: 997, mix: true };
  Object.assign(s.pattern1, { patternId: 'Square', phases: 0, startPercent: 25, endPercent: 25 });
  const inputs: MixerInputs = {};
  assert.deepEqual(generateTable(s, true, inputs), generate(s));
  assert.equal(inputs.pattern1!.raw.length, 1);
  assert.equal(inputs.pattern1!.signs!.length, 1);
  assert.equal(inputs.pattern2!.raw.length, 997);
});
