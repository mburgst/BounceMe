import assert from 'node:assert/strict';
import test from 'node:test';
import { checkConsistency, performanceReference } from '../verification/check-consistency.mjs';
import { checkValidationYield, exportTotals, metrics, validationPeaks } from '../verification/browser-samples.mjs';
import { exportTrends } from '../verification/export-trends.mjs';
import files from '../verification/browser-digests-2.0.113.json' with { type: 'json' };
import metadata from '../package.json' with { type: 'json' };

const { version } = metadata;
type Section = keyof typeof metrics;
function collection(section: Section) {
  return Object.fromEntries(
    Object.entries(files[section]).map(([name, digest]) => {
      const deferred = section === 'boundaries' && Number(name.split('/').at(-1)) > 8192;
      const samples: Record<string, number[]> = {};
      const summary: Record<string, number> = {};
      for (const key of metrics[section]) {
        const empty = section === 'boundaries' && !deferred && key.startsWith('file');
        samples[key] = empty ? [0, 0, 0] : [1, 2, 3];
        summary[key] = empty ? 0 : 2;
      }
      const item = typeof digest === 'string' ? { sha256: digest, bytes: 0 } : digest;
      return [name, { ...item, ...summary, deferred, samples, runs: 3 }];
    }),
  );
}

function fixture(engine: string) {
  const data = {
    exports: collection('exports'),
    boundaries: collection('boundaries'),
    mixer: collection('mixer'),
  };
  const a = performanceReference.version;
  const forward = [
    [a, version],
    [version, a],
    [a, version],
  ];
  const reverse = [
    [version, a],
    [a, version],
    [version, a],
  ];
  const report = {
    version,
    engine,
    site: { 'index.html': '0'.repeat(64), 'assets/worker.js': '1'.repeat(64) },
    passed: true,
    reference: { ...performanceReference },
    previous: { version: a, ...structuredClone(data) },
    exportOrder: { unsigned: forward, int16: reverse, int32: forward, boundaries: reverse },
    ...data,
  };
  return { ...report, totals: exportTotals(report), trends: exportTrends(report) };
}

test('fast hex validation can finish in one slice while longer checks must yield', () => {
  const check = (validation: number[], slices: number[]) =>
    checkValidationYield('csv-hex', { validation, slices });
  check([4.3, 3.5, 3.2], [1, 1, 1]);
  check([5, 12, 6], [1, 3, 1]);
  assert.throws(() => check([5.1, 12, 6], [1, 3, 1]), /without yielding/);
  assert.throws(() => check([3, 4, 5], [0, 0, 1]), /without yielding/);
});

function bundle() {
  const reports = ['chromium', 'firefox', 'webkit'].map(fixture);
  return { reports, last: reports[2]! };
}

test('the consistency check requires all three complete, matching builds', () => {
  const { reports } = bundle();
  const result = checkConsistency(reports, version);
  assert.equal(result.version, version);
  assert.deepEqual(result.exports, files.exports);
  assert.deepEqual(result.boundaries, files.boundaries);
  assert.deepEqual(result.mixer, files.mixer);
  assert.throws(() => checkConsistency(reports.slice(1), version));
  assert.throws(() => checkConsistency([...reports.slice(1), reports[2]], version));
  for (const change of [
    { passed: false },
    { version: 'old' },
    { site: undefined },
    { site: { 'index.html': '0'.repeat(64) } },
    { site: { 'index.html': '0'.repeat(64), 'assets/worker.js': '2'.repeat(64) } },
    { reference: { ...performanceReference, digest: 'x' } },
  ]) {
    const { reports, last } = bundle();
    Object.assign(last, change);
    assert.throws(() => checkConsistency(reports, version));
  }
});

test('all browser reports must identify the tested site', () => {
  const { reports } = bundle();
  for (const report of reports) Object.assign(report, { site: {} });
  assert.throws(() => checkConsistency(reports, version), /Missing site manifest/);
});

test('decimal timing subtotals isolate the signed batches and exclude hexadecimal and binary files', () => {
  const report = fixture('webkit');
  report.exports['int16-csv']!.worker = 12;
  report.exports['int32-masm']!.elapsed = 20;
  report.exports['int16-csv-hex']!.worker = 500;
  report.exports['binary']!.worker = 100;
  const totals = exportTotals(report);
  for (const [type, count] of [
    ['UInt8', 9],
    ['Int16', 8],
    ['Int32', 8],
  ] as const) {
    const { before, after } = totals['decimal ' + type]!;
    assert.equal(before.count, count);
    assert.equal(after.count, count);
    assert.equal(before.worker, count * 2);
    assert.equal(after.worker, count * 2 + (type === 'Int16' ? 10 : 0));
    assert.equal(after.elapsed, count * 2 + (type === 'Int32' ? 18 : 0));
  }
  assert.equal(totals.decimal!.after.worker, 60);
});

test('one engine cannot disagree even when its own reference matches it', () => {
  for (const section of ['exports', 'boundaries', 'mixer'] as const) {
    const { reports, last } = bundle();
    const id = Object.keys(last[section])[0]!;
    const item = last[section][id]!;
    item.sha256 = 'f'.repeat(64);
    assert.throws(() => checkConsistency(reports, version), /pinned file/);
    last.previous[section][id]!.sha256 = item.sha256;
    assert.throws(() => checkConsistency(reports, version), /pinned file/);
    delete last[section][id];
    assert.throws(() => checkConsistency(reports, version));
  }
});

test('all browsers and references cannot replace a fixture, its size or its digest together', () => {
  for (const fault of ['case', 'size', 'hash']) {
    const { reports } = bundle();
    for (const report of reports)
      for (const data of [report, report.previous]) {
        const row = data.boundaries['java/decimal/4097']!;
        if (fault === 'case') {
          data.boundaries['java/decimal/4098'] = row;
          delete data.boundaries['java/decimal/4097'];
        } else if (fault === 'size') row.bytes++;
        else row.sha256 = 'c'.repeat(64);
      }
    assert.throws(() => checkConsistency(reports, version), /cases for|pinned file/);
  }
});

test('reject incomplete, nonfinite, inconsistent and unpaired measurements', () => {
  for (const fault of [
    'missing',
    'negative',
    'nan',
    'slices',
    'median',
    'previous',
    'order',
    'deferred',
    'totals',
    'trends',
  ]) {
    const { reports, last } = bundle();
    const item = last.exports['csv']!;
    switch (fault) {
      case 'missing':
        item.samples['longestMs']!.pop();
        break;
      case 'negative':
        item.samples['previewLongestMs']![0] = -1;
        break;
      case 'nan':
        last.mixer['average']!.samples['toReady']![0] = NaN;
        break;
      case 'slices':
        item.samples['slices']![0] = 0.5;
        break;
      case 'median':
        Object.assign(item, { worker: 500 });
        break;
      case 'previous':
        last.previous.boundaries['java/decimal/4097']!.samples['fileValidation']!.pop();
        break;
      case 'order':
        last.exportOrder.boundaries = last.exportOrder.unsigned;
        break;
      case 'deferred':
        last.boundaries['csv/decimal/8192']!.deferred = true;
        break;
      case 'totals':
        Object.assign(last.totals, { hex: null });
        break;
      case 'trends':
        Object.assign(last.trends, { groupWarnings: ['bogus'] });
        break;
    }
    assert.throws(() => checkConsistency(reports, version), fault);
  }
});

test('report isolated stalls separately and count overlapping metrics only once per round', () => {
  const { last } = bundle();
  last.exports['csv']!.samples['previewLongestMs']![1] = 55;
  last.exports['csv']!.samples['initialMs']![1] = 60;
  last.boundaries['java/decimal/4097']!.samples['longestMs'] = [50, 2, 72];
  const peaks = validationPeaks(last);
  assert.equal(peaks.maximumMs, 72);
  assert.deepEqual(peaks.isolated, [{ section: 'exports', id: 'csv', count: 1, maximumMs: 60 }]);
  assert.deepEqual(peaks.repeated, [{ section: 'boundaries', id: 'java/decimal/4097', count: 2, maximumMs: 72 }]);
});
