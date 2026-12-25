import assert from 'node:assert/strict';
import { median } from './browser-helpers.mjs';
import { exportGroup } from './export-trends.mjs';

export const metrics = {
  exports: ['worker', 'validation', 'elapsed', 'initialMs', 'longestMs', 'slices', 'previewLongestMs'],
  boundaries: ['previewWorker', 'previewValidation', 'fileWorker', 'fileValidation', 'longestMs', 'elapsed'],
  mixer: ['worker', 'toReady'],
};

export function summarizeSamples(section, samples) {
  const result = { samples };
  for (const key of metrics[section]) {
    const values = samples[key];
    assert.ok(Array.isArray(values) && values.length === 3, 'Expected three measurements for ' + key);
    for (const value of values) {
      assert.ok(Number.isFinite(value) && value >= 0, 'Invalid measurement for ' + key);
      if (key === 'slices') assert.ok(Number.isSafeInteger(value) && value > 0, 'Invalid validation slice count');
    }
    result[key] = median(values);
  }
  return result;
}

export function checkSamples(section, id, row) {
  const expected = summarizeSamples(section, row.samples);
  for (const key of metrics[section]) assert.equal(row[key], expected[key], id + ' median ' + key);
  if (section === 'mixer') assert.equal(row.runs, 3, id);
  if (section === 'boundaries') {
    assert.equal(row.deferred, Number(id.split('/').at(-1)) > 8192, id + ' deferred');
    if (!row.deferred)
      for (const key of ['fileWorker', 'fileValidation'])
        assert.ok(
          row.samples[key].every(value => value === 0),
          id + ' ' + key,
        );
  }
}

export function checkOrder(report, withBoundaries) {
  const a = report.reference.version,
    b = report.version;
  const groups = withBoundaries ? ['unsigned', 'int16', 'int32', 'boundaries'] : ['unsigned', 'int16', 'int32'];
  for (const key of groups) {
    const [first, second] = key === 'int16' || key === 'boundaries' ? [b, a] : [a, b];
    assert.deepEqual(
      report.exportOrder[key],
      [
        [first, second],
        [second, first],
        [first, second],
      ],
      'Unexpected round order for ' + key,
    );
  }
}

// A long slice can be hidden by a median. Keep all events and distinguish
// single occurrences from a repeated stall in the same file.
export function validationPeaks(build) {
  let maximumMs = 0;
  const isolated = [],
    repeated = [];
  for (const section of ['exports', 'boundaries']) {
    for (const [id, { samples }] of Object.entries(build[section] ?? {})) {
      const durations = samples.longestMs.map((ms, i) =>
        Math.max(ms, samples.previewLongestMs?.[i] ?? 0, samples.initialMs?.[i] ?? 0),
      );
      maximumMs = Math.max(maximumMs, ...durations);
      const count = durations.filter(ms => ms >= 50).length;
      if (count)
        (count === 1 ? isolated : repeated).push({ section, id, count, maximumMs: Math.max(...durations) });
    }
  }
  return { maximumMs, isolated, repeated };
}

export function exportTotals(report) {
  const totals = {};
  for (const group of ['decimal', 'hex', 'binary']) {
    function sum(entries) {
      const files = Object.entries(entries).filter(([id]) => exportGroup(id) === group);
      const total = key => Math.round(files.reduce((n, [, row]) => n + row[key], 0) * 10) / 10;
      return {
        count: files.length,
        worker: total('worker'),
        validation: total('validation'),
        elapsed: total('elapsed'),
      };
    }
    totals[group] = { before: sum(report.previous.exports), after: sum(report.exports) };
  }
  return totals;
}
