import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { clientScript, effect_root, flush } from './svelte-harness';
import type { FormDraft } from '../src/components/form-state';
import type { CompletedCalculation } from '../src/components/result-state';
import type { EngineSnapshot, EngineRequest, EngineResponse } from '../src/lib/engine-task';
import { EngineSession } from '../src/lib/engine-task';
import { ExportRangeError } from '../src/lib/engine-errors';
import { prepareEngineResponse, type GenerationTransferState } from '../src/lib/engine-transport';
import type { WorkerPort } from '../src/lib/engine';
import type { WorkerInput } from '../src/lib/engine-protocol';
import type { ExportSettings } from '../src/lib/export';

interface AppState {
  previews: { pattern1Values?: Int32Array; pattern2Values?: Int32Array };
  form: FormDraft;
  pending: boolean;
  working: boolean;
  canExport: boolean;
  errorMessage: string;
  completed: CompletedCalculation | null;
  result: EngineSnapshot | null;
  exportResult: EngineSnapshot | null;
  canRetry: boolean;
  copying: boolean;
  actionMessage: string;
}

interface AppScript {
  testInput(type: string): void;
  testRead(): AppState;
  testEditForm(changes: Partial<FormDraft>): void;
  testEditExport(changes: Partial<ExportSettings>): void;
  testEditPattern(index: 0 | 1, changes: Partial<FormDraft['pattern1']>): void;
  testRetry(): void;
  testReset(): void;
  testCopy(): Promise<void>;
}

const componentUrl = new URL('../src/App.svelte', import.meta.url);
const AppLogic = await clientScript<AppScript>(
  componentUrl,
  `
  export function testInput(type:string) { calculation.noteInput({target:{type}} as unknown as Event); }
  export function testRead() {
    return { form, ...calculation };
  }
  export function testEditForm(changes: Partial<typeof form>) { Object.assign(form, changes); }
  export function testEditExport(changes: Partial<typeof exportSettings>) { Object.assign(exportSettings, changes); }
  export function testEditPattern(index: 0 | 1, changes: Partial<typeof form.pattern1>) {
    Object.assign(index === 0 ? form.pattern1 : form.pattern2, changes);
  }
  export function testRetry() { calculation.retry(); }
  export function testReset() { reset(); }
  export function testCopy() { return calculation.copy(); }
`,
);

class ControlledWorker implements WorkerPort {
  onmessage: WorkerPort['onmessage'] = null;
  onerror: WorkerPort['onerror'] = null;
  onmessageerror: WorkerPort['onmessageerror'] = null;
  messages: EngineRequest[] = [];
  replies: EngineResponse[] = [];
  terminated = false;
  private session = new EngineSession();
  private transferred: GenerationTransferState | undefined;

  releases = 0;
  postMessage(message: WorkerInput) {
    if (message === 'releaseMixer') {
      this.releases++;
      return this.session.releaseMixer();
    }
    this.messages.push(structuredClone(message));
  }
  terminate() {
    this.terminated = true;
  }

  respond() {
    const request = this.messages.at(-1)!;
    let response: EngineResponse;
    try {
      const snapshot = this.session.run(request.settings, request.exportSettings, request.previewOnly);
      const prepared = prepareEngineResponse(request.id, snapshot, this.transferred);
      response = structuredClone(prepared.response, { transfer: prepared.transfer });
      this.transferred = prepared.state;
    } catch (error) {
      response = {
        id: request.id,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
        kind: error instanceof ExportRangeError ? 'export' : undefined,
      };
    }
    this.replies.push(response);
    this.onmessage?.({ data: response } as MessageEvent<EngineResponse>);
    return response;
  }
}

function mount(context: TestContext) {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const workers: ControlledWorker[] = [];
  const previousWorker = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  Object.defineProperty(globalThis, 'Worker', {
    configurable: true,
    value: class extends ControlledWorker {
      constructor() {
        super();
        workers.push(this);
      }
    },
  });
  let app!: AppScript;
  const stop = effect_root(() => {
    app = AppLogic(undefined, {});
  });
  flush();
  let destroyed = false;
  function unmount() {
    if (destroyed) return;
    destroyed = true;
    stop();
    flush();
  }
  context.after(() => {
    unmount();
    if (previousWorker) Object.defineProperty(globalThis, 'Worker', previousWorker);
    else Reflect.deleteProperty(globalThis, 'Worker');
    context.mock.timers.reset();
  });
  return {
    app,
    workers,
    unmount,
    editForm(changes: Partial<FormDraft>) {
      app.testEditForm(changes);
      flush();
    },
    editExport(changes: Partial<ExportSettings>) {
      app.testEditExport(changes);
      flush();
    },
    editPattern(index: 0 | 1, changes: Partial<FormDraft['pattern1']>) {
      app.testEditPattern(index, changes);
      flush();
    },
    retry() {
      app.testRetry();
      flush();
    },
    reset() {
      app.testReset();
      flush();
    },
    tick(milliseconds: number) {
      context.mock.timers.tick(milliseconds);
      flush();
    },
    async settle() {
      await Promise.resolve();
      flush();
    },
  };
}

async function completeInitial(view: ReturnType<typeof mount>) {
  view.tick(120);
  view.workers.at(-1)!.respond();
  await view.settle();
  assert.equal(view.app.testRead().canExport, true);
  return view.app.testRead().completed!;
}

test('a retained drawing cannot supply statistics, export metadata or clipboard data after a waveform edit', async context => {
  const view = mount(context);
  const first = await completeInitial(view);
  const worker = view.workers[0]!;
  for (const phaseShift of ['12', '27', '38']) {
    view.editPattern(0, { phaseShift });
    const state = view.app.testRead();
    assert.equal(state.working, true);
    assert.equal(state.completed, first);
    assert.equal(state.result, null);
    assert.equal(state.exportResult, null);
    assert.equal(state.canExport, false);
    assert.equal(state.previews.pattern1Values, undefined);
    assert.equal(state.previews.pattern2Values, first.snapshot.generation.pattern2Values);
    await view.app.testCopy();
    assert.equal(view.app.testRead().copying, false);
  }
  assert.equal(worker.messages.length, 1);
  view.tick(120);
  worker.respond();
  await view.settle();
  const ready = view.app.testRead();
  assert.equal(ready.canExport, true);
  assert.equal(ready.result, ready.exportResult);
  assert.notDeepEqual(ready.result!.generation.values, first.snapshot.generation.values);
});

test('a range edit runs on the next tick for small tables while typing in its companion field still waits', async context => {
  const view = mount(context);
  await completeInitial(view);
  const worker = view.workers[0]!;
  view.app.testInput('range');
  view.editPattern(0, { phaseShift: '1' });
  view.tick(0);
  assert.equal(worker.messages.length, 2);
  worker.respond();
  await view.settle();
  view.app.testInput('text');
  view.editPattern(0, { phaseShift: '15' });
  view.tick(119);
  assert.equal(worker.messages.length, 2);
  view.tick(1);
  assert.equal(worker.messages.length, 3);
  assert.equal(worker.messages.at(-1)!.settings.pattern1.phaseShift, 15);
});

test('a drag batches intermediate levels and blocks export until the final preview arrives', async context => {
  // Keep validation in one time slice while the debounce clock advances manually.
  context.mock.method(performance, 'now', () => 0);
  const view = mount(context);
  view.editForm({ pointCount: '8193', mix: true });
  await completeInitial(view);
  const worker = view.workers[0]!;
  for (let gainA = 1; gainA <= 30; gainA++) {
    view.editForm({ gainA });
    view.tick(23);
    assert.equal(view.app.testRead().canExport, false);
    assert.equal(worker.messages.length, 1);
  }
  view.tick(1);
  assert.equal(worker.messages.length, 2);
  assert.equal(worker.messages.at(-1)!.settings.gainA, 30);
  worker.respond();
  await view.settle();
  assert.equal(view.app.testRead().canExport, true);
});

test('a busy slider keeps only its newest preview and reuses the accepted worker buffers', async context => {
  const view = mount(context);
  view.editForm({ mix: true });
  const first = await completeInitial(view);
  const worker = view.workers[0]!;
  for (let gainA = 1; gainA <= 25; gainA++) {
    view.app.testInput('range');
    view.editForm({ gainA });
    view.tick(16);
    assert.equal(view.app.testRead().canExport, false);
    assert.equal(worker.messages.length, 2);
  }
  assert.equal(worker.terminated, false);
  assert.equal(worker.messages.at(-1)!.settings.gainA, 1);
  worker.respond();
  await view.settle();
  assert.equal(view.app.testRead().completed, first);
  assert.equal(view.app.testRead().result, null);
  assert.equal(worker.messages.length, 3);
  assert.equal(worker.messages.at(-1)!.settings.gainA, 25);
  const reply = worker.respond();
  assert.ok(reply.ok && reply.patch);
  await view.settle();
  assert.equal(view.workers.length, 1);
  assert.equal(view.app.testRead().canExport, true);
  const task = worker.messages.at(-1)!;
  const expected = new EngineSession().run(task.settings, task.exportSettings);
  assert.deepEqual(view.app.testRead().result!.generation, expected.generation);
  assert.deepEqual(view.app.testRead().exportResult!.exported.bytes, expected.exported.bytes);
});

test('a stalled preview yields to the latest slider value without retrying obsolete work', async context => {
  const view = mount(context);
  await completeInitial(view);
  const old = view.workers[0]!;
  view.app.testInput('range');
  view.editPattern(0, { phaseShift: '5' });
  view.tick(1);
  view.editPattern(0, { phaseShift: '15' });
  view.tick(1_500);
  view.editPattern(0, { phaseShift: '25' });
  view.tick(499);
  assert.equal(old.terminated, false);
  assert.equal(view.app.testRead().canExport, false);
  view.tick(1);
  await view.settle();
  assert.equal(old.terminated, true);
  assert.equal(view.workers.length, 2);
  const next = view.workers[1]!;
  assert.deepEqual(
    next.messages.map(m => m.settings.pattern1.phaseShift),
    [25],
  );
  old.respond();
  await view.settle();
  assert.equal(view.app.testRead().canExport, false);
  next.respond();
  await view.settle();
  view.tick(120_000);
  assert.equal(view.workers.length, 2);
  assert.equal(view.app.testRead().errorMessage, '');
  assert.equal(view.app.testRead().canExport, true);
});

test('obsolete slider failures drain the queue but cannot overwrite feedback', async context => {
  const view = mount(context);
  await completeInitial(view);
  const worker = view.workers[0]!;
  view.app.testInput('range');
  for (const phaseShift of ['5', '15', '25']) {
    view.editPattern(0, { phaseShift });
    view.tick(30);
  }
  const id = worker.messages.at(-1)!.id;
  worker.onmessage?.({ data: { id, ok: false, error: 'obsolete' } } as MessageEvent<EngineResponse>);
  await view.settle();
  assert.equal(view.app.testRead().errorMessage, '');
  assert.equal(worker.messages.at(-1)!.settings.pattern1.phaseShift, 25);
  worker.respond();
  await view.settle();
  assert.equal(view.app.testRead().canExport, true);
});

for (const action of ['invalid', 'unmount', 'typing'] as const) {
  test(action + ' discards a queued slider preview', async context => {
    const view = mount(context);
    await completeInitial(view);
    const worker = view.workers[0]!;
    view.app.testInput('range');
    for (const phaseShift of ['15', '20']) {
      view.editPattern(0, { phaseShift });
      view.tick(30);
    }
    assert.equal(worker.messages.length, 2);
    if (action === 'unmount') view.unmount();
    else {
      view.app.testInput('text');
      view.editForm({ pointCount: action === 'invalid' ? '' : '4' });
    }
    assert.equal(worker.terminated, true);
    worker.respond();
    await view.settle();
    view.tick(150);
    assert.equal(worker.messages.length, 2);
    assert.equal(view.workers.length, action === 'typing' ? 2 : 1);
    if (action === 'typing') assert.equal(view.workers[1]!.messages[0]!.settings.pointCount, 4);
  });
}

test('equivalent mixes retain a pending job and a ready export while controls stay editable', async context => {
  const view = mount(context);
  view.editPattern(1, { patternId: 'SinusLo' });
  view.editForm({ mix: true });
  view.tick(120);
  const worker = view.workers[0]!;
  view.editForm({ mixMode: 'minimum' });
  view.tick(150);
  assert.equal(worker.terminated, false);
  assert.equal(worker.messages.length, 1);
  worker.respond();
  await view.settle();
  const ready = view.app.testRead().completed;
  for (const mixMode of ['maximum', 'crossfade', 'average'] as const) {
    view.editForm({ mixMode });
    view.tick(150);
    const state = view.app.testRead();
    assert.equal(state.form.mixMode, mixMode);
    assert.equal(state.canExport, true);
    assert.equal(state.completed, ready);
    assert.equal(worker.messages.length, 1);
  }
  view.editForm({ mixMode: 'maximum', gainB: 54 });
  assert.equal(view.app.testRead().canExport, false);
  view.tick(150);
  assert.equal(worker.messages.length, 2);
  assert.equal(worker.messages[1]!.settings.mixMode, 'maximum');
  assert.equal(worker.messages[1]!.settings.gainB, 54);
  worker.respond();
  await view.settle();
  assert.equal(view.app.testRead().canExport, true);
});

test('switching off at either crossfade stop frees the mixer without recalculating the selected output', async context => {
  const view = mount(context);
  await completeInitial(view);
  const worker = view.workers[0]!;
  for (const activePattern of [0, 1] as const) {
    view.editForm({ mix: true, mixMode: 'crossfade', crossfade: 50, activePattern });
    await completeInitial(view);
    view.editForm({ crossfade: activePattern * 100 });
    const before = await completeInitial(view);
    const requests = worker.messages.length;
    view.editForm({ mix: false });
    view.tick(150);
    assert.equal(worker.releases, activePattern + 1);
    assert.equal(worker.messages.length, requests);
    assert.equal(view.app.testRead().completed, before);
    assert.equal(view.app.testRead().canExport, true);
    assert.equal(worker.terminated, false);
  }
});

test('an in-flight export may finish during the next debounce while obsolete output stays unavailable', async context => {
  const view = mount(context);
  const initial = await completeInitial(view);
  const worker = view.workers[0]!;
  view.editExport({ format: 'csv' });
  view.tick(120);
  view.editExport({ format: 'binary' });
  assert.equal(worker.terminated, false);
  assert.equal(view.app.testRead().canExport, false);
  assert.equal(view.app.testRead().result!.generation, initial.snapshot.generation);
  worker.respond();
  await view.settle();
  assert.equal(view.app.testRead().completed, initial, 'the late CSV must not replace the visible request');
  assert.equal(view.app.testRead().exportResult, null);
  view.tick(120);
  const reply = worker.respond();
  await view.settle();
  assert.equal(view.workers.length, 1);
  assert.ok(reply.ok);
  assert.equal(reply.snapshot.generation, null);
  assert.equal(view.app.testRead().result!.generation, initial.snapshot.generation);
  assert.equal(view.app.testRead().exportResult!.exported.isBinary, true);
  assert.equal(view.app.testRead().canExport, true);
});

test('the first generation can finish during an export change and is reused by the matching request', async context => {
  const view = mount(context);
  view.tick(120);
  const worker = view.workers[0]!;
  view.editExport({ format: 'csv' });
  assert.equal(worker.terminated, false);
  const firstReply = worker.respond();
  assert.ok(firstReply.ok && firstReply.snapshot.generation);
  await view.settle();
  assert.equal(view.app.testRead().completed, null, 'the original export is not the requested format');
  assert.equal(view.app.testRead().canExport, false);
  view.tick(120);
  const nextReply = worker.respond();
  await view.settle();
  assert.ok(nextReply.ok);
  assert.equal(nextReply.snapshot.generation, null);
  assert.equal(view.workers.length, 1);
  assert.equal(view.app.testRead().result!.generation, firstReply.snapshot.generation);
  assert.equal(view.app.testRead().exportResult!.exported.fileExtension, '.csv');
  assert.equal(view.app.testRead().canExport, true);
});

test('same-generation grace ends at the existing debounce deadline if work is still unfinished', async context => {
  const view = mount(context);
  await completeInitial(view);
  const old = view.workers[0]!;
  view.editExport({ format: 'csv' });
  view.tick(120);
  view.editExport({ format: 'binary' });
  view.tick(119);
  assert.equal(old.terminated, false);
  assert.equal(view.workers.length, 1);
  view.tick(1);
  assert.equal(old.terminated, true);
  assert.equal(view.workers.length, 2);
  old.respond();
  await view.settle();
  assert.equal(view.app.testRead().canExport, false);
  view.workers[1]!.respond();
  await view.settle();
  assert.equal(view.app.testRead().exportResult!.exported.isBinary, true);
});

test('numerical changes immediately cancel an export that was allowed to finish during debounce', async context => {
  const view = mount(context);
  await completeInitial(view);
  const old = view.workers[0]!;
  view.editExport({ format: 'csv' });
  view.tick(120);
  view.editExport({ format: 'binary' });
  assert.equal(old.terminated, false);
  view.editForm({ pointCount: '4' });
  assert.equal(old.terminated, true);
  assert.equal(view.app.testRead().result, null);
  old.respond();
  await view.settle();
  assert.equal(view.app.testRead().result, null);
  view.tick(120);
  view.workers[1]!.respond();
  await view.settle();
  assert.equal(view.app.testRead().result!.generation.values.length, 4);
  assert.equal(view.app.testRead().exportResult!.exported.isBinary, true);
});

test('invalid input immediately cancels a preserved calculation and clears completed references', async context => {
  const view = mount(context);
  await completeInitial(view);
  const old = view.workers[0]!;
  view.editExport({ format: 'csv' });
  view.tick(120);
  view.editExport({ format: 'binary' });
  view.editForm({ pointCount: '' });
  assert.equal(old.terminated, true);
  assert.equal(view.app.testRead().completed, null);
  assert.equal(view.app.testRead().pending, false);
  old.respond();
  await view.settle();
  assert.equal(view.app.testRead().canExport, false);
  view.tick(120);
  assert.equal(view.workers.length, 1, 'invalid inputs cannot dispatch a queued request');
  view.editForm({ pointCount: '256' });
  view.tick(120);
  view.workers[1]!.respond();
  await view.settle();
  assert.equal(view.app.testRead().canExport, true);
});

test('a late export error during grace cannot replace the newer request or enable its previous export', async context => {
  const view = mount(context);
  const initial = await completeInitial(view);
  const worker = view.workers[0]!;
  view.editExport({ elementType: 'int8' });
  view.tick(120);
  view.editExport({ elementType: 'auto' });
  assert.equal(worker.terminated, false);
  assert.equal(worker.respond().ok, false);
  await view.settle();
  assert.equal(view.app.testRead().errorMessage, '');
  assert.equal(view.app.testRead().pending, true);
  assert.equal(view.app.testRead().canExport, false);
  view.tick(120);
  worker.respond();
  await view.settle();
  assert.equal(view.workers.length, 1);
  assert.equal(view.app.testRead().result!.generation, initial.snapshot.generation);
  assert.equal(view.app.testRead().canExport, true);
});

test('rapid numerical reversion cancels the obsolete generation and preserves export freshness', async context => {
  const view = mount(context);
  const initial = await completeInitial(view);
  view.editForm({ pointCount: '4' });
  view.tick(120);
  const obsolete = view.workers[0]!;
  view.editForm({ pointCount: '256' });
  assert.equal(obsolete.terminated, true);
  assert.equal(view.app.testRead().result!.generation, initial.snapshot.generation);
  assert.equal(view.app.testRead().canExport, false);
  obsolete.respond();
  await view.settle();
  assert.equal(view.app.testRead().completed, initial);
  view.tick(120);
  view.workers[1]!.respond();
  await view.settle();
  assert.equal(view.app.testRead().result!.generation.values.length, 256);
  assert.equal(view.app.testRead().canExport, true);
});

test('equivalent number text and mixed editor tabs do not cancel or reschedule an in-flight request', async context => {
  const view = mount(context);
  view.editForm({ pointCount: '4', mix: true });
  await completeInitial(view);
  const worker = view.workers[0]!;
  view.editExport({ format: 'csv' });
  view.tick(120);
  view.editForm({ pointCount: '4.0', activePattern: 1 });
  assert.equal(worker.terminated, false);
  worker.respond();
  await view.settle();
  assert.equal(view.app.testRead().canExport, true);
  view.tick(120);
  assert.equal(worker.messages.length, 2);
  assert.equal(view.workers.length, 1);
});

test('unmount clears the debounce timer and terminates in-flight work even during same-generation grace', async context => {
  const view = mount(context);
  view.tick(120);
  const worker = view.workers[0]!;
  view.editExport({ format: 'csv' });
  assert.equal(worker.terminated, false);
  view.unmount();
  assert.equal(worker.terminated, true);
  worker.respond();
  await view.settle();
  view.tick(1000);
  assert.equal(worker.messages.length, 1);
  assert.equal(view.workers.length, 1);
});

test('ineffective noise edits preserve in-flight and ready exports while retaining the raw draft', async context => {
  const view = mount(context);
  view.tick(120);
  const worker = view.workers[0]!;
  view.editPattern(0, { randomize: true, randomPercent: '0.0', seed: '00042' });
  view.tick(120);
  assert.equal(worker.terminated, false);
  assert.equal(worker.messages.length, 1, 'zero noise cannot restart an in-flight calculation');
  worker.respond();
  await view.settle();
  const initial = view.app.testRead().completed!;
  assert.equal(view.app.testRead().canExport, true);
  assert.equal(view.app.testRead().form.pattern1.seed, '00042');
  assert.equal(view.app.testRead().form.pattern1.randomPercent, '0.0');
  for (const index of [0, 1] as const) {
    view.editPattern(index, { randomize: true, randomPercent: '0', seed: '-42' });
    view.editPattern(index, { randomize: false, randomPercent: '73', seed: '-2147483648' });
    view.tick(120);
    assert.equal(view.app.testRead().completed, initial);
    assert.equal(view.app.testRead().exportResult, initial.snapshot);
    assert.equal(view.app.testRead().pending, false);
    assert.equal(worker.messages.length, 1, 'ready source and bytes need no new export');
  }
  view.editPattern(0, { randomize: true });
  assert.equal(view.app.testRead().result, null, 'nonzero noise is a numerical change');
  assert.equal(view.app.testRead().canExport, false);
  view.tick(120);
  assert.equal(worker.messages.at(-1)!.settings.pattern1.randomPercent, 73);
  assert.equal(worker.messages.at(-1)!.settings.pattern1.seed, -2147483648);
  worker.respond();
  await view.settle();
  assert.notEqual(view.app.testRead().result!.generation, initial.snapshot.generation);
  assert.equal(view.app.testRead().canExport, true);
});

test('invalid inactive noise fields still clear results and recover through validated cached generation', async context => {
  const view = mount(context);
  const initial = await completeInitial(view);
  const worker = view.workers[0]!;
  for (const [invalid, valid] of [
    [{ seed: 'invalid' }, { seed: '00042' }],
    [{ randomPercent: '101' }, { randomPercent: '73' }],
  ] as const) {
    view.editPattern(0, invalid);
    assert.equal(view.app.testRead().completed, null);
    assert.equal(view.app.testRead().canExport, false);
    assert.equal(view.app.testRead().canRetry, false);
    const requests = worker.messages.length;
    view.tick(120);
    assert.equal(worker.messages.length, requests);
    view.editPattern(0, valid);
    assert.equal(view.app.testRead().canExport, false);
    view.tick(120);
    const response = worker.respond();
    await view.settle();
    assert.ok(response.ok);
    assert.equal(response.snapshot.generation, null);
    assert.equal(view.app.testRead().result!.generation, initial.snapshot.generation);
    assert.equal(view.app.testRead().canExport, true);
  }
  assert.equal(view.app.testRead().form.pattern1.seed, '00042');
  assert.equal(view.app.testRead().form.pattern1.randomPercent, '73');
});

for (const recovery of ['retry', 'reset'] as const) {
  test(`ineffective noise edits retain runtime errors until an explicit ${recovery}`, async context => {
    const view = mount(context);
    view.tick(120);
    const old = view.workers[0]!;
    old.onerror?.({} as ErrorEvent);
    await view.settle();
    const error = view.app.testRead().errorMessage;
    assert.equal(view.app.testRead().canRetry, true);
    view.editPattern(0, { randomize: true, randomPercent: '0.0', seed: '00042' });
    view.tick(120);
    assert.equal(view.app.testRead().errorMessage, error);
    assert.equal(view.app.testRead().canRetry, true);
    assert.equal(view.app.testRead().canExport, false);
    assert.equal(view.workers.length, 1);
    view[recovery]();
    view.tick(120);
    assert.equal(view.workers.length, 2);
    view.workers[1]!.respond();
    await view.settle();
    assert.equal(view.app.testRead().errorMessage, '');
    assert.equal(view.app.testRead().canExport, true);
    assert.equal(view.app.testRead().form.pattern1.seed, recovery === 'retry' ? '00042' : '1');
  });
}

test('a range edit blocked by the export type recovers the new chart but never the fallback file', async context => {
  const view = mount(context);
  view.editExport({ elementType: 'uint8' });
  await completeInitial(view);
  const worker = view.workers[0]!;
  view.editForm({ maximum: '1023' });
  view.tick(120);
  assert.equal(worker.respond().ok, false);
  await view.settle();
  assert.equal(worker.messages.at(-1)?.previewOnly, true);
  assert.equal(view.app.testRead().canExport, false);
  worker.respond();
  await view.settle();
  const state = view.app.testRead();
  assert.equal(state.result?.max, 1023);
  assert.match(state.errorMessage, /UInt8/);
  assert.equal(state.canRetry, false);
  assert.equal(state.exportResult, null);
  assert.equal(state.canExport, false);
  view.editExport({ elementType: 'auto' });
  view.tick(120);
  worker.respond();
  await view.settle();
  assert.equal(view.app.testRead().canExport, true);
  assert.equal(view.app.testRead().result?.generation, state.result!.generation);
});

test('invalid input cancels waveform recovery and late results stay hidden', async context => {
  const view = mount(context);
  view.editExport({ elementType: 'int8' });
  view.tick(120);
  const worker = view.workers[0]!;
  worker.respond();
  await view.settle();
  assert.equal(worker.messages.length, 2);
  view.editForm({ pointCount: '0' });
  worker.respond();
  await view.settle();
  assert.equal(view.app.testRead().result, null);
  assert.equal(view.app.testRead().canExport, false);
});

test('ineffective noise edits cannot clear an export rejection or enable stale source', async context => {
  const view = mount(context);
  const initial = await completeInitial(view);
  const worker = view.workers[0]!;
  view.editExport({ elementType: 'int8' });
  view.tick(120);
  assert.equal(worker.respond().ok, false);
  await view.settle();
  const error = view.app.testRead().errorMessage;
  assert.ok(error);
  view.editPattern(1, { randomize: true, randomPercent: '0', seed: '-42' });
  view.tick(120);
  assert.equal(view.app.testRead().errorMessage, error);
  assert.equal(view.app.testRead().canRetry, false);
  assert.equal(view.app.testRead().canExport, false);
  assert.equal(view.app.testRead().result!.generation, initial.snapshot.generation);
  assert.equal(worker.messages.length, 2);
  view.editExport({ elementType: 'auto' });
  view.tick(120);
  worker.respond();
  await view.settle();
  assert.equal(view.app.testRead().errorMessage, '');
  assert.equal(view.app.testRead().canExport, true);
});

test('ineffective noise edits keep current asynchronous clipboard feedback', async context => {
  const view = mount(context);
  const initial = await completeInitial(view);
  let finish!: () => void;
  let copied = '';
  const replacements = {
    navigator: {
      clipboard: {
        writeText(text: string) {
          copied = text;
          return new Promise<void>(resolve => {
            finish = resolve;
          });
        },
      },
    },
    isSecureContext: true,
  };
  for (const [key, value] of Object.entries(replacements)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    context.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  const pendingCopy = view.app.testCopy();
  assert.equal(view.app.testRead().copying, true);
  view.editPattern(0, { randomize: true, randomPercent: '0', seed: '-42' });
  finish();
  await pendingCopy;
  await view.settle();
  assert.equal(copied, initial.snapshot.exported.text);
  assert.equal(view.app.testRead().actionMessage, '256 values copied to the clipboard.');
  assert.equal(view.app.testRead().copying, false);
  assert.equal(view.app.testRead().canExport, true);
});

test('cycle aliases preserve in-flight and ready noisy calculations while retaining the raw draft', async context => {
  const view = mount(context);
  view.editForm({ minimum: '-255', maximum: '255', mix: true, delta: true });
  view.editPattern(0, {
    patternId: 'DenseFunction',
    phases: '1',
    phaseShift: '-17.125',
    startPercent: '13',
    endPercent: '87',
    randomize: true,
    randomPercent: '37.5',
    seed: '-42',
  });
  view.editPattern(1, {
    patternId: 'MolarTooth',
    phases: '2',
    phaseShift: '45.125',
    startPercent: '83',
    endPercent: '11',
    randomize: true,
    randomPercent: '21',
    seed: '2147483647',
  });
  view.tick(120);
  const worker = view.workers[0]!;
  view.editPattern(0, { phases: '2.57e2' });
  view.editPattern(1, { phases: '514.0' });
  view.tick(120);
  assert.equal(worker.terminated, false);
  assert.equal(worker.messages.length, 1, 'Equivalent cycles must not restart an in-flight calculation.');
  worker.respond();
  await view.settle();
  const initial = view.app.testRead().completed!;
  assert.equal(view.app.testRead().canExport, true);
  assert.equal(view.app.testRead().form.pattern1.phases, '2.57e2');
  assert.equal(view.app.testRead().form.pattern2.phases, '514.0');

  view.editPattern(0, { phases: '513' });
  view.editPattern(1, { phases: '770' });
  view.tick(120);
  assert.equal(view.app.testRead().completed, initial);
  assert.equal(view.app.testRead().exportResult, initial.snapshot);
  assert.equal(view.app.testRead().pending, false);
  assert.equal(worker.messages.length, 1, 'Ready source and bytes need no replacement.');

  view.editExport({ format: 'binary' });
  view.tick(120);
  const response = worker.respond();
  await view.settle();
  assert.ok(response.ok);
  assert.equal(response.snapshot.generation, null);
  assert.equal(view.app.testRead().result!.generation, initial.snapshot.generation);
  assert.equal(view.app.testRead().canExport, true);
  assert.equal(view.app.testRead().form.pattern1.phases, '513');
  assert.equal(view.app.testRead().form.pattern2.phases, '770');

  view.editPattern(0, { phases: '2' });
  assert.equal(view.app.testRead().result, null);
  assert.equal(view.app.testRead().canExport, false);
  view.tick(120);
  worker.respond();
  await view.settle();
  assert.notEqual(view.app.testRead().result!.generation, initial.snapshot.generation);
});

test('changing the sample count cancels in-flight work even after an equivalent cycle edit', async context => {
  const view = mount(context);
  view.editPattern(0, { phases: '257' });
  view.tick(120);
  const original = view.workers[0]!;
  assert.equal(original.messages[0]!.settings.pattern1.phases, 1);
  view.editPattern(0, { phases: '513' });
  assert.equal(original.terminated, false);
  view.editForm({ pointCount: '257' });
  assert.equal(original.terminated, true);
  original.respond();
  await view.settle();
  assert.equal(view.app.testRead().canExport, false);
  view.tick(120);
  const replacement = view.workers[1]!;
  assert.equal(replacement.messages[0]!.settings.pointCount, 257);
  assert.equal(replacement.messages[0]!.settings.pattern1.phases, 256);
  replacement.respond();
  await view.settle();
  assert.equal(view.app.testRead().result!.generation.values.length, 257);
  assert.equal(view.app.testRead().form.pattern1.phases, '513');
  assert.equal(view.app.testRead().canExport, true);
});

test('invalid original cycle text clears results before a valid alias can recover cached arrays', async context => {
  const view = mount(context);
  view.editPattern(0, { phases: '64' });
  const initial = await completeInitial(view);
  const worker = view.workers[0]!;
  view.editPattern(0, { phases: '1000000' });
  assert.equal(view.app.testRead().completed, null);
  assert.equal(view.app.testRead().canExport, false);
  assert.match(view.app.testRead().errorMessage, /999,999/);
  view.tick(120);
  assert.equal(worker.messages.length, 1, 'Invalid original cycles must never be sent as a valid remainder.');
  view.editPattern(0, { phases: '320.0' });
  view.tick(120);
  const response = worker.respond();
  await view.settle();
  assert.ok(response.ok);
  assert.equal(response.snapshot.generation, null);
  assert.equal(view.app.testRead().result!.generation, initial.snapshot.generation);
  assert.equal(view.app.testRead().form.pattern1.phases, '320.0');
  assert.equal(view.app.testRead().canExport, true);
});

test('idle switches dispatch on the next timer and retain unchanged pattern plots', async context => {
  const view = mount(context);
  const first = await completeInitial(view);
  const worker = view.workers[0]!;
  for (const change of [
    () => view.editForm({ delta: true }),
    () => view.editForm({ activePattern: 1 }),
    () => view.editExport({ format: 'csv' }),
  ]) {
    const count = worker.messages.length;
    change();
    assert.equal(view.app.testRead().canExport, false);
    assert.equal(view.app.testRead().previews.pattern1Values, first.snapshot.generation.pattern1Values);
    assert.equal(view.app.testRead().previews.pattern2Values, first.snapshot.generation.pattern2Values);
    view.tick(0);
    assert.equal(worker.messages.length, count + 1);
    worker.respond();
    await view.settle();
    assert.ok(view.app.testRead().canExport);
  }
});

test('typing keeps the untouched preview and coalesces rapid edits into one request', async context => {
  const view = mount(context);
  const first = await completeInitial(view);
  const worker = view.workers[0]!;
  view.editPattern(0, { phases: '2' });
  view.tick(80);
  view.editPattern(0, { phases: '25' });
  view.tick(119);
  assert.equal(worker.messages.length, 1);
  assert.equal(view.app.testRead().previews.pattern1Values, undefined);
  assert.equal(view.app.testRead().previews.pattern2Values, first.snapshot.generation.pattern2Values);
  assert.equal(view.app.testRead().result, null);
  view.tick(1);
  assert.equal(worker.messages.length, 2);
  assert.equal(worker.messages[1]!.settings.pattern1.phases, 25);
  worker.respond();
  await view.settle();
  view.editForm({ minimum: '-1' });
  assert.equal(view.app.testRead().previews.pattern1Values, undefined);
  assert.equal(view.app.testRead().previews.pattern2Values, undefined);
});

test('a whole phase shift leaves Ready, the download and the worker untouched', async context => {
  const view = mount(context);
  const initial = await completeInitial(view);
  for (const phaseShift of ['180', '-360', '540', '0']) {
    view.editPattern(0, { phaseShift });
    view.tick(120);
    const state = view.app.testRead();
    assert.equal(state.form.pattern1.phaseShift, phaseShift);
    assert.equal(state.exportResult, initial.snapshot);
    assert.equal(state.working, false);
    assert.equal(view.workers[0]!.messages.length, 1);
  }
});
