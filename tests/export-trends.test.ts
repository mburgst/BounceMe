import assert from 'node:assert/strict';
import test from 'node:test';
import {
  compareRounds,
  confirmationSummary,
  exportTrends,
  screenExports,
} from '../verification/export-trends.mjs';

test('screening requires both a material median change and repeated slow rounds', () => {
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
  const result = screenExports(input, [item, other]);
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
  return screenExports({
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

const order = Array.from({ length: 8 }, (_, i) => (i % 2 ? ['new', 'old'] : ['old', 'new']));

function timingReport(times: number[], metric = 'elapsed') {
  const build = (values: number[]) => {
    const base = values.map(() => 200);
    const samples = { worker: base, validation: base, elapsed: base, [metric]: values };
    return { exports: { csv: { sha256: 'same', bytes: 42, samples } } };
  };
  return {
    version: 'new',
    reference: { version: 'old' },
    previous: build([200, 200, 200]),
    ...build([300, 300, 200]),
    confirmation: { order, previous: build(Array(8).fill(200)), ...build(times) },
  };
}

test('a noisy initial comparison never warns without sustained fresh evidence in both orders', () => {
  for (const times of [
    [201, 202, 200, 199, 202, 201, 199, 999], // one outlier
    [220, 202, 220, 202, 220, 202, 220, 220], // only one material change in reverse order
    [220, 220, 220, 220, 220, 220, 199, 199], // two reversals
    [170, 201, 210, 220, 230, 400, 500, 600], // the spread exceeds the typical effect
    [209, 211, 209, 211, 209, 211, 209, 211], // half the pairs reach the threshold
    Array(8).fill(209.999999), // just below 5%
  ]) {
    const trends = exportTrends(timingReport(times));
    assert.deepEqual(trends.candidates, ['csv elapsed']);
    assert.deepEqual(trends.warnings, []);
    assert.equal(trends.comparisons['csv elapsed']?.warn, false);
    assert.deepEqual(confirmationSummary(trends), ['Rechecked 1 timing signal and confirmed 0.']);
  }
});

test('a steady 5% regression survives reference drift and a half-nanosecond median', () => {
  const prior = [170, 180, 190, 200, 200.00002, 210, 220, 230];
  const report = timingReport(prior.map(value => value * 1.05));
  report.confirmation.previous.exports.csv.samples.elapsed = prior;
  assert.deepEqual(exportTrends(report).warnings, ['csv elapsed']);
});

test('confirmation cost counts each file once and never changes the timing verdict', () => {
  const input = timingReport(Array(8).fill(210));
  input.exports.csv.samples.worker = [220, 220, 220];
  input.confirmation.exports.csv.samples.worker = Array(8).fill(220);
  const report = (wallMs: number) =>
    exportTrends({
      ...input,
      confirmation: { ...input.confirmation, wallMs },
    });
  const trends = report(42345);
  assert.deepEqual(trends.warnings, ['csv worker', 'csv elapsed']);
  assert.equal(trends.confirmationPairs, 8);
  assert.equal(trends.confirmationMs, 42345);
  assert.match(confirmationSummary(trends).join('\n'), /8 additional pairs took 42.3 s/);
  assert.deepEqual(trends.warnings, exportTrends(input).warnings);
  assert.equal(exportTrends(input).confirmationMs, null);
  for (const bad of [NaN, -1, Infinity]) assert.throws(() => report(bad), /Invalid confirmation time/);
  const quiet = exportTrends({ ...input, exports: input.previous.exports, confirmation: undefined });
  assert.equal(quiet.confirmationPairs, 0);
  assert.equal(quiet.confirmationMs, 0);
});

test('confirmed increases use the fresh values and tolerate one reversed pair', () => {
  for (const metric of ['worker', 'validation', 'elapsed']) {
    const trends = exportTrends(timingReport([210, 210, 210, 210, 210, 202, 201, 199], metric));
    const label = 'csv ' + metric;
    assert.deepEqual(trends.warnings, [label]);
    assert.equal(trends.comparisons[label]?.after, 300);
    assert.match(confirmationSummary(trends).join('\n'), /200 \| 210 \| 10 \| 7\/8 \| 3\/4 and 2\/4/);
  }
});

test('a confirmation cannot be omitted, reordered or substituted with another download', () => {
  const input = timingReport(Array(8).fill(210));
  const { confirmation } = input;
  const { csv } = confirmation.exports;
  const check = (replacement: unknown) => exportTrends({ ...input, confirmation: replacement });
  assert.throws(() => check(undefined), /Missing export confirmation/);
  assert.throws(() => check({ ...confirmation, order: [...order].reverse() }), /order/);
  assert.throws(() => check({ ...confirmation, exports: {} }), /files/);
  assert.throws(() => check({ ...confirmation, previous: { exports: { csv, c: csv } } }), /files/);
  for (const change of [{ bytes: 41 }, { sha256: 'other' }])
    assert.throws(() => check({ ...confirmation, exports: { csv: { ...csv, ...change } } }), /csv confirmation/);
  for (const bad of [NaN, Infinity, -1])
    assert.throws(() => exportTrends(timingReport([...Array(7).fill(210), bad])));
  assert.throws(() => exportTrends(timingReport(Array(7).fill(210))));
  assert.throws(
    () => exportTrends({ ...input, exports: input.previous.exports }),
    /Unexpected export confirmation/,
  );
});

test('a broad slowdown below 8 ms per file requires a fresh majority of the same family', () => {
  function build(values: number[], rounds: number) {
    const samples = (value: number) => Array(rounds).fill(value);
    return {
      exports: Object.fromEntries(
        values.map((value, i) => [
          ['csv', 'c', 'int32-java', 'csv-hex', 'binary'][i]!,
          {
            sha256: 'same',
            bytes: 42,
            samples: { worker: samples(20), validation: samples(value), elapsed: samples(50) },
          },
        ]),
      ),
    };
  }
  const report = {
    version: 'new',
    reference: { version: 'old' },
    previous: build([20, 20, 20, 20, 20], 3),
    ...build([23, 23, 23, 20, 20], 3),
  };
  assert.deepEqual(screenExports(report).files, ['csv', 'c', 'int32-java']);
  const repeat = (values: number[]) =>
    exportTrends({
      ...report,
      confirmation: { order, previous: build([20, 20, 20], 8), ...build(values, 8) },
    });
  const trends = repeat([23, 23, 22]);
  assert.equal(trends.confirmationPairs, 24);
  assert.deepEqual(trends.warnings, []);
  assert.deepEqual(trends.groupWarnings, ['decimal validation']);
  assert.match(confirmationSummary(trends).join('\n'), /decimal validation \(3\/3 files\) \| 60 \| 68/);
  assert.deepEqual(repeat([23, 23, 21.999999]).groupWarnings, []);
  assert.deepEqual(repeat([45, 20, 20]).groupWarnings, []);
  assert.throws(() => repeat([25, 25]), /files/);
});
