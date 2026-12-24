import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultSettings } from '../src/lib/core';
import { EngineSession, TEXT_PREVIEW_LIMIT } from '../src/lib/engine-task';
import { prepareEngineResponse } from '../src/lib/engine-transport';
import { checkDelivery, readDelivery } from '../src/lib/engine-validation';
import { generationIdentity } from '../src/lib/generation-identity';
import { matchesSource, type ExportSettings } from '../src/lib/export';

const settings = { ...defaultSettings(), pointCount: TEXT_PREVIEW_LIMIT + 1 };
const format = { format: 'c', numberBase: 'decimal', elementType: 'int32' } as const;
const request = { settings, format, identity: generationIdentity(settings), previewOnly: true };
const download = { ...request, previewOnly: false };

function pauses(steps: Generator) {
  let count = 0;
  while (!steps.next().done) count++;
  return count;
}

function prepare(options: ExportSettings = format) {
  const session = new EngineSession();
  const first = prepareEngineResponse(1, session.run(settings, options, true));
  const { delivery } = readDelivery(first.response, { ...request, format: options });
  const full = prepareEngineResponse(2, session.run(settings, options), first.state);
  assert.equal(full.response.snapshot.generation, null);
  return { session, delivery, full };
}

test('a matching deferred preview saves exactly the text scan and still checks every file block', () => {
  for (const id of ['csv', 'c', 'java', 'masm'] as const) {
    for (const numberBase of ['decimal', 'hex'] as const) {
      const options = { ...format, format: id, numberBase };
      const { delivery, full } = prepare(options);
      const { values } = delivery.generation;
      const {
        previewText,
        exported: { bytes },
      } = full.response.snapshot;
      const source = (v: Int32Array, data: string | Uint8Array) => matchesSource(v, options, 'int32', data);
      const previewSteps = pauses(source(values.subarray(0, TEXT_PREVIEW_LIMIT), previewText));
      const fileSteps = pauses(source(values, bytes));
      assert.ok(previewSteps > 0 && fileSteps > 0);
      const check = () => checkDelivery(full.response, { ...download, format: options }, delivery);
      assert.equal(pauses(check()), fileSteps);
      // A completed download releases the single-use preview.
      assert.equal(pauses(check()), fileSteps + previewSteps);
    }
  }
});

test('a cache hit cannot hide a changed preview, a damaged file or cancellation', () => {
  const { delivery, full } = prepare();
  const { response } = full;
  const changed = structuredClone(response);
  changed.snapshot.previewText = '!' + changed.snapshot.previewText.slice(1);
  assert.throws(() => readDelivery(changed, download, delivery), /Source preview/);
  const bytes = response.snapshot.exported.bytes;
  for (const i of [0, Math.floor(bytes.length / 2), bytes.length - 1]) {
    const bad = structuredClone(response);
    bad.snapshot.exported.bytes[i] = 0;
    assert.throws(() => readDelivery(bad, download, delivery), /Source download/);
  }
  const interrupted = checkDelivery(response, download, delivery);
  assert.equal(interrupted.next().done, false);
  assert.throws(() => interrupted.throw(new Error('cancelled')), /cancelled/);
  const file = matchesSource(delivery.generation.values, format, 'int32', bytes);
  assert.equal(pauses(checkDelivery(response, download, delivery)), pauses(file));
});

test('identical text from the wrong format, number base, element type or generation must be checked', () => {
  const { session, delivery, full } = prepare();
  for (const alternative of [
    { ...format, format: 'java' },
    { ...format, numberBase: 'hex' },
    { ...format, elementType: 'uint8' },
  ] as const) {
    const other = prepareEngineResponse(3, session.run(settings, alternative), full.state);
    other.response.snapshot.previewText = full.response.snapshot.previewText;
    assert.throws(
      () => readDelivery(other.response, { ...download, format: alternative }, delivery),
      /Source preview/,
    );
  }
  const next = { ...settings, maximum: 100 };
  const changed = prepareEngineResponse(4, session.run(next, format), full.state);
  changed.response.snapshot.previewText = full.response.snapshot.previewText;
  assert.throws(
    () =>
      readDelivery(
        changed.response,
        { ...download, settings: next, identity: generationIdentity(next) },
        delivery,
      ),
    /Source preview/,
  );
});
