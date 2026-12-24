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

export function exportGroup(id) {
  if (id === 'binary') return 'binary';
  return id.endsWith('-hex') ? 'hex' : 'decimal';
}

// Sum corresponding rounds, not the historical medians. A single slow file
// must not speak for a whole family, even if it is slow in every round.
function familyTrends(report) {
  /** @type {Record<string, ReturnType<typeof compareRounds> & {affected:number, files:number}>} */
  const groups = {};
  for (const group of ['decimal', 'hex']) {
    const names = Object.keys(report.exports).filter(id => exportGroup(id) === group);
    if (names.length < 3) continue;
    for (const key of metrics) {
      const samples = files => names.map(name => files[name].samples[key]);
      const before = samples(report.previous.exports);
      const after = samples(report.exports);
      const rounds = before[0].length;
      assert.ok(
        [...before, ...after].every(row => row.length === rounds),
        'Unpaired export rounds',
      );
      const totals = rows => Array.from({ length: rounds }, (_, i) => rows.reduce((n, row) => n + row[i], 0));
      const result = compareRounds(totals(before), totals(after));
      const affected = after.filter((row, i) => {
        const prior = before[i];
        return median(row) > median(prior) && row.filter((v, j) => v > prior[j]).length > rounds / 2;
      }).length;
      groups[group + ' ' + key] = {
        ...result,
        affected,
        files: names.length,
        warn: result.warn && affected > names.length / 2,
      };
    }
  }
  return groups;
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
  const groups = familyTrends(report);
  const groupWarnings = Object.keys(groups).filter(name => groups[name].warn);
  return {
    version: report.version,
    reference: report.reference.version,
    comparisons,
    warnings,
    groups,
    groupWarnings,
  };
}
