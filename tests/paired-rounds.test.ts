import assert from 'node:assert/strict';
import test from 'node:test';
import { confirmExports, needsWaveformReset, pairedRounds } from '../verification/browser-exports.mjs';
import { remainingDownloadPause } from '../verification/browser-boundaries.mjs';

test('only skip waveform resets when every selected file exceeds the cache in both builds', () => {
  const limit = 4 * 1024 * 1024;
  const build = (bytes: number) => ({
    rows: { csv: { bytes }, kick: { bytes: limit + 1 }, binary: { bytes: 999999 } },
  });
  const large = build(limit + 1);
  const names = ['csv', 'kick'];
  assert.equal(needsWaveformReset([large, large], names), false);
  for (const size of [limit, limit - 1, 0, NaN, Infinity]) {
    assert.ok(needsWaveformReset([large, build(size)], names));
    assert.ok(needsWaveformReset([build(size), large], names));
  }
  assert.ok(needsWaveformReset([large, large], ['kick', 'binary']));
  assert.ok(needsWaveformReset([large, large], ['missing']));
});

test('preview preparation counts toward the 250 ms minimum download gap', () => {
  for (const duration of [0, 0.1, 75.4, 125, 249.999, 250, 280, 1000]) {
    const pause = remainingDownloadPause(duration);
    assert.ok(duration + pause >= 250);
    assert.ok(Number.isInteger(pause) && pause >= 0);
    if (duration >= 250) assert.equal(pause, 0);
    else assert.ok(duration + pause < 251);
  }
});

test('no browser work is scheduled without timing candidates', async () => {
  assert.equal(await confirmExports([], []), undefined);
});

test('paired runs alternate sequentially and keep both sample arrays in round order', async () => {
  for (const reverse of [false, true]) {
    const pair = [{ version: 'A' }, { version: 'B' }];
    let active = false;
    const visits: string[] = [];
    const order = await pairedRounds(
      pair,
      async ({ version }: { version: string }, round: number) => {
        assert.equal(active, false);
        active = true;
        await Promise.resolve();
        visits.push(version + round);
        active = false;
      },
      reverse,
    );
    const [a, b] = reverse ? (['B', 'A'] as const) : (['A', 'B'] as const);
    assert.deepEqual(order, [
      [a, b],
      [b, a],
      [a, b],
    ]);
    assert.deepEqual(visits, [a + '0', b + '0', b + '1', a + '1', a + '2', b + '2']);
    assert.equal(pair[0]?.version, 'A');
  }
});

test('a failed sample stops the paired run immediately', async () => {
  let visits = 0;
  await assert.rejects(
    pairedRounds([{ version: 'A' }, { version: 'B' }], async () => {
      if (++visits === 3) throw new Error('incomplete');
    }),
    /incomplete/,
  );
  assert.equal(visits, 3);
});
