import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { defaultSettings } from '../src/lib/core/types.ts';
import { EngineSession } from '../src/lib/engine-task.ts';
import { prepareEngineResponse } from '../src/lib/engine-transport.ts';
import { readDelivery } from '../src/lib/engine-validation.ts';
import { createRequest } from '../src/components/result-state.ts';
import { median } from './browser-helpers.mjs';

// Keep the same waveform throughout a group. Time the worker and the receiving
// side independently, excluding the hash, file I/O and the browser scheduler.
function measure(session, input, options) {
  const identity = createRequest(input, options);
  const { settings, format } = identity;
  const expected = { identity, settings, format, previewOnly: true };
  const preview = session.run(settings, format, true);
  assert.ok(preview.deferred && preview.min < 0 && preview.max > 0);
  assert.equal(preview.exported.actualElementType, format.elementType);
  const first = prepareEngineResponse(1, preview);
  let { delivery } = readDelivery(first.response, expected);
  expected.previewOnly = false;
  const worker = [];
  const validation = [];
  let sha256;
  let bytes;
  for (let i = 0; i < 7; i++) {
    const start = performance.now();
    const result = session.run(settings, format);
    const stop = performance.now();
    const { response } = prepareEngineResponse(i + 2, result, first.state);
    assert.equal(response.snapshot.generation, null);
    const begin = performance.now();
    delivery = readDelivery(response, expected, delivery).delivery;
    const end = performance.now();
    const hash = createHash('sha256').update(result.exported.bytes).digest('hex');
    sha256 ??= hash;
    assert.equal(hash, sha256);
    bytes = result.fileBytes;
    assert.equal(bytes, result.exported.bytes.length);
    if (i >= 2) {
      worker.push(stop - start);
      validation.push(end - begin);
    }
  }
  return { bytes, sha256, workerMs: median(worker), validationMs: median(validation) };
}

const input = { ...defaultSettings(), pointCount: 999999, mix: true, gainA: 72, gainB: 31 };
input.pattern2.phases = 5;
for (const [elementType, limit] of [
  ['int16', 30000],
  ['int32', 999999],
]) {
  const session = new EngineSession();
  const settings = { ...input, minimum: -limit, maximum: limit };
  for (const numberBase of ['decimal', 'hex']) {
    const formats =
      numberBase === 'decimal' ? ['csv', 'kick'] : ['csv', 'kick', 'c', 'masm', 'java', 'javascript'];
    for (const format of formats) {
      const row = measure(session, settings, { format, elementType, numberBase });
      console.log(JSON.stringify({ elementType, format, numberBase, ...row }));
    }
  }
}
