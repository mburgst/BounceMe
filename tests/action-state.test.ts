import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createActionTracker, observeCurrentAction } from '../src/components/action-state';

test('current clipboard completion reports success or its original failure', async () => {
  assert.deepEqual(
    await observeCurrentAction(
      async () => {},
      () => true,
    ),
    { ok: true },
  );
  const error = new Error('Clipboard access was denied.');
  assert.deepEqual(
    await observeCurrentAction(
      async () => {
        throw error;
      },
      () => true,
    ),
    { ok: false, error },
  );
});

test('late clipboard success does not describe the table selected after an edit or reset', async () => {
  let version = 1;
  let finish!: () => void;
  const pending = observeCurrentAction(
    () =>
      new Promise<void>(resolve => {
        finish = resolve;
      }),
    () => version === 1,
  );
  version++;
  finish();
  assert.equal(await pending, null);
});

test('late clipboard denial is handled without replacing feedback for the current table', async () => {
  let current = true;
  let fail!: (reason: Error) => void;
  const pending = observeCurrentAction(
    () =>
      new Promise<void>((_, reject) => {
        fail = reject;
      }),
    () => current,
  );
  current = false;
  fail(new Error('The old permission request was denied.'));
  assert.equal(await pending, null);
});

for (const completion of ['success', 'denial'] as const) {
  test(`a newer download keeps its feedback after late clipboard ${completion} for the same table`, async () => {
    const actions = createActionTracker();
    let finish!: () => void;
    let fail!: (reason: Error) => void;
    let message: string;
    const copy = observeCurrentAction(
      () =>
        new Promise<void>((resolve, reject) => {
          finish = resolve;
          fail = reject;
        }),
      actions.begin(),
    ).then(outcome => {
      if (outcome) message = outcome.ok ? 'Copied.' : 'Copy failed.';
    });
    // Download does not change the table, but is the latest feedback-worthy action.
    const downloadIsCurrent = actions.begin();
    message = 'Download started.';
    if (completion === 'success') finish();
    else fail(new Error('Clipboard access was denied.'));
    await copy;
    assert.equal(message, 'Download started.');
    assert.equal(downloadIsCurrent(), true);
  });
}

test('reset at the same settings invalidates pending feedback and a later action can report normally', async () => {
  const actions = createActionTracker();
  let finish!: () => void;
  const oldIsCurrent = actions.begin();
  const pending = observeCurrentAction(
    () =>
      new Promise<void>(resolve => {
        finish = resolve;
      }),
    oldIsCurrent,
  );
  actions.invalidate();
  actions.invalidate();
  const nextIsCurrent = actions.begin();
  finish();
  assert.equal(await pending, null);
  assert.equal(oldIsCurrent(), false);
  assert.deepEqual(await observeCurrentAction(async () => {}, nextIsCurrent), { ok: true });
});
