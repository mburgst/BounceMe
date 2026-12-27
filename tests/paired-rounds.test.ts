import assert from 'node:assert/strict';
import test from 'node:test';
import {
  confirmExports,
  downloadGap,
  needsWaveformReset,
  pairedRounds,
} from '../verification/browser-exports.mjs';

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

test('only completed work between downloads counts toward the shared 250 ms gap', async () => {
  let time = 0;
  const gap = downloadGap(() => time);
  const page = {
    waitForTimeout: async (ms: number) => {
      time += ms;
    },
  };
  let saved = 0;
  for (const duration of [0, 0.1, 75.4, 125, 249.999, 250, 280, 1000]) {
    const end = time;
    time += duration;
    await gap.wait(page);
    const pause = Math.max(0, Math.ceil(250 - duration));
    assert.ok(time - end >= 250);
    assert.equal(time, end + duration + pause);
    saved += 250 - pause;
    assert.equal(gap.savedMs, saved);
    time += 350; // the next timed download takes longer than the entire gap
    gap.restart();
  }
});

test('an early timer wakeup on the other page cannot shorten the download gap', async () => {
  let time = 0;
  const gap = downloadGap(() => time);
  const waits: number[] = [];
  time = 400;
  gap.restart();
  time += 30.5;
  await gap.wait({
    async waitForTimeout(ms: number) {
      time += ms - (waits.length ? 0 : 1);
      waits.push(ms);
    },
  });
  assert.deepEqual(waits, [220, 1]);
  assert.ok(time >= 650);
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
