import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { PreviewQueue } from '../src/components/preview-queue';

function harness(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const queue = new PreviewQueue();
  const calls: string[] = [];
  const engine = {
    cancel: () => calls.push('cancel'),
    supersedePreview: () => calls.push('supersede'),
  };
  const edit = (name: string, range = true, cancel = true) => {
    let finish!: () => void;
    const pending = new Promise<void>(resolve => {
      finish = resolve;
    });
    queue.schedule(engine, { cancel, delay: 10 }, range, () => {
      calls.push(name);
      return pending;
    });
    return finish;
  };
  return { calls, edit, queue, tick: () => t.mock.timers.tick(10) };
}

test('late completion after typing cannot drain a newer slider queue', async t => {
  const { calls, edit, tick } = harness(t);
  const first = edit('first');
  tick();
  const replacement = edit('typed', false);
  tick();
  edit('skipped');
  tick();
  const last = edit('final');
  tick();
  first();
  await Promise.resolve();
  assert.deepEqual(calls, ['cancel', 'first', 'cancel', 'typed', 'supersede', 'supersede']);
  replacement();
  await Promise.resolve();
  assert.equal(calls.at(-1), 'final');
  last();
});

test('clear discards both a timer and a queued edit, preserving same-generation grace', async t => {
  const { calls, edit, tick, queue } = harness(t);
  edit('before');
  queue.clear();
  tick();
  const finish = edit('current', false, false);
  tick();
  edit('queued');
  tick();
  queue.clear();
  finish();
  await Promise.resolve();
  assert.deepEqual(calls, ['cancel', 'current', 'supersede']);
});
