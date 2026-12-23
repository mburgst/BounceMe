import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultSettings, generate, patterns } from '../src/lib/core';
import { generateTable } from '../src/lib/core/generator';
import type { MixerInputs } from '../src/lib/core/mixer-sources';
import { EngineSession } from '../src/lib/engine-task';
import { generationIdentity } from '../src/lib/generation-identity';

const format = { format: 'binary', elementType: 'int32', numberBase: 'decimal' } as const;
const unityModes = ['average', 'minimum', 'maximum', 'crossfade'] as const;

test('unity mixes of identical inputs reuse a single preview across the pattern catalogue', () => {
  for (const [index, pattern] of patterns.entries()) {
    const base = { ...defaultSettings(), pointCount: 63, minimum: -92, maximum: 111, mix: true };
    const a = {
      ...base.pattern1,
      patternId: pattern.id,
      phases: 3,
      phaseShift: 45,
      randomize: index % 2 === 1,
      randomPercent: 13.25,
      seed: -5,
      startPercent: index % 3 === 0 ? 50 : 100,
    };
    const b = { ...a, phases: a.phases + base.pointCount };
    for (const mixMode of unityModes) {
      for (const delta of [false, true]) {
        const settings = { ...base, pattern1: a, pattern2: b, mixMode, delta };
        assert.equal(generationIdentity(settings).output, 'a');
        const inputs: MixerInputs = { same: true };
        const result = generateTable(settings, true, inputs);
        assert.equal(inputs.pattern1, undefined);
        assert.equal(inputs.pattern2, undefined);
        assert.equal(result.pattern1Values, result.pattern2Values);
        assert.equal(result.absoluteValues, result.pattern1Values);
        assert.equal(result.values === result.absoluteValues, !delta);
        // The public generator still computes both channels independently.
        const reference = generate(settings);
        assert.notEqual(reference.pattern1Values, reference.pattern2Values);
        assert.notEqual(reference.absoluteValues, reference.pattern1Values);
        assert.deepEqual(result, reference, pattern.id + ' ' + mixMode);
      }
    }
  }
});

test('level changes, other arithmetic and diverging sources take the full mix path', () => {
  const session = new EngineSession();
  const base = { ...defaultSettings(), mix: true, pointCount: 501 };
  base.pattern2 = { ...base.pattern1 };
  const shared = session.run(base, format, true).generation;
  assert.equal(shared.values, shared.pattern1Values);
  for (const settings of [
    { ...base, gainA: 99.9 },
    { ...base, mixMode: 'minimum' as const, gainB: 75 },
    { ...base, mixMode: 'maximum' as const, gainA: 25 },
    { ...base, mixMode: 'crossfade' as const, crossfade: 33.3 },
    { ...base, mixMode: 'add' as const },
    { ...base, mixMode: 'subtract' as const },
    { ...base, mixMode: 'multiply' as const },
    { ...base, pattern2: { ...base.pattern2, phaseShift: 90 } },
    { ...base, pattern2: { ...base.pattern2, randomize: true, randomPercent: 38 } },
  ]) {
    assert.equal(generationIdentity(settings).output, 'mix');
    const actual = session.run(settings, format, true).generation;
    assert.notEqual(actual.absoluteValues, actual.pattern1Values);
    assert.deepEqual(actual, generate(settings));
    const restored = session.run(base, format, true).generation;
    assert.equal(restored.values, restored.pattern1Values);
    assert.deepEqual(restored, shared);
  }
});
