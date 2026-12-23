import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultSettings } from '../src/lib/core';
import { createEngine, type WorkerPort } from '../src/lib/engine';
import { EngineWorkerError } from '../src/lib/engine-errors';
import type { WorkerInput } from '../src/lib/engine-protocol';
import { EngineSession, type EngineRequest, type EngineResponse } from '../src/lib/engine-task';
import { prepareEngineResponse } from '../src/lib/engine-transport';
import { defaultExportSettings, exportFormats } from '../src/lib/export';

class ControlledWorker implements WorkerPort {
  onmessage: WorkerPort['onmessage'] = null;
  onerror: WorkerPort['onerror'] = null;
  onmessageerror: WorkerPort['onmessageerror'] = null;
  messages: EngineRequest[] = [];
  terminated = false;
  sendFailure: Error | undefined;

  postMessage(message: EngineRequest) {
    if (this.sendFailure) throw this.sendFailure;
    this.messages.push(message);
  }

  terminate() {
    this.terminated = true;
  }
  send(data: unknown) {
    this.onmessage?.({ data } as MessageEvent<EngineResponse>);
  }
}

const settings = { ...defaultSettings(), pointCount: 4 };
const options = defaultExportSettings();
const snapshot = new EngineSession().run(settings, options);

test('cancel interrupts a large binary preview before accepting the waveform', async t => {
  const worker = new ControlledWorker();
  const engine = createEngine(() => worker);
  const large = { ...settings, pointCount: 50000, mix: true, delta: true };
  const binary = { ...options, format: 'binary' as const, elementType: 'int32' as const };
  const pending = engine.update(large, binary, true);
  const reply = prepareEngineResponse(1, new EngineSession().run(large, binary, true)).response;
  let time = 0;
  const clock = t.mock.method(performance, 'now', () => (time += 10));
  worker.send(reply);
  clock.mock.restore();
  engine.cancel();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.ok(worker.terminated);
  engine.destroy();
});

test('a newer edit cancels a yielded validation and ignores duplicate replies', async t => {
  const first = new ControlledWorker();
  const second = new ControlledWorker();
  const engine = createEngine(() => (first.terminated ? second : first));
  // This table yields during source comparison but fits in a single sample block.
  const large = { ...settings, pointCount: 12000 };
  const reply = prepareEngineResponse(1, new EngineSession().run(large, options)).response;
  const pending = engine.update(large, options);
  let time = 0;
  const clock = t.mock.method(performance, 'now', () => (time += 10));
  first.send(reply);
  first.send({ ...reply, ok: false, error: 'duplicate' });
  clock.mock.restore();
  const next = engine.update(settings, options);
  await assert.rejects(pending, { name: 'AbortError' });
  assert.ok(first.terminated);
  await new Promise(resolve => setTimeout(resolve, 10));
  second.send(prepareEngineResponse(2, snapshot).response);
  assert.deepEqual((await next).exported.bytes, snapshot.exported.bytes);
  engine.destroy();
});

test('a new or substituted array is validated even when it arrives with a delta-only update', async () => {
  for (const field of ['pattern1Values', 'pattern2Values', 'absoluteValues', 'values'] as const) {
    const worker = new ControlledWorker();
    const engine = createEngine(() => worker);
    const session = new EngineSession();
    const first = engine.update(settings, options);
    const initial = prepareEngineResponse(1, session.run(settings, options));
    worker.send(initial.response);
    await first;
    const delta = { ...settings, delta: true };
    const pending = engine.update(delta, options);
    const next = session.run(delta, options);
    const reply = prepareEngineResponse(2, next, initial.state).response;
    const invalid = next.generation[field].slice();
    invalid[1] = field === 'pattern2Values' ? 1000 : invalid[1] === 0 ? 1 : 0;
    reply.patch!.changes[field] = invalid;
    worker.send(reply);
    await assert.rejects(pending, EngineWorkerError);
    assert.ok(worker.terminated);
    engine.destroy();
  }
});

test('malformed files and metadata are rejected before the next request can use the bad delivery', async () => {
  const format = { ...options, format: 'binary' as const };
  const request = { ...settings, pointCount: 256 };
  const prepared = prepareEngineResponse(1, new EngineSession().run(request, format)).response;
  type Snapshot = typeof prepared.snapshot;
  const mutations: Record<string, (s: Snapshot) => void> = {
    truncated: s => {
      s.exported.bytes = s.exported.bytes.slice(0, 1);
      s.fileBytes = 1;
    },
    missing: s => {
      Reflect.deleteProperty(s.exported, 'bytes');
    },
    absentPreview: s => {
      Reflect.deleteProperty(s, 'previewText');
    },
    changed: s => {
      s.exported.bytes[20] = 127;
    },
    type: s => {
      s.exported.actualElementType = 'int32';
    },
    mime: s => {
      s.exported.mimeType = 'text/plain';
    },
    extension: s => {
      s.exported.fileExtension = '.csv';
    },
    kind: s => {
      s.exported.isBinary = false;
    },
    count: s => {
      s.previewSampleCount = 0;
    },
    limited: s => {
      s.previewLimited = true;
    },
    delayed: s => {
      s.deferred = true;
    },
    statistics: s => {
      s.min = -1;
    },
    runtime: s => {
      s.computeMs = NaN;
    },
    waveform: s => {
      s.generation!.pattern2Values[1] = 1000;
    },
    anchor: s => {
      s.generation!.startValue = 999;
    },
    values: s => {
      s.generation!.values = new Int32Array(256).fill(255);
    },
  };
  for (const [name, mutate] of Object.entries(mutations)) {
    const workers: ControlledWorker[] = [];
    const engine = createEngine(() => {
      const w = new ControlledWorker();
      workers.push(w);
      return w;
    });
    const invalid = structuredClone(prepared);
    mutate(invalid.snapshot);
    const pending = engine.update(request, format);
    workers[0]!.send(invalid);
    await assert.rejects(pending, EngineWorkerError, name);
    assert.ok(workers[0]!.terminated, name);
    const recovered = engine.update(request, format);
    workers[1]!.send({ ...prepared, id: 2 });
    assert.equal((await recovered).exported.bytes.length, 256);
    engine.destroy();
  }
});

test('incomplete text, substituted source and unexpected deferred bytes never enable export', async () => {
  for (const [pointCount, previewOnly] of [
    [4, false],
    [8193, false],
    [8193, true],
  ] as const) {
    const request = { ...settings, pointCount };
    const w = new ControlledWorker();
    const engine = createEngine(() => w);
    const pending = engine.update(request, options, previewOnly);
    const response = prepareEngineResponse(1, new EngineSession().run(request, options, previewOnly)).response;
    const s = response.snapshot;
    if (previewOnly) {
      s.exported.bytes = new Uint8Array(1);
      s.fileBytes = 1;
    } else if (pointCount === 4) s.previewText = 'unrelated source\n';
    else {
      s.exported.bytes = s.exported.bytes.slice(0, -1);
      s.fileBytes--;
    }
    w.send(response);
    await assert.rejects(pending, EngineWorkerError);
    engine.destroy();
  }
});

test('the real worker accepts every supported format, full and deferred, with all binary widths', async () => {
  const { worker, deliver } = await workerScript();
  const engine = createEngine(() => worker);
  const request = { ...settings, pointCount: 8200, minimum: -128, maximum: 127 };
  for (const { id: format } of exportFormats)
    for (const previewOnly of [true, false]) {
      const pending = engine.update(request, { ...options, format }, previewOnly);
      deliver();
      const result = await pending;
      assert.equal(result.deferred, previewOnly);
    }
  for (const elementType of ['int8', 'int16', 'int32'] as const) {
    const pending = engine.update(request, { ...options, format: 'binary', elementType });
    deliver();
    assert.equal((await pending).exported.actualElementType, elementType);
  }
  engine.destroy();
});

for (const failure of ['factory', 'postMessage', 'error', 'messageerror', 'invalid-response'] as const) {
  test(`${failure} failure permits an unchanged-settings retry on a fresh worker and ignores old events`, async () => {
    let attempts = 0;
    const workers: ControlledWorker[] = [];
    const original = new Error('Transient worker failure.');
    const engine = createEngine(() => {
      attempts++;
      if (failure === 'factory' && attempts === 1) throw original;
      const worker = new ControlledWorker();
      if (failure === 'postMessage' && attempts === 1) worker.sendFailure = original;
      workers.push(worker);
      return worker;
    });

    const failed = engine.update(settings, options);
    const rejected = assert.rejects(failed, (error: unknown) => {
      assert.ok(error instanceof EngineWorkerError);
      if (failure === 'factory' || failure === 'postMessage') assert.equal(error.cause, original);
      return true;
    });
    const old = workers[0];
    if (failure === 'error') old!.onerror?.({} as ErrorEvent);
    else if (failure === 'messageerror') old!.onmessageerror?.({} as MessageEvent);
    else if (failure === 'invalid-response') old!.send({ id: 1, ok: false, error: null });
    await rejected;
    if (old) assert.equal(old.terminated, true);

    const retry = engine.update(settings, options);
    const current = workers.at(-1)!;
    assert.equal(attempts, 2);
    assert.notEqual(current, old);
    const id = current.messages.at(-1)!.id;
    if (old) {
      // Even a reply carrying the new request ID must not reach its replacement.
      old.send({ id, ok: true, generationId: 1, snapshot: { ...snapshot, generation: null } });
      old.onerror?.({} as ErrorEvent);
      old.onmessageerror?.({} as MessageEvent);
    }
    assert.equal(current.terminated, false);
    current.send({ id, ok: true, generationId: 1, snapshot });
    const result = await retry;
    assert.deepEqual(result.generation.values, snapshot.generation.values);
    assert.deepEqual(result.exported, snapshot.exported);
    engine.destroy();
  });
}

test('malformed response IDs reject with a retryable failure instead of leaving the calculation pending', async () => {
  for (const id of [NaN, Infinity, 1.5, 0]) {
    const workers: ControlledWorker[] = [];
    const engine = createEngine(() => {
      const worker = new ControlledWorker();
      workers.push(worker);
      return worker;
    });
    const pending = engine.update(settings, options);
    workers[0]!.send({ id, ok: true, generationId: 1, snapshot });
    await assert.rejects(pending, EngineWorkerError, `invalid ID ${id}`);
    assert.equal(workers[0]!.terminated, true);
    const recovered = engine.update(settings, options);
    workers[1]!.send({ id: 2, ok: true, generationId: 1, snapshot });
    assert.deepEqual((await recovered).generation, snapshot.generation);
    engine.destroy();
  }
});

let workerModuleId = 0;

/** Run the actual worker entry point with controlled delivery and real transfers. */
async function workerScript() {
  const worker = new ControlledWorker();
  const replies: EngineResponse[] = [];
  const scope: {
    onmessage: ((event: MessageEvent<WorkerInput>) => void) | null;
    postMessage(data: EngineResponse, transfer?: Transferable[]): void;
  } = {
    onmessage: null,
    postMessage(data, transfer = []) {
      const delivered = structuredClone(data, { transfer });
      replies.push(delivered);
      worker.send(delivered);
    },
  };
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'self');
  Object.defineProperty(globalThis, 'self', { configurable: true, value: scope });
  try {
    await import(new URL(`../src/lib/engine.worker.ts?recovery=${workerModuleId++}`, import.meta.url).href);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'self', previous);
    else Reflect.deleteProperty(globalThis, 'self');
  }
  assert.equal(typeof scope.onmessage, 'function');
  return {
    worker,
    releaseMixer() {
      const count = replies.length;
      scope.onmessage!({ data: 'releaseMixer' } as MessageEvent<WorkerInput>);
      assert.equal(replies.length, count);
    },
    deliver() {
      scope.onmessage!({ data: structuredClone(worker.messages.at(-1)!) } as MessageEvent<EngineRequest>);
      return replies.at(-1)!;
    },
  };
}

function rejectsAsInputError(promise: Promise<unknown>) {
  return assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.ok(!(error instanceof EngineWorkerError), 'input/export rejections must not offer worker retry');
    return true;
  });
}

test('a rejected export retains the paired generation caches and recovers without retransferring arrays', async () => {
  const { worker, deliver, releaseMixer } = await workerScript();
  releaseMixer();
  const engine = createEngine(() => worker);
  const signed = { ...settings, pointCount: 10000, minimum: -100, maximum: 100 };
  const initial = engine.update(signed, options);
  const firstReply = deliver();
  assert.equal(firstReply.ok, true);
  const first = await initial;
  releaseMixer();

  const rejected = rejectsAsInputError(engine.update(signed, { ...options, elementType: 'uint8' }));
  assert.equal(deliver().ok, false);
  await rejected;
  assert.equal(worker.terminated, false);

  const corrected = engine.update(signed, options);
  const nextReply = deliver();
  assert.ok(nextReply.ok);
  assert.equal(nextReply.generationId, 1);
  assert.equal(nextReply.snapshot.generation, null, 'no waveform arrays are copied or transferred again');
  const next = await corrected;
  assert.equal(next.generation, first.generation);
  assert.equal(next.generation.values.byteLength * 4, 160000);
  assert.deepEqual(next.exported, first.exported);
  engine.destroy();
});

test('a failed export after numerical edits preserves transport ordering and then delivers the changed generation', async () => {
  const { worker, deliver } = await workerScript();
  const engine = createEngine(() => worker);
  const initial = engine.update(settings, options);
  deliver();
  const first = await initial;
  const changed = { ...settings, pointCount: 5, minimum: -100, maximum: 100 };
  const rejected = rejectsAsInputError(engine.update(changed, { ...options, elementType: 'uint8' }));
  assert.equal(deliver().ok, false);
  await rejected;

  const corrected = engine.update(changed, options);
  const reply = deliver();
  assert.ok(reply.ok);
  assert.equal(reply.generationId, 2);
  assert.ok(reply.snapshot.generation, 'changed numerical settings require complete new arrays');
  const next = await corrected;
  assert.notEqual(next.generation, first.generation);
  assert.deepEqual(next.generation, new EngineSession().run(changed, options).generation);

  const formatChange = engine.update(changed, { ...options, format: 'csv' });
  const formatReply = deliver();
  assert.ok(formatReply.ok);
  assert.equal(formatReply.generationId, 2);
  assert.equal(formatReply.snapshot.generation, null);
  assert.equal((await formatChange).generation, next.generation);
  engine.destroy();
});

test('a validation rejection retains an earlier generation, while an initial rejection cannot create one', async () => {
  const { worker, deliver } = await workerScript();
  const engine = createEngine(() => worker);
  const invalid = { ...settings, pointCount: NaN };
  const initialRejection = rejectsAsInputError(engine.update(invalid, options));
  assert.equal(deliver().ok, false);
  await initialRejection;
  const initial = engine.update(settings, options);
  const firstReply = deliver();
  assert.ok(firstReply.ok);
  assert.equal(firstReply.generationId, 1);
  assert.ok(firstReply.snapshot.generation);
  const first = await initial;

  const laterRejection = rejectsAsInputError(engine.update(invalid, options));
  assert.equal(deliver().ok, false);
  await laterRejection;
  const recovered = engine.update(settings, options);
  const reply = deliver();
  assert.ok(reply.ok);
  assert.equal(reply.generationId, 1);
  assert.equal(reply.snapshot.generation, null);
  assert.equal((await recovered).generation, first.generation);
  engine.destroy();
});

test('an error reply cannot allow a missing first generation to be reused', async () => {
  const workers: ControlledWorker[] = [];
  const engine = createEngine(() => {
    const worker = new ControlledWorker();
    workers.push(worker);
    return worker;
  });
  const invalid = engine.update(settings, options);
  workers[0]!.send({ id: 1, ok: false, error: 'Invalid export options.' });
  await rejectsAsInputError(invalid);
  const mismatched = engine.update(settings, options);
  workers[0]!.send({ id: 2, ok: true, generationId: 1, snapshot: { ...snapshot, generation: null } });
  await assert.rejects(mismatched, EngineWorkerError);
  assert.equal(workers[0]!.terminated, true);
  const corrected = engine.update(settings, options);
  workers[1]!.send({ id: 3, ok: true, generationId: 1, snapshot });
  assert.deepEqual((await corrected).generation, snapshot.generation);
  engine.destroy();
});
