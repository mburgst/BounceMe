import assert from 'node:assert/strict';
import test from 'node:test';
import { median } from '../verification/browser-helpers.mjs';
import { updateStats } from '../verification/browser-large-tables.mjs';

test('timing medians preserve the original order and reject even sample counts', () => {
  const rows = [8, 1, 6.53, 7, 3];
  assert.equal(median(rows), 6.5);
  assert.deepEqual(rows, [8, 1, 6.53, 7, 3]);
  assert.throws(() => median([]), /odd/);
  assert.throws(() => median([1, 2]), /odd/);
});

const sample = { validationMs: 5, longestMs: 12, frameMs: 34, slices: 4 };
const outlier = { ...sample, longestMs: 80, frameMs: 480 };

test('large table budgets include UI work, scheduler waits and a frame pair', () => {
  const stats = updateStats([sample, outlier, sample], 'preview', 1);
  assert.deepEqual(stats, { runs: 3, longestMs: 5, includingUiMs: 12, frameMs: 34, frameLimitMs: 200, slices: 4 });
  const slow = { ...sample, frameMs: 200 };
  assert.throws(() => updateStats([slow, slow, sample], 'preview', 1), /frame pair/);
  assert.equal(updateStats([slow, slow, sample], 'file', 4).frameLimitMs, 400);
  const over = { ...sample, frameMs: 400 };
  assert.throws(() => updateStats([over, over, sample], 'file', 4), /frame pair/);
  for (const rate of [1, 4]) {
    const blocked = { ...sample, longestMs: 50, frameMs: 90 };
    assert.throws(() => updateStats([blocked, blocked, sample], 'preview', rate), /including UI/);
    assert.throws(() => updateStats([sample, sample, { ...sample, frameMs: NaN }], 'file', rate), /incomplete/);
    const invalid = { ...blocked, validationMs: 50 };
    assert.throws(() => updateStats([invalid, invalid, sample], 'file', rate), /validation ran/);
  }
});
