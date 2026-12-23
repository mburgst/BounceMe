import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultSettings, generate, patterns } from '../src/lib/core';
import { generateTable } from '../src/lib/core/generator';
import type { MixerInputs } from '../src/lib/core/mixer-sources';
import { EngineSession } from '../src/lib/engine-task';
import { generationIdentity, generationSettingsKey } from '../src/lib/generation-identity';
import { prepareEngineResponse, type GenerationTransferState } from '../src/lib/engine-transport';
import { readDelivery, type Delivery } from '../src/lib/engine-validation';
import { createRequest } from '../src/components/result-state';

const format = { format: 'binary', elementType: 'int32', numberBase: 'decimal' } as const;
const unityModes = ['average', 'minimum', 'maximum', 'crossfade'] as const;

test('one 999,999-sample delivery serves equivalent mixer modes, endpoints and both tabs', () => {
  const session = new EngineSession();
  const base = { ...defaultSettings(), pointCount: 999999, minimum: -999999, maximum: 999998, mix: true };
  base.pattern1.phases = 333333;
  base.pattern2 = { ...base.pattern1 };
  const initial = createRequest(base, format);
  let state: GenerationTransferState | undefined;
  let delivery: Delivery | undefined;
  let id = 0;
  for (const settings of [
    ...unityModes.map(mixMode => ({ ...base, mixMode })),
    ...[0, 100].map(crossfade => ({ ...base, mixMode: 'crossfade' as const, crossfade })),
    ...[0, 1].map(activePattern => ({ ...base, mix: false, activePattern })),
  ]) {
    const request = createRequest(settings, format);
    assert.equal(request.requestKey, initial.requestKey);
    assert.equal(request.generationKey, generationSettingsKey(settings));
    const snapshot = session.run(request.settings, format, true);
    if (state) assert.equal(snapshot.generation, state.generation);
    const packet = prepareEngineResponse(++id, snapshot, state);
    assert.equal(
      packet.transfer.reduce((total, buffer) => total + buffer.byteLength, 0),
      state ? 0 : 3999996,
    );
    const reply = structuredClone(packet.response, { transfer: packet.transfer });
    const expected = { settings, identity: generationIdentity(settings), format, previewOnly: true };
    delivery = readDelivery(reply, expected, delivery).delivery;
    assert.equal(delivery.generationId, 1);
    state = packet.state;
  }
  const delta = { ...base, delta: true };
  assert.notEqual(createRequest(delta, format).requestKey, initial.requestKey);
  const changed = session.run(delta, format, true);
  assert.equal(changed.generation.absoluteValues, state!.generation.absoluteValues);
  const packet = prepareEngineResponse(id + 1, changed, state);
  assert.equal(
    packet.transfer.reduce((sum, buffer) => sum + buffer.byteLength, 0),
    3999996,
  );
  assert.deepEqual(changed.generation.values, generate(delta).values);
});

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

test('equal subtraction reuses the rounded midpoint and preserves previews and delta anchors', () => {
  for (const [minimum, maximum, center] of [
    [0, 255, 128],
    [-53, 44, -4],
    [-18, 34, 8],
  ] as const) {
    for (const delta of [false, true]) {
      const session = new EngineSession();
      const base = { ...defaultSettings(), mix: true, mixMode: 'subtract' as const, minimum, maximum, delta };
      Object.assign(base.pattern1, { randomize: true, randomPercent: 35, startPercent: 20, seed: -9 });
      base.pattern2 = { ...base.pattern1, phases: base.pointCount + 1 };
      const initial = session.run(base, format, true);
      const first = prepareEngineResponse(1, initial);
      assert.deepEqual(
        initial.generation.values,
        Int32Array.from({ length: base.pointCount }, (_, i) => (delta && i ? 0 : center)),
      );
      for (const gain of [75, 43.125, 0, 100]) {
        const settings = { ...base, gainA: gain, gainB: gain };
        assert.equal(createRequest(settings, format).requestKey, createRequest(base, format).requestKey);
        const result = session.run(settings, format, true);
        assert.equal(result.generation, initial.generation);
        assert.deepEqual(result.generation, generate(settings));
        assert.equal(prepareEngineResponse(2, result, first.state).transfer.length, 1);
      }
      for (const settings of [
        { ...base, gainB: 99.9 },
        { ...base, pattern2: { ...base.pattern2, seed: 3 } },
      ]) {
        assert.notEqual(createRequest(settings, format).requestKey, createRequest(base, format).requestKey);
        assert.deepEqual(session.run(settings, format, true).generation, generate(settings));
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
    { ...base, mixMode: 'subtract' as const, gainA: 99 },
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
