import assert from 'node:assert/strict';
import test from 'node:test';
import { compareRounds, exportTrends } from '../verification/export-trends.mjs';

test('performance warnings require both a material median change and repeated slow rounds', () => {
  const base = [200, 200, 200];
  assert.ok(compareRounds(base, [210, 211, 200]).warn);
  assert.ok(!compareRounds(base, [201, 201, 999]).warn);
  assert.ok(!compareRounds(base, [209, 209, 209]).warn);
  assert.ok(!compareRounds([10, 10, 10], [17, 17, 17]).warn);
  assert.ok(!compareRounds([100, 100, 200], [100, 115, 200]).warn);
  assert.equal(compareRounds([0, 0, 0], [0, 0, 0]).changePercent, null);
  for (const invalid of [[1], [1, 2], [1, 2, NaN], [1, -1, 2], [1, Infinity, 3]])
    assert.throws(() => compareRounds(base, invalid));
});

test('only identical files contribute historical data and previous-run mismatches fail', () => {
  const file = {
    sha256: 'same',
    bytes: 100,
    worker: 40,
    validation: 20,
    elapsed: 100,
    samples: { worker: [40, 40, 40], validation: [20, 20, 20], elapsed: [100, 100, 100] },
  };
  const item = { version: '2.0.103', exports: { csv: file } };
  const other = { version: '2.0.102', exports: { csv: { ...file, sha256: 'other' } } };
  const input = {
    version: '2.0.104',
    reference: { version: item.version },
    previous: item,
    exports: { csv: { ...file, samples: { ...file.samples, elapsed: [120, 118, 99] } } },
  };
  const result = exportTrends(input, [item, other]);
  assert.deepEqual(result.warnings, ['csv elapsed']);
  assert.deepEqual(result.comparisons['csv elapsed']?.historicMs, { '2.0.103': 100 });
  assert.throws(() => exportTrends({ ...input, previous: other }));
});
