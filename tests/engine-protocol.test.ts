import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultSettings } from '../src/lib/core';
import { EngineSession } from '../src/lib/engine-task';
import { generationFields } from '../src/lib/engine-protocol';
import { prepareEngineResponse } from '../src/lib/engine-transport';
import { readDelivery } from '../src/lib/engine-validation';
import { generationIdentity } from '../src/lib/generation-identity';
import { defaultExportSettings } from '../src/lib/export';

const settings = { ...defaultSettings(), mix: true, delta: true };
const format = defaultExportSettings();
const request = { identity: generationIdentity(settings), settings, format, previewOnly: false };

test('the wire field list covers every waveform array once and all are required on first delivery', () => {
  const snapshot = new EngineSession().run(settings, format);
  const keys = Object.keys(snapshot.generation).filter(k =>
    ArrayBuffer.isView(Reflect.get(snapshot.generation, k)),
  );
  assert.deepEqual([...generationFields].sort(), keys.sort());
  const { response, transfer } = prepareEngineResponse(1, snapshot);
  const reply = structuredClone(response, { transfer });
  assert.deepEqual(readDelivery(reply, request).snapshot.generation, snapshot.generation);
  for (const field of generationFields) {
    const missing = structuredClone(reply);
    Reflect.deleteProperty(missing.snapshot.generation!, field);
    assert.throws(() => readDelivery(missing, request), /invalid generation data/);
  }
  for (const generationId of [0, -1, 1.1, Number.NaN, Number.MAX_SAFE_INTEGER + 1])
    assert.throws(() => readDelivery({ ...reply, generationId }, request), /generation identifier/);
});

test('rejected incremental messages leave the previous generation ready for a valid patch', () => {
  const session = new EngineSession();
  const first = prepareEngineResponse(1, session.run(settings, format));
  const previous = readDelivery(first.response, request).delivery;
  const nextSettings = { ...settings, delta: false };
  const next = { ...request, settings: nextSettings, identity: generationIdentity(nextSettings) };
  const { response } = prepareEngineResponse(2, session.run(nextSettings, format), first.state);
  assert.ok(response.patch);
  const { patch } = response;
  const mixed = { ...response, snapshot: { ...response.snapshot, generation: first.state.generation } };
  // @ts-expect-error A malformed wire reply must also be rejected by the sender's type contract.
  assert.throws(() => readDelivery(mixed, next, previous), /stale generation/);
  assert.equal(patch.valuesFromAbsolute, true);
  const malformed = { ...patch, changes: { ...patch.changes, values: new Int32Array(settings.pointCount) } };
  assert.throws(() => readDelivery({ ...response, patch: malformed }, next, previous), /output reference/);
  const valid = readDelivery(response, next, previous);
  assert.equal(valid.snapshot.generation.values, previous.generation.absoluteValues);
  assert.equal(previous.identity.delta, true);
});
