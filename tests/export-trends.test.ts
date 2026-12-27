import assert from 'node:assert/strict';
import test from 'node:test';
import { confirmExports } from '../verification/browser-exports.mjs';
import {
  canEndConfirmation,
  compareRounds,
  confirmationSummary,
  exportTrends,
  screenExports,
  webkitCrossCheckFile,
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

test('every prefix stops only when even the best remaining pairs cannot meet all counts', () => {
  const screen = screenExports(timingReport([]));
  // Each pair is either flat/faster, slower below the threshold, or material.
  for (const n of [2, 3, 4, 5, 6, 7]) {
    for (let code = 0; code < 3 ** n; code++) {
      const elapsed = Array.from({ length: n }, (_, i) => [200, 209.999999, 210][Math.floor(code / 3 ** i) % 3]!);
      const best = elapsed.concat(Array(8 - n).fill(210));
      const possible =
        best.filter(v => v > 200).length >= 7 &&
        best.filter(v => v >= 210).length >= 5 &&
        [0, 1].every(p => best.filter((v, i) => i % 2 === p && v >= 210).length >= 2);
      assert.equal(canEndConfirmation(screen, 'csv', { elapsed: Array(n).fill(200) }, { elapsed }), !possible);
    }
  }
});

function stoppedReport(values: number[]) {
  const input = timingReport(values);
  const n = values.length;
  const previous = input.confirmation.previous.exports.csv.samples;
  for (const row of Object.values(previous)) row.length = n;
  return {
    ...input,
    confirmation: { ...input.confirmation, order: order.slice(0, n), stopped: { csv: n }, wallMs: 2000 },
  };
}

test('individual rechecks stop at the decisive pair and keep a possible last-pair warning', async () => {
  for (const [stop, values] of [
    [3, [200, 210, 199, 210, 210, 210, 210, 210]],
    [5, [201, 210, 201, 210, 201, 210, 210, 210]],
    [7, [210, 210, 210, 210, 210, 199, 199, 210]],
    [8, [210, 201, 210, 201, 210, 210, 210, 210]],
  ] as const) {
    const report = timingReport([...values]);
    const screen = screenExports(report);
    const versions = [{ version: 'old' }, { version: 'new' }];
    const visits: string[][] = [];
    type Build = { version: string; rows: Record<string, unknown> };
    const confirmation = await confirmExports(
      versions,
      screen.files,
      screen,
      async (sequence: Build[], active: string[], _type: string, round: number) => {
        assert.deepEqual(active, ['csv']);
        visits.push(sequence.map(b => b.version));
        for (const build of sequence) {
          const batch = report.confirmation;
          const { samples, bytes, sha256 } = (build.version === 'old' ? batch.previous : batch).exports.csv;
          const prefix = Object.entries(samples).map(([key, row]) => [key, row.slice(0, round + 1)]);
          build.rows.csv = { bytes, sha256, ...Object.fromEntries(prefix) };
        }
        return 0;
      },
    );
    assert.deepEqual(visits, order.slice(0, stop));
    const result = exportTrends(JSON.parse(JSON.stringify({ ...report, confirmation })));
    assert.equal(result.confirmationPairs, stop);
    assert.deepEqual(result.warnings, stop === 8 ? ['csv elapsed'] : []);
    assert.deepEqual(result.warnings, exportTrends(report).warnings);
  }
});

test('only proven early stops may shorten a report and never trigger a warning', () => {
  for (const values of [
    [200, 199], // at most six slower pairs
    [199, 210, 199], // the third pair rules out seven increases
    [201, 202, 203, 204], // at most four material pairs
    [201, 210, 201, 210, 201], // only one remaining A/B pair
    [201, 210, 201, 210, 201, 210], // at most one material pair in the first order
    [210, 210, 210, 210, 210, 199, 199], // the eighth pair cannot restore seven increases
  ]) {
    const report = stoppedReport(values);
    const trends = exportTrends(report);
    assert.deepEqual(trends.warnings, []);
    assert.equal(trends.confirmationPairs, values.length);
    assert.match(confirmationSummary(trends).join('\n'), new RegExp('Skipped ' + (8 - values.length) + ' pairs'));
    assert.deepEqual(exportTrends(JSON.parse(JSON.stringify(report))), trends);
    assert.throws(() => exportTrends({ ...report, confirmation: { ...report.confirmation, stopped: {} } }));
  }
  for (const values of [
    [],
    [199],
    [199, 210, 201],
    [199, 210],
    [210, 201, 210, 201, 210], // both remaining B/A pairs can still qualify
    [210, 210, 201, 199, 210, 201],
    [210, 210, 210, 201, 210, 201, 210],
    Array(8).fill(199),
  ])
    assert.throws(() => exportTrends(stoppedReport(values)));
  const report = stoppedReport([200, 199]);
  const check = (change: object) =>
    exportTrends({ ...report, confirmation: { ...report.confirmation, ...change } });
  assert.throws(() => check({ order }), /order/);
  assert.throws(() => check({ stopped: { csv: 2, c: 2 } }), /Unknown/);
  assert.throws(() => check({ stopped: { csv: 4 } }), /Incomplete/);
  report.confirmation.exports.csv.samples.worker.pop();
  assert.throws(() => check({}), /Incomplete/);
});

test('all metrics for a file must be ruled out and group confirmations stay complete', () => {
  const input = stoppedReport([200, 199]);
  input.exports.csv.samples.worker = [220, 220, 200];
  input.confirmation.exports.csv.samples.worker = [220, 220];
  assert.throws(() => exportTrends(input), /Premature/);
  input.confirmation.exports.csv.samples.worker = [199, 199];
  assert.equal(exportTrends(input).confirmationPairs, 2);
  const screen = { ...screenExports(input), groupWarnings: ['decimal elapsed'] };
  assert.equal(
    canEndConfirmation(
      screen,
      'csv',
      input.confirmation.previous.exports.csv.samples,
      input.confirmation.exports.csv.samples,
    ),
    false,
  );
});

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

// WebKit int16-c-hex from run 257, rounded to milliseconds. The independent
// samples below replay run 258 of the same commit, never read by the live job.
function webkitCase() {
  const build = (elapsed: number[], validation: number[], worker: number[]) => ({
    exports: { 'int16-c-hex': { bytes: 42, sha256: 'same', samples: { elapsed, validation, worker } } },
  });
  const input = {
    engine: 'webkit',
    version: 'new',
    reference: { version: 'old' },
    previous: build([138, 129, 127], [19, 19, 15], [27, 19, 28]),
    ...build([151, 132, 138], [18, 15, 15], [29, 25, 28]),
    confirmation: {
      order,
      wallMs: 48000,
      previous: build(
        [161, 152, 145, 131, 153, 133, 146, 155],
        [21, 20, 14, 22, 15, 17, 23, 19],
        [33, 26, 29, 20, 29, 31, 16, 32],
      ),
      ...build(
        [344, 340, 323, 355, 358, 334, 381, 342],
        [123, 121, 126, 123, 131, 122, 133, 119],
        [35, 31, 14, 33, 14, 25, 26, 30],
      ),
    },
  };
  const crossCheck = {
    order,
    wallMs: 9500,
    previous: build(
      [160, 163, 119, 151, 123, 148, 146, 122],
      [22, 16, 14, 15, 15, 17, 16, 18],
      [33, 28, 16, 28, 18, 24, 25, 14],
    ),
    ...build(
      [158, 137, 116, 134, 149, 144, 134, 147],
      [22, 19, 16, 16, 16, 16, 19, 17],
      [32, 28, 12, 28, 11, 27, 29, 15],
    ),
  };
  return { input, crossCheck };
}

test('only a clear independent reversal resolves the WebKit warning and retains its original evidence', () => {
  const { input, crossCheck } = webkitCase();
  const first = exportTrends(input);
  assert.deepEqual(first.warnings, ['int16-c-hex elapsed']);
  assert.equal(webkitCrossCheckFile(input, first), 'int16-c-hex');
  const result = exportTrends({ ...input, crossCheck });
  assert.deepEqual(result.warnings, []);
  assert.equal(result.comparisons['int16-c-hex elapsed']?.warn, false);
  assert.equal(result.confirmationPairs, 16);
  assert.equal(result.confirmationMs, 57500);
  assert.match(confirmationSummary(result).join('\n'), /slowdown did not repeat/);
  assert.deepEqual(exportTrends(JSON.parse(JSON.stringify({ ...input, crossCheck }))), result);
});

test('a steady increase, an ambiguous reversal or another affected metric keeps the WebKit warning', () => {
  for (const key of ['elapsed', 'worker', 'validation'] as const) {
    const { input, crossCheck } = webkitCase();
    const before = crossCheck.previous.exports['int16-c-hex'].samples;
    const after = crossCheck.exports['int16-c-hex'].samples;
    after[key] = before[key].map(ms => ms + Math.max(8, ms / 20));
    const result = exportTrends({ ...input, crossCheck });
    assert.deepEqual(result.warnings, ['int16-c-hex elapsed']);
    assert.match(confirmationSummary(result).join('\n'), /warning stands/);
  }
  for (const deltas of [
    [10, 10, 10, -20, -20, -20, -20, -20],
    [1, 1, 1, 1, 1, -1, -1, -1],
    [2, -10, 2, -10, -10, -10, -10, -10], // Both increases in the same execution order.
    [60, 60, -6, -6, -6, -6, -6, -6], // Lower median but more total time.
    [8, -3, -3, -3, -3, -3, -3, -3], // Material outlier without a clear median recovery.
  ]) {
    const { input, crossCheck } = webkitCase();
    const before = crossCheck.previous.exports['int16-c-hex'].samples.elapsed.fill(150);
    crossCheck.exports['int16-c-hex'].samples.elapsed = before.map((ms, i) => ms + deltas[i]!);
    assert.deepEqual(exportTrends({ ...input, crossCheck }).warnings, ['int16-c-hex elapsed']);
  }
});

test('a slower reference cannot mask a persistent WebKit slowdown in both fresh contexts', () => {
  for (const key of ['elapsed', 'validation'] as const) {
    const { input, crossCheck } = webkitCase();
    for (const build of [crossCheck.previous, crossCheck]) {
      build.exports['int16-c-hex'].samples[key].fill(key === 'elapsed' ? 200 : 120);
    }
    assert.deepEqual(exportTrends({ ...input, crossCheck }).warnings, ['int16-c-hex elapsed']);
  }
});

test('stable regressions and other engines never request the extra WebKit batch', () => {
  const { input, crossCheck } = webkitCase();
  for (const other of [
    { ...input, engine: 'firefox' },
    { ...input, engine: 'chromium' },
    { ...timingReport(Array(8).fill(230)), engine: 'webkit' },
  ]) {
    const result = exportTrends(other);
    assert.equal(result.warnings.length, 1);
    assert.equal(webkitCrossCheckFile(other, result), undefined);
    assert.throws(() => exportTrends({ ...other, crossCheck }), /Unexpected WebKit/);
  }
  input.exports['int16-c-hex'].samples.elapsed = [151, 150, 150];
  assert.equal(webkitCrossCheckFile(input, exportTrends(input)), undefined);
});

test('independent worker or validation evidence and broader warnings prevent a WebKit override', () => {
  const { input, crossCheck } = webkitCase();
  const first = exportTrends(input);
  assert.equal(webkitCrossCheckFile(input, { ...first, groupWarnings: ['hex elapsed'] }), undefined);
  assert.equal(webkitCrossCheckFile(input, { ...first, warnings: [...first.warnings, 'csv elapsed'] }), undefined);
  const initial = input.exports['int16-c-hex'].samples;
  const followup = input.confirmation.exports['int16-c-hex'].samples;
  for (const [row, key] of [
    [initial, 'validation'],
    [initial, 'worker'],
    [followup, 'worker'],
  ] as const) {
    const orig = row[key];
    row[key] = orig.map(() => 80);
    assert.equal(webkitCrossCheckFile(input, exportTrends(input)), undefined);
    assert.throws(() => exportTrends({ ...input, crossCheck }), /Unexpected WebKit/);
    row[key] = orig;
  }
  followup.validation = Array(8).fill(30);
  assert.equal(webkitCrossCheckFile(input, exportTrends(input)), undefined);
});

test('an incomplete or mismatched WebKit batch cannot resolve a warning', () => {
  const { input, crossCheck } = webkitCase();
  const check = (change: object) => exportTrends({ ...input, crossCheck: { ...crossCheck, ...change } });
  assert.throws(() => check({ wallMs: NaN }), /cross-check time/);
  assert.throws(() => check({ order: order.slice(1) }), /order/);
  assert.throws(() => check({ exports: {} }), /files/);
  const file = crossCheck.exports['int16-c-hex'];
  file.bytes++;
  assert.throws(() => check({}), /size/);
  file.bytes--;
  file.sha256 = 'changed';
  assert.throws(() => check({}), /digest/);
  file.sha256 = 'same';
  file.samples.elapsed.pop();
  assert.throws(() => check({}));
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
