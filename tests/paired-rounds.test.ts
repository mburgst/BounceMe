import assert from 'node:assert/strict';
import test from 'node:test';
import { confirmExports, pairedRounds } from '../verification/browser-exports.mjs';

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
