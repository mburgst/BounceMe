import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultSettings, generate } from '../src/lib/core';
import { planMix, type MixerSettings } from '../src/lib/core/mixer';
import { GenerationCache } from '../src/lib/generation-cache';
import { describeRequest, generationIdentity } from '../src/lib/generation-identity';

test('a shared mix plan agrees across request normalization, worker keys and the generation cache', () => {
  const cache = new GenerationCache();
  const base = { ...defaultSettings(), pointCount: 63, mix: true };
  const cases: [Partial<MixerSettings>, boolean, ReturnType<typeof planMix>['kind'], boolean, boolean][] = [
    [{ mixMode: 'maximum' }, false, 'extremum', true, true],
    [{ mixMode: 'minimum' }, true, 'channel', true, false],
    [{ mixMode: 'crossfade', crossfade: 100 }, false, 'channel', false, true],
    [{ mixMode: 'crossfade', crossfade: 100, gainB: 23 }, false, 'mix', false, true],
    [{ mixMode: 'crossfade', crossfade: 50 }, true, 'channel', true, false],
    [{ mixMode: 'subtract', gainA: 21, gainB: 21 }, true, 'midpoint', false, false],
    [{ mixMode: 'multiply', gainA: 0 }, false, 'midpoint', false, false],
    [{ mixMode: 'add', gainB: 0 }, false, 'mix', true, false],
    [{ mixMode: 'maximum', gainA: 0 }, false, 'mix', false, true],
    [{ mixMode: 'subtract', gainA: 0.1 }, true, 'mix', true, true],
  ];
  for (const [controls, same, kind, a, b] of cases) {
    const pattern2 = same ? { ...base.pattern1, phases: 64 } : base.pattern2;
    const settings = { ...base, pattern2, ...controls };
    const request = describeRequest(settings);
    const worker = generationIdentity(request.settings);
    assert.equal(worker.generationKey, request.generationKey);
    assert.equal(worker.absoluteKey, request.absoluteKey);
    assert.deepEqual(worker.plan, request.plan);
    assert.equal(worker.plan.kind, kind);
    assert.deepEqual(worker.plan.active, { a, b });
    assert.ok(
      Object.isFrozen(worker.plan) && Object.isFrozen(worker.plan.mixer) && Object.isFrozen(worker.plan.active),
    );
    assert.deepEqual(cache.calculate(request.settings), generate(settings));
  }
});
