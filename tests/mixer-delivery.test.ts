import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultSettings, type GeneratorSettings } from '../src/lib/core';
import { EngineSession } from '../src/lib/engine-task';
import { prepareEngineResponse } from '../src/lib/engine-transport';
import { generationIdentity } from '../src/lib/generation-identity';
import { readDelivery } from '../src/lib/engine-validation';
import { indexedBlocks } from '../src/lib/sample-extrema';

const format = { format: 'csv', numberBase: 'decimal', elementType: 'auto' } as const;
function request(settings: GeneratorSettings) {
  return { settings, format, identity: generationIdentity(settings), previewOnly: true };
}
function packet(input: GeneratorSettings) {
  return prepareEngineResponse(1, new EngineSession().run(input, format, true)).response;
}

test('equivalent channel settings require matching previews, also with separate buffers', () => {
  const settings = { ...defaultSettings(), pointCount: 32769 };
  settings.pattern2 = { ...settings.pattern1, phases: settings.pointCount + 1 };
  const reply = packet(settings);
  const g = reply.snapshot.generation!;
  assert.equal(g.pattern1Values, g.pattern2Values);
  g.pattern2Values = g.pattern2Values.slice();
  for (const index of [0, 16383, 16384, 32768]) {
    const value = g.pattern2Values[index]!;
    g.pattern2Values[index] = value ^ 1;
    assert.throws(() => readDelivery(reply, request(settings)), /Inconsistent generation/);
    assert.equal(indexedBlocks(g.pattern2Values), undefined);
    g.pattern2Values[index] = value;
  }
  readDelivery(reply, request(settings));
});

test('reject a consistent single-channel file sent instead of a midpoint or unity-gain extremum', () => {
  for (const delta of [false, true]) {
    const base = { ...defaultSettings(), delta };
    const reply = packet(base);
    for (const controls of [
      { gainA: 0, gainB: 0 },
      { mixMode: 'minimum' as const },
      { mixMode: 'maximum' as const },
    ]) {
      const settings = { ...base, ...controls, mix: true };
      assert.throws(() => readDelivery(reply, request(settings)), /Inconsistent mixer/);
      readDelivery(packet(settings), request(settings));
    }
  }
});

test('verify absolute samples for midpoint ties, extrema and fractional levels across a delta patch', () => {
  const session = new EngineSession();
  for (const [minimum, maximum] of [
    [-4, 1],
    [-3, 2],
    [0, 255],
    [2, 3],
  ] as const) {
    for (const mixMode of ['minimum', 'maximum', 'average', 'multiply'] as const) {
      for (const gainA of [0, 53.7, 100]) {
        const input = {
          ...defaultSettings(),
          pointCount: 16385,
          mix: true,
          minimum,
          maximum,
          mixMode,
          gainA,
          gainB: gainA,
        };
        const first = prepareEngineResponse(1, session.run(input, format, true));
        const prior = readDelivery(first.response, request(input)).delivery;
        const next = { ...input, delta: true };
        const second = prepareEngineResponse(2, session.run(next, format, true), first.state);
        readDelivery(second.response, request(next), prior);
      }
    }
  }
});

test('a wrong extremum at the final sample of a partial update leaves the last delivery usable', () => {
  const s = new EngineSession();
  const input = { ...defaultSettings(), pointCount: 16385 };
  const first = prepareEngineResponse(1, s.run(input, format, true));
  const prior = readDelivery(first.response, request(input)).delivery;
  const next = { ...input, mix: true, mixMode: 'minimum' as const };
  const second = prepareEngineResponse(2, s.run(next, format, true), first.state);
  const bad = structuredClone(second.response);
  const values = bad.patch!.changes.absoluteValues!;
  values[values.length - 1] = values[values.length - 1]! ^ 1;
  assert.throws(() => readDelivery(bad, request(next), prior), /Inconsistent mixer extremum/);
  assert.equal(indexedBlocks(values), undefined);
  readDelivery(second.response, request(next), prior);
});
