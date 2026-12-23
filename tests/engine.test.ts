import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultSettings } from '../src/lib/core';
import { defaultExportSettings, exportData } from '../src/lib/export';
import {
  EngineSession,
  TEXT_PREVIEW_LIMIT,
  type EngineRequest,
  type EngineResponse,
} from '../src/lib/engine-task';
import { createEngine, type WorkerPort } from '../src/lib/engine';
import { prepareEngineResponse, type GenerationTransferState } from '../src/lib/engine-transport';

test('engine exports exactly the plotted mixed/delta values', () => {
  const settings = defaultSettings();
  settings.pointCount = 19;
  settings.minimum = -100;
  settings.maximum = 200;
  settings.mix = true;
  settings.delta = true;
  settings.pattern1.phases = 3;
  settings.pattern2.phases = 5;
  const options = { ...defaultExportSettings(), format: 'csv' as const };
  const snapshot = new EngineSession().run(settings, options);
  assert.deepEqual(snapshot.exported, exportData(snapshot.generation.values, options));
  assert.equal(snapshot.min, Math.min(...snapshot.generation.values));
  assert.equal(snapshot.max, Math.max(...snapshot.generation.values));
  assert.equal(snapshot.previewText, snapshot.exported.text);
  assert.equal(snapshot.previewLimited, false);
  assert.equal(snapshot.previewSampleCount, 19);
});

test('format changes reuse the generated arrays and seeded data', () => {
  const session = new EngineSession();
  const settings = defaultSettings();
  settings.pattern1.randomize = true;
  settings.pattern1.randomPercent = 47;
  settings.pattern1.seed = -42;
  const first = session.run(settings, defaultExportSettings());
  const second = session.run(settings, { ...defaultExportSettings(), format: 'binary' });
  assert.equal(first.generation, second.generation);
  assert.deepEqual(second.exported.bytes, Uint8Array.from(first.generation.values));
  settings.pattern1.seed++;
  const third = session.run(settings, defaultExportSettings());
  assert.notEqual(third.generation, second.generation);
  assert.notDeepEqual(third.generation.values, second.generation.values);
});

test('ineffective noise changes reuse both pattern arrays without mutating the supplied settings', () => {
  const session = new EngineSession();
  const settings = { ...defaultSettings(), pointCount: 257 };
  const format = { ...defaultExportSettings(), format: 'binary' as const };
  const initial = session.run(settings, format);
  let transferred = prepareEngineResponse(1, initial);
  for (const pattern of [settings.pattern1, settings.pattern2]) {
    for (const change of [
      { randomize: true, randomPercent: 0, seed: 1 },
      { randomize: true, randomPercent: 0, seed: -42 },
      { randomize: false, randomPercent: 73, seed: 2147483647 },
      { randomize: false, randomPercent: Number.MIN_VALUE, seed: -2147483648 },
    ]) {
      Object.assign(pattern, change);
      const raw = structuredClone(settings);
      const next = session.run(settings, format);
      assert.equal(next.generation, initial.generation, JSON.stringify(change));
      assert.deepEqual(next.exported.bytes, initial.exported.bytes);
      assert.deepEqual(settings, raw, 'canonical identity must not alter the caller settings');
      transferred = prepareEngineResponse(transferred.response.id + 1, next, transferred.state);
      assert.equal(transferred.response.snapshot.generation, null);
      assert.equal(transferred.response.generationId, 1);
      assert.equal(transferred.transfer.length, 1, 'only the requested export bytes need transfer');
    }
  }
});

test('active noise, nonzero subnormal amounts and waveform edits still invalidate generation identity', () => {
  const session = new EngineSession();
  const settings = defaultSettings();
  let previous = session.run(settings, defaultExportSettings());
  for (const change of [
    () => {
      settings.pattern1.randomize = true;
      settings.pattern1.randomPercent = Number.MIN_VALUE;
    },
    () => {
      settings.pattern1.seed = -42;
    },
    () => {
      settings.pattern1.randomPercent = 37;
    },
    () => {
      settings.pattern1.seed = -43;
    },
    () => {
      settings.pattern2.randomize = true;
      settings.pattern2.randomPercent = 23;
    },
    () => {
      settings.pattern2.seed = 7;
    },
    () => {
      settings.pattern1.patternId = 'Square';
    },
    () => {
      settings.pattern1.startPercent = 74;
    },
    () => {
      settings.pattern2.endPercent = 49;
    },
  ]) {
    change();
    const next = session.run(settings, defaultExportSettings());
    assert.notEqual(next.generation, previous.generation);
    previous = next;
  }
});

test('inactive noise parameters are validated before a matching generation cache can be reused', () => {
  const session = new EngineSession();
  const settings = defaultSettings();
  const initial = session.run(settings, defaultExportSettings());
  for (const randomize of [false, true]) {
    for (const seed of [NaN, 1.5, 2147483648]) {
      const invalid = { ...settings, pattern1: { ...settings.pattern1, randomize, randomPercent: 0, seed } };
      assert.throws(() => session.run(invalid, defaultExportSettings()), /seed/);
    }
  }
  for (const randomPercent of [NaN, -1, 101]) {
    const invalid = { ...settings, pattern2: { ...settings.pattern2, randomize: false, randomPercent } };
    assert.throws(() => session.run(invalid, defaultExportSettings()), /randomPercent/);
  }
  assert.equal(session.run(settings, defaultExportSettings()).generation, initial.generation);
});

test('bounded text preview keeps full output and full-data type', () => {
  const settings = defaultSettings();
  settings.pointCount = 10000;
  settings.maximum = 500;
  const options = { ...defaultExportSettings(), format: 'c' as const };
  const snapshot = new EngineSession().run(settings, options);
  assert.equal(snapshot.generation.values.length, 10000);
  assert.equal(snapshot.previewSampleCount, TEXT_PREVIEW_LIMIT);
  assert.equal(snapshot.previewLimited, true);
  assert.equal(snapshot.exported.actualElementType, 'uint16');
  assert.equal(
    snapshot.previewText,
    exportData(snapshot.generation.values.subarray(0, TEXT_PREVIEW_LIMIT), {
      ...options,
      elementType: 'uint16',
    }).text,
  );
  assert.equal(snapshot.exported.text, exportData(snapshot.generation.values, options).text);
  assert.ok(snapshot.exported.text.length > snapshot.previewText.length);
});

test('binary preview is limited but every little-endian byte is exported', () => {
  const settings = defaultSettings();
  settings.pointCount = 10000;
  settings.maximum = 1000;
  const snapshot = new EngineSession().run(settings, { ...defaultExportSettings(), format: 'binary' });
  assert.equal(snapshot.exported.bytes.length, 20000);
  assert.equal(snapshot.previewSampleCount, 128);
  assert.equal(snapshot.previewLimited, true);
  const bytes = new DataView(snapshot.exported.bytes.buffer);
  for (let i = 0; i < settings.pointCount; i++)
    assert.equal(bytes.getUint16(i * 2, true), snapshot.generation.values[i]);
});

test('invalid input or incompatible type cannot return an old export; correction recovers', () => {
  const session = new EngineSession();
  const settings = defaultSettings();
  const first = session.run(settings, defaultExportSettings());
  assert.throws(() => session.run({ ...settings, pointCount: NaN }, defaultExportSettings()));
  assert.throws(() =>
    session.run(
      { ...settings, minimum: 256, maximum: 500 },
      {
        ...defaultExportSettings(),
        elementType: 'uint8',
      },
    ),
  );
  const valid = session.run({ ...settings, minimum: 256, maximum: 500 }, defaultExportSettings());
  assert.equal(valid.exported.actualElementType, 'uint16');
  assert.ok(valid.generation.values.every(x => x >= 256 && x <= 500));
  assert.notDeepEqual(valid.exported.bytes, first.exported.bytes);
});

test('a single zero sample and constant negative values have valid statistics', () => {
  const settings = { ...defaultSettings(), pointCount: 1, minimum: 0, maximum: 0 };
  const zero = new EngineSession().run(settings, defaultExportSettings());
  assert.equal(zero.min, 0);
  assert.equal(zero.max, 0);
  assert.equal(zero.previewSampleCount, 1);
  const constant = new EngineSession().run(
    { ...settings, pointCount: 9, minimum: -10, maximum: -10 },
    defaultExportSettings(),
  );
  assert.equal(constant.min, -10);
  assert.equal(constant.max, -10);
});

class FakeWorker implements WorkerPort {
  onmessage: WorkerPort['onmessage'] = null;
  onerror: WorkerPort['onerror'] = null;
  onmessageerror: WorkerPort['onmessageerror'] = null;
  messages: EngineRequest[] = [];
  terminated = false;
  postMessage(message: EngineRequest) {
    this.messages.push(message);
  }
  terminate() {
    this.terminated = true;
  }
  send(data: EngineResponse) {
    this.onmessage?.({ data } as MessageEvent<EngineResponse>);
  }
}

function harness() {
  const workers: FakeWorker[] = [];
  const engine = createEngine(() => {
    const worker = new FakeWorker();
    workers.push(worker);
    return worker;
  });
  return { engine, workers };
}

const dummySnapshot = new EngineSession().run(defaultSettings(), defaultExportSettings());

function success(id: number, snapshot = dummySnapshot, generationId = 1): EngineResponse {
  return { id, ok: true, generationId, snapshot };
}

test('worker requests snapshot proxy-backed settings before asynchronous calculation', async () => {
  const { engine, workers } = harness();
  const settings = defaultSettings();
  const options = defaultExportSettings();
  const proxied = new Proxy({ ...settings, pattern1: new Proxy(settings.pattern1, {}) }, {});
  const result = engine.update(proxied, new Proxy(options, {}));
  const message = workers[0]!.messages[0]!;
  assert.deepEqual(structuredClone(message).settings, settings);
  settings.pattern1.seed = 99;
  options.format = 'binary';
  assert.equal(message.settings.pattern1.seed, 1);
  assert.equal(message.exportSettings.format, 'kick');
  workers[0]!.send(success(1));
  await result;
  engine.destroy();
});

test('new edits terminate unfinished work and stale replies cannot replace current output', async () => {
  const { engine, workers } = harness();
  const first = engine.update(defaultSettings(), defaultExportSettings());
  const firstRejected = assert.rejects(first, { name: 'AbortError' });
  const second = engine.update({ ...defaultSettings(), pointCount: 4 }, defaultExportSettings());
  assert.equal(workers.length, 2);
  assert.equal(workers[0]!.terminated, true);
  workers[0]!.send(success(1));
  workers[1]!.send(success(1));
  const nextSnapshot = new EngineSession().run({ ...defaultSettings(), pointCount: 4 }, defaultExportSettings());
  workers[1]!.send(success(2, nextSnapshot));
  assert.deepEqual(await second, nextSnapshot);
  await firstRejected;
  engine.destroy();
});

test('completed worker is reused, calculation errors propagate and remain recoverable', async () => {
  const { engine, workers } = harness();
  const first = engine.update(defaultSettings(), defaultExportSettings());
  workers[0]!.send({ id: 1, ok: false, error: 'Invalid range' });
  await assert.rejects(first, /Invalid range/);
  const second = engine.update(defaultSettings(), defaultExportSettings());
  assert.equal(workers.length, 1);
  workers[0]!.send(success(2));
  assert.deepEqual(await second, dummySnapshot);
  engine.destroy();
});

test('worker failure rejects the operation and creates a fresh worker on retry', async () => {
  const { engine, workers } = harness();
  const first = engine.update(defaultSettings(), defaultExportSettings());
  workers[0]!.onerror?.({} as ErrorEvent);
  await assert.rejects(first, /calculation/);
  assert.equal(workers[0]!.terminated, true);
  const second = engine.update(defaultSettings(), defaultExportSettings());
  workers[1]!.send(success(2));
  assert.deepEqual(await second, dummySnapshot);
  engine.destroy();
});

test('unreadable messages and destroyed views do not leave pending work', async () => {
  const { engine, workers } = harness();
  const first = engine.update(defaultSettings(), defaultExportSettings());
  workers[0]!.onmessageerror?.({} as MessageEvent);
  await assert.rejects(first, /could not be read/);
  const second = engine.update(defaultSettings(), defaultExportSettings());
  engine.destroy();
  await assert.rejects(second, { name: 'AbortError' });
  assert.equal(workers[1]!.terminated, true);
  await assert.rejects(engine.update(defaultSettings(), defaultExportSettings()), { name: 'AbortError' });
  assert.equal(workers.length, 2);
});

test('mixed editor-tab changes reuse the generation after validating every setting', () => {
  const session = new EngineSession();
  const settings = { ...defaultSettings(), mix: true };
  const first = session.run(settings, defaultExportSettings());
  const second = session.run({ ...settings, activePattern: 1 }, defaultExportSettings());
  assert.equal(second.generation, first.generation);
  assert.equal(second.min, first.min);
  assert.equal(second.max, first.max);
  assert.throws(() => session.run({ ...settings, activePattern: 2 }, defaultExportSettings()), /activePattern/);
  const changed = session.run({ ...settings, mix: false, activePattern: 1 }, defaultExportSettings());
  assert.notEqual(changed.generation, first.generation);
  assert.equal(changed.min, Math.min(...changed.generation.values));
  assert.equal(changed.max, Math.max(...changed.generation.values));
});

/** Exercise the same structured clone and buffer detachment as postMessage. */
function deliver(worker: FakeWorker, session: EngineSession, previous?: GenerationTransferState) {
  const request = worker.messages.at(-1)!;
  const snapshot = session.run(request.settings, request.exportSettings);
  const prepared = prepareEngineResponse(request.id, snapshot, previous);
  const buffers = [...prepared.transfer];
  const generationBytes = buffers.slice(0, -1).reduce((sum, buffer) => sum + buffer.byteLength, 0);
  const response = structuredClone(prepared.response, { transfer: prepared.transfer });
  worker.send(response);
  return { state: prepared.state, response, snapshot, buffers, generationBytes };
}

test('worker replies reuse the same transferred arrays after ineffective noise edits', async () => {
  const { engine, workers } = harness();
  const session = new EngineSession();
  const settings = { ...defaultSettings(), pointCount: 4096 };
  const format = { ...defaultExportSettings(), format: 'binary' as const };
  const firstPromise = engine.update(settings, format);
  const initial = deliver(workers[0]!, session);
  const first = await firstPromise;
  assert.equal(initial.generationBytes, 32768);
  settings.pattern1 = { ...settings.pattern1, randomize: true, randomPercent: 0, seed: -42 };
  settings.pattern2 = { ...settings.pattern2, randomize: false, randomPercent: 73, seed: 2147483647 };
  const nextPromise = engine.update(settings, format);
  assert.deepEqual(workers[0]!.messages.at(-1)!.settings, settings, 'the worker validates the original request');
  const repeated = deliver(workers[0]!, session, initial.state);
  const next = await nextPromise;
  assert.equal(repeated.response.snapshot.generation, null);
  assert.equal(repeated.generationBytes, 0);
  assert.equal(next.generation, first.generation);
  assert.deepEqual(next.exported.bytes, first.exported.bytes);
  assert.equal(workers.length, 1);
  engine.destroy();
});

test('real transferred replies preserve the worker cache and reuse UI arrays for export-only changes', async () => {
  const { engine, workers } = harness();
  const session = new EngineSession();
  const settings = { ...defaultSettings(), pointCount: 10000 };
  const firstPromise = engine.update(settings, defaultExportSettings());
  const initial = deliver(workers[0]!, session);
  const first = await firstPromise;
  assert.equal(initial.generationBytes, settings.pointCount * 2 * Int32Array.BYTES_PER_ELEMENT);
  assert.ok(
    initial.buffers.every(buffer => buffer.byteLength === 0),
    'all sent buffers are detached',
  );
  assert.equal(initial.state.generation.values.length, settings.pointCount, 'worker generation remains attached');
  assert.notEqual(first.generation.values, initial.state.generation.values);
  assert.deepEqual(first.exported, exportData(first.generation.values, defaultExportSettings()));

  const options = { ...defaultExportSettings(), format: 'binary' as const };
  const secondPromise = engine.update(settings, options);
  const next = deliver(workers[0]!, session, initial.state);
  const second = await secondPromise;
  assert.equal(next.generationBytes, 0);
  assert.equal(next.buffers.length, 1, 'only the new export bytes are transferred');
  assert.equal(next.response.snapshot.generation, null);
  assert.equal(next.response.generationId, initial.response.generationId);
  assert.equal(second.generation, first.generation);
  for (const name of ['values', 'absoluteValues', 'pattern1Values', 'pattern2Values'] as const) {
    assert.equal(second.generation[name], first.generation[name]);
  }
  assert.deepEqual(second.exported, exportData(second.generation.values, options));

  const changedPromise = engine.update({ ...settings, minimum: -100 }, options);
  const changedReply = deliver(workers[0]!, session, next.state);
  const changed = await changedPromise;
  assert.equal(changedReply.response.generationId, next.response.generationId + 1);
  assert.equal(changedReply.generationBytes, settings.pointCount * 8);
  assert.notEqual(changed.generation, second.generation);
  assert.notDeepEqual(changed.generation.values, second.generation.values);
  engine.destroy();
});

test('mixed-tab transport deltas refer to the same validated generation', async () => {
  const { engine, workers } = harness();
  const session = new EngineSession();
  const settings = { ...defaultSettings(), mix: true };
  const firstPromise = engine.update(settings, defaultExportSettings());
  const initial = deliver(workers[0]!, session);
  const first = await firstPromise;
  const secondPromise = engine.update({ ...settings, activePattern: 1 }, defaultExportSettings());
  const next = deliver(workers[0]!, session, initial.state);
  const second = await secondPromise;
  assert.equal(next.generationBytes, 0);
  assert.equal(second.generation, first.generation);
  engine.destroy();
});

test('export errors retain the transport and corrected output reuses the complete generation', async () => {
  const { engine, workers } = harness();
  const session = new EngineSession();
  const settings = { ...defaultSettings(), minimum: -100, maximum: 100 };
  const firstPromise = engine.update(settings, defaultExportSettings());
  const initial = deliver(workers[0]!, session);
  const first = await firstPromise;
  const invalidOptions = { ...defaultExportSettings(), elementType: 'uint8' as const };
  const failed = engine.update(settings, invalidOptions);
  assert.throws(() => session.run(settings, invalidOptions), /UInt8/);
  workers[0]!.send({ id: workers[0]!.messages.at(-1)!.id, ok: false, error: 'Outside UInt8 range' });
  await assert.rejects(failed, /UInt8/);
  const repaired = engine.update(settings, defaultExportSettings());
  const recovered = deliver(workers[0]!, session, initial.state);
  const result = await repaired;
  assert.equal(workers.length, 1, 'calculation errors keep a recoverable worker');
  assert.equal(recovered.response.generationId, 1, 'the last delivered generation stays paired after the error');
  assert.equal(recovered.generationBytes, 0);
  assert.equal(
    recovered.state.generation,
    initial.state.generation,
    'valid worker calculation can still be reused',
  );
  assert.equal(result.generation, first.generation, 'the unchanged UI arrays stay reusable');
  assert.deepEqual(result.generation.values, first.generation.values);
  engine.destroy();
});

test('missing, mismatched and malformed generation replies reject instead of reusing incorrect arrays', async () => {
  for (const variant of [
    'missing-first',
    'wrong-id',
    'different-settings',
    'bad-length',
    'omitted-generation',
  ] as const) {
    const { engine, workers } = harness();
    const session = new EngineSession();
    const settings = defaultSettings();
    if (variant !== 'missing-first') {
      const ready = engine.update(settings, defaultExportSettings());
      deliver(workers[0]!, session);
      await ready;
    }
    const requestSettings = variant === 'different-settings' ? { ...settings, minimum: -1 } : settings;
    const pending = engine.update(requestSettings, defaultExportSettings());
    const worker = workers[0]!;
    const id = worker.messages.at(-1)!.id;
    const snapshot = new EngineSession().run(requestSettings, defaultExportSettings());
    const generation =
      variant === 'bad-length'
        ? { ...snapshot.generation, values: new Int32Array(1) }
        : variant === 'omitted-generation'
          ? undefined
          : null;
    worker.send({
      id,
      ok: true,
      generationId: variant === 'wrong-id' ? 99 : variant === 'bad-length' ? 2 : 1,
      snapshot: { ...snapshot, generation },
    } as EngineResponse);
    await assert.rejects(pending, /generation/i, variant);
    assert.equal(worker.terminated, true, variant);
    const retry = engine.update(settings, defaultExportSettings());
    deliver(workers[1]!, new EngineSession());
    assert.equal((await retry).generation.values.length, settings.pointCount);
    engine.destroy();
  }
});

test('cancel is idempotent, rejects unfinished work and starts the next worker with complete data', async () => {
  const { engine, workers } = harness();
  const first = engine.update(defaultSettings(), defaultExportSettings());
  const rejected = assert.rejects(first, { name: 'AbortError' });
  engine.cancel();
  engine.cancel();
  await rejected;
  assert.equal(workers[0]!.terminated, true);
  const next = engine.update(defaultSettings(), defaultExportSettings());
  workers[0]!.send(success(1));
  const reply = deliver(workers[1]!, new EngineSession());
  assert.equal(reply.response.generationId, 1);
  assert.ok(reply.generationBytes > 0);
  assert.equal((await next).generation.values.length, defaultSettings().pointCount);
  engine.destroy();
});

test('cancel leaves a completed worker and its UI generation cache intact', async () => {
  const { engine, workers } = harness();
  const session = new EngineSession();
  const firstPromise = engine.update(defaultSettings(), defaultExportSettings());
  const initial = deliver(workers[0]!, session);
  const first = await firstPromise;
  engine.cancel();
  engine.cancel();
  assert.equal(workers[0]!.terminated, false);
  const nextPromise = engine.update(defaultSettings(), { ...defaultExportSettings(), format: 'csv' });
  const reply = deliver(workers[0]!, session, initial.state);
  const next = await nextPromise;
  assert.equal(workers.length, 1);
  assert.equal(reply.generationBytes, 0);
  assert.equal(next.generation, first.generation);
  engine.destroy();
  engine.cancel();
});

test('delta and tab updates transfer only changed arrays and preserve the cached previews', async () => {
  const { engine, workers } = harness();
  const session = new EngineSession();
  const settings = { ...defaultSettings(), pointCount: 8193 };
  const options = { ...defaultExportSettings(), format: 'binary' as const };
  const initial = engine.update(settings, options);
  const original = deliver(workers[0]!, session);
  const first = await initial;
  const preserved = structuredClone(first.generation);

  settings.delta = true;
  const toggled = engine.update(settings, options);
  const delta = deliver(workers[0]!, session, original.state);
  const second = await toggled;
  assert.equal(delta.buffers.length, 2, 'one changed array and the exported bytes');
  assert.equal(delta.response.patch?.changes.values?.byteLength, settings.pointCount * 4);
  assert.equal(second.generation.absoluteValues, first.generation.absoluteValues);
  assert.equal(second.generation.pattern1Values, first.generation.pattern1Values);
  assert.deepEqual(second.generation, new EngineSession().run(settings, options).generation);
  settings.activePattern = 1;
  const switched = engine.update(settings, options);
  const tab = deliver(workers[0]!, session, delta.state);
  const third = await switched;
  assert.equal(tab.buffers.length, 2, 'only a new delta and the exported bytes');
  assert.equal(third.generation.absoluteValues, first.generation.pattern2Values);
  assert.deepEqual(third.generation, new EngineSession().run(settings, options).generation);
  settings.delta = false;
  const off = engine.update(settings, options);
  const restored = deliver(workers[0]!, session, tab.state);
  assert.equal(restored.generationBytes, 0);
  assert.equal((await off).generation.values, first.generation.pattern2Values);
  assert.equal(third.generation.pattern2Values, first.generation.pattern2Values);
  assert.deepEqual(first.generation, preserved);
  engine.destroy();
});

test('refuse a stale incremental reply and recover with a full generation', async () => {
  const { engine, workers } = harness();
  const session = new EngineSession();
  const settings = defaultSettings();
  const options = defaultExportSettings();
  const initial = engine.update(settings, options);
  const original = deliver(workers[0]!, session);
  await initial;
  settings.delta = true;
  const pending = engine.update(settings, options);
  const reply = prepareEngineResponse(2, session.run(settings, options), original.state).response;
  assert.ok(reply.patch);
  reply.patch.baseId++;
  workers[0]!.send(reply);
  await assert.rejects(pending, /stale generation/);
  assert.ok(workers[0]!.terminated);
  const retry = engine.update(settings, options);
  const recovered = deliver(workers[1]!, new EngineSession());
  assert.deepEqual((await retry).generation, recovered.snapshot.generation);
  engine.destroy();
});

test('delta patches cannot silently reuse the preceding absolute graph', async () => {
  const { engine, workers } = harness();
  const options = defaultExportSettings();
  const settings = defaultSettings();
  const session = new EngineSession();
  const first = engine.update(settings, options);
  const original = deliver(workers[0]!, session);
  await first;
  settings.delta = true;
  const next = engine.update(settings, options);
  const reply = prepareEngineResponse(2, session.run(settings, options), original.state).response;
  assert.ok(reply.patch);
  delete reply.patch.changes.values;
  workers[0]!.send(reply);
  await assert.rejects(next, /Incomplete generation update: values/);
  assert.ok(workers[0]!.terminated);
  engine.destroy();
});

test('a silent worker gets a single fresh attempt, with a new request ID', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { engine, workers } = harness();
  const request = engine.update(defaultSettings(), defaultExportSettings());
  t.mock.timers.tick(60_000);
  assert.ok(workers[0]!.terminated);
  assert.equal(workers[1]!.messages[0]!.id, 2);
  workers[0]!.send(success(1));
  workers[1]!.send(success(2));
  assert.deepEqual(await request, dummySnapshot);
  t.mock.timers.tick(120_000);
  assert.equal(workers[1]!.terminated, false);
  engine.destroy();
});

test('a preview can be superseded during retry without shortening a subsequent full export', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { engine, workers } = harness();
  const rejected = assert.rejects(engine.update(defaultSettings(), defaultExportSettings(), true), {
    name: 'AbortError',
  });
  t.mock.timers.tick(60_000);
  assert.equal(workers.length, 2);
  engine.supersedePreview();
  t.mock.timers.tick(2_000);
  await rejected;
  assert.ok(workers.every(worker => worker.terminated));
  const file = engine.update(defaultSettings(), defaultExportSettings());
  engine.supersedePreview();
  t.mock.timers.tick(2_001);
  assert.equal(workers.length, 3);
  assert.equal(workers[2]!.terminated, false);
  workers[1]!.send(success(2));
  workers[2]!.send(success(3));
  assert.deepEqual(await file, dummySnapshot);
  engine.destroy();
});

test('two silent attempts fail with a recoverable error and cancellation disarms the watchdog', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { engine, workers } = harness();
  const rejected = assert.rejects(engine.update(defaultSettings(), defaultExportSettings()), {
    name: 'EngineWorkerError',
    message: /timed out/,
  });
  t.mock.timers.tick(60_000);
  t.mock.timers.tick(60_000);
  await rejected;
  assert.ok(workers.every(w => w.terminated));
  const cancelled = assert.rejects(engine.update(defaultSettings(), defaultExportSettings()), {
    name: 'AbortError',
  });
  engine.cancel();
  t.mock.timers.tick(120_000);
  await cancelled;
  assert.equal(workers.length, 3);
  engine.destroy();
});
