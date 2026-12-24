import assert from 'node:assert/strict';
import { median } from './browser-helpers.mjs';

const metrics = ['worker', 'validation', 'elapsed'];
const round = value => Math.round(value * 10) / 10;

// Compare the same rounds from the same runner. An isolated slow download cannot
// trigger a warning, and neither can a large percentage of a very small time.
export function compareRounds(previous, current) {
  assert.ok(current.length >= 3 && current.length === previous.length && current.length % 2 === 1);
  assert.ok([...previous, ...current].every(n => Number.isFinite(n) && n >= 0));
  const before = median(previous);
  const after = median(current);
  const threshold = Math.max(8, before * 0.05);
  const slower = current.filter((value, i) => value - previous[i] >= threshold).length;
  return {
    before,
    after,
    changeMs: round(after - before),
    changePercent: before ? round((100 * (after - before)) / before) : null,
    slower,
    rounds: current.length,
    warn: round(after - before) >= threshold && slower > current.length / 2,
  };
}

export function exportTrends(report, history = []) {
  /** @type {Record<string, ReturnType<typeof compareRounds> & {historicMs: Record<string, number>}>} */
  const comparisons = {};
  const warnings = [];
  for (const [name, row] of Object.entries(report.exports)) {
    const prior = report.previous.exports[name];
    assert.equal(row.sha256, prior.sha256, name);
    assert.equal(row.bytes, prior.bytes, name);
    for (const key of metrics) {
      const metric = name + ' ' + key;
      const result = compareRounds(prior.samples[key], row.samples[key]);
      // Historical runners can have different hardware. Show their medians only
      // for identical downloads and never use them to pass or fail a release.
      const historicMs = {};
      for (const item of history) {
        const entry = item.exports[name];
        if (entry?.sha256 === row.sha256 && entry.bytes === row.bytes && Number.isFinite(entry[key]))
          historicMs[item.version] = entry[key];
      }
      comparisons[metric] = { ...result, historicMs };
      if (result.warn) warnings.push(metric);
    }
  }
  return { version: report.version, reference: report.reference.version, comparisons, warnings };
}
