import assert from 'node:assert/strict';

const metrics = ['worker', 'validation', 'elapsed'];
// JSON encodes negative zero as 0. Keep live and reloaded reports identical.
const round = value => Math.round(value * 10) / 10 || 0;
const nsPerMs = 1_000_000;

// Normalize timer noise once. Keep sums, differences and the inclusive 5%
// boundary in integer nanoseconds. Only the displayed results use tenths of a ms.
function nanos(value) {
  const ns = Math.round(value * nsPerMs);
  assert.ok(Number.isFinite(value) && value >= 0 && Number.isSafeInteger(ns));
  return ns;
}

function middle(values) {
  return values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];
}

// Compare the same rounds from the same runner. An isolated slow download cannot
// trigger a warning, and neither can a large percentage of a very small time.
export function compareRounds(previous, current) {
  return compareNanos(previous.map(nanos), current.map(nanos));
}

function compareNanos(previous, current) {
  assert.ok(current.length >= 3 && current.length === previous.length && current.length % 2 === 1);
  assert.ok([...previous, ...current].every(Number.isSafeInteger));
  const before = middle(previous);
  const after = middle(current);
  const threshold = Math.max(8 * nsPerMs, Math.ceil(before / 20));
  const slower = current.filter((value, i) => value - previous[i] >= threshold).length;
  return {
    before: round(before / nsPerMs),
    after: round(after / nsPerMs),
    changeMs: round((after - before) / nsPerMs),
    changePercent: before ? round((100 * (after - before)) / before) : null,
    slower,
    rounds: current.length,
    warn: after - before >= threshold && slower > current.length / 2,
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
      const samples = files => names.map(name => files[name].samples[key].map(nanos));
      const before = samples(report.previous.exports);
      const after = samples(report.exports);
      const rounds = before[0].length;
      assert.ok(
        [...before, ...after].every(row => row.length === rounds),
        'Unpaired export rounds',
      );
      const totals = rows => Array.from({ length: rounds }, (_, i) => rows.reduce((n, row) => n + row[i], 0));
      const result = compareNanos(totals(before), totals(after));
      const affected = after.filter((row, i) => {
        const prior = before[i];
        return middle(row) > middle(prior) && row.filter((v, j) => v > prior[j]).length > rounds / 2;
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
