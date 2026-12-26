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

// The engine yields at the first checkpoint after 5 ms. A faster file can
// finish in the initial task. Pair each time with its own slice count so
// the usual two-out-of-three rule cannot mix different rounds.
export function checkValidationYield(name, { validation, slices }) {
  const withinBudget = validation.filter((ms, i) => slices[i] > 1 || (slices[i] === 1 && ms <= 5));
  assert.ok(withinBudget.length >= 2, name + ' validation exceeded 5 ms without yielding');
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

// The browser suite prefixes signed batches with their element type.
// Keep their timings visible even if a faster byte writer lowers the total.
function matchesGroup(id, group) {
  const family = exportGroup(id);
  if (family !== 'decimal' || group === 'decimal') return family === group;
  const type = id.startsWith('int16-') ? 'Int16' : id.startsWith('int32-') ? 'Int32' : 'UInt8';
  return group === 'decimal ' + type;
}

function groupTotals(entries, group) {
  const files = Object.entries(entries).filter(([id]) => matchesGroup(id, group));
  const total = key => Math.round(files.reduce((n, [, row]) => n + row[key], 0) * 10) / 10;
  return {
    count: files.length,
    worker: total('worker'),
    validation: total('validation'),
    elapsed: total('elapsed'),
  };
}

export function exportTotals(report) {
  /** @type {Record<string, {before: ReturnType<typeof groupTotals>, after: ReturnType<typeof groupTotals>}>} */
  const totals = {};
  for (const group of ['decimal', 'decimal UInt8', 'decimal Int16', 'decimal Int32', 'hex', 'binary']) {
    totals[group] = {
      before: groupTotals(report.previous.exports, group),
      after: groupTotals(report.exports, group),
    };
  }
  return totals;
}
