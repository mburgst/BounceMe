import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultSettings, type PatternSettings } from '../src/lib/core';
import { generationIdentity } from '../src/lib/generation-identity';

test('compact channel keys distinguish every effective field and ignore property insertion order', () => {
  const base = { ...defaultSettings(), mix: true };
  const input = { ...base.pattern1, randomize: true, randomPercent: 33 };
  const replacements: PatternSettings = {
    patternId: 'Square',
    seed: -2,
    phases: 17,
    phaseShift: 0.125,
    invert: true,
    startPercent: 0.25,
    endPercent: 45,
    randomize: false,
    randomPercent: 0.25,
  };
  for (const channel of ['pattern1', 'pattern2'] as const) {
    const key = channel === 'pattern1' ? 'keyA' : 'keyB';
    const make = (pattern: PatternSettings) => generationIdentity({ ...base, [channel]: pattern });
    const original = make(input);
    const reversed = Object.fromEntries(Object.entries(input).reverse()) as unknown as PatternSettings;
    assert.equal(make(reversed).generationKey, original.generationKey);
    const generations = new Set([original.generationKey]);
    for (const [field, value] of Object.entries(replacements)) {
      const next = make({ ...input, [field]: value });
      assert.notEqual(next[key], original[key], field);
      assert.notEqual(next.absoluteKey, original.absoluteKey, field);
      assert.ok(!generations.has(next.generationKey), field);
      generations.add(next.generationKey);
    }
  }
});

test('routing, delta and bounds distinguish results without invalidating silent output', () => {
  const s = { ...defaultSettings(), mix: true, gainB: 0 };
  const before = generationIdentity(s);
  const silent = generationIdentity({ ...s, pattern2: { ...s.pattern2, phases: 9 } });
  assert.notEqual(silent.generationKey, before.generationKey);
  assert.equal(silent.absoluteKey, before.absoluteKey);
  const delta = generationIdentity({ ...s, delta: true });
  assert.notEqual(delta.generationKey, before.generationKey);
  assert.equal(delta.absoluteKey, before.absoluteKey);
  const zero = { ...s, gainA: 0 };
  for (const change of [{ minimum: -1 }, { maximum: 254 }, { pointCount: 257 }]) {
    assert.notEqual(generationIdentity({ ...zero, ...change }).absoluteKey, generationIdentity(zero).absoluteKey);
  }
  const direct = { ...s, mix: false };
  assert.notEqual(
    generationIdentity(direct).generationKey,
    generationIdentity({ ...direct, activePattern: 1 }).generationKey,
  );
});
