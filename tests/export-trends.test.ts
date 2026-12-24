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

test('inclusive 5% and 8 ms boundaries do not depend on floating point or displayed precision', () => {
  for (const [before, after] of [
    [162, 170.1],
    [164, 172.2],
    [160, 168],
    [100.1, 108.1],
    [200.12, 210.126],
  ] as const) {
    const reference = [before, before, before];
    const exact = compareRounds(reference, [after, after, before]);
    assert.equal(exact.slower, 2);
    assert.ok(exact.warn);
    assert.ok(!compareRounds(reference, [after, after - 0.000001, before]).warn);
    assert.ok(compareRounds(reference, [after + 0.000001, after, before]).warn);
  }
  assert.throws(() => compareRounds([1, 1, 1], [1, 1, Number.MAX_VALUE]));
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

function familyReport(changes: number[][], baseline = 20) {
  const base = [baseline, baseline, baseline];
  const file = (validation: number[]) => ({
    bytes: 42,
    sha256: 'same',
    samples: { worker: base, validation, elapsed: base },
  });
  const files = (rows: number[][]) =>
    Object.fromEntries(
      ['csv', 'c', 'int32-java', 'csv-hex', 'c-hex', 'int32-java-hex', 'binary'].map((name, i) => [
        name,
        file(rows[i] ?? base),
      ]),
    );
  return exportTrends({
    version: 'new',
    reference: { version: 'old' },
    previous: { exports: files([]) },
    exports: files(changes),
  });
}

test('paired group totals catch small widespread changes without pooling bases or binary files', () => {
  const result = familyReport([
    [24, 24, 20],
    [24, 24, 20],
    [21, 21, 21],
  ]);
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(result.groupWarnings, ['decimal validation']);
  assert.equal(result.groups['decimal validation']?.affected, 3);
  assert.equal(result.groups['hex validation']?.files, 3);
  assert.equal(result.groups['decimal validation']?.changeMs, 9);
});

test('one costly file, one slow round or mismatched rounds cannot produce a group warning', () => {
  assert.deepEqual(familyReport([[100, 100, 100]]).groupWarnings, []);
  assert.deepEqual(familyReport(Array(3).fill([25, 20, 20])).groupWarnings, []);
  assert.throws(() => familyReport([[23, 24, 23, 24, 23]]));
});

test('family totals use the same exact threshold even when individual files are below 8 ms', () => {
  const exact = familyReport(Array(3).fill([56.7, 56.7, 54]), 54);
  assert.deepEqual(exact.warnings, []);
  assert.deepEqual(exact.groupWarnings, ['decimal validation']);
  const below = familyReport(Array(3).fill([56.7, 56.699999, 54]), 54);
  assert.deepEqual(below.groupWarnings, []);
});
