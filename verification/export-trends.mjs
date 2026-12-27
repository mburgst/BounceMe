import assert from 'node:assert/strict';

const metrics = ['worker', 'validation', 'elapsed'];
export const confirmationRounds = 8;
// JSON encodes negative zero as 0. Keep live and reloaded reports identical.
const round = value => Math.round(value * 10) / 10 || 0;
const nsPerMs = 1_000_000;

// Normalize timer noise once. Keep the inclusive 5% boundary exact even
// for half-nanosecond medians. Only the displayed results use tenths of a ms.
function nanos(value) {
  const ns = Math.round(value * nsPerMs);
  assert.ok(Number.isFinite(value) && value >= 0 && Number.isSafeInteger(ns));
  return ns;
}

function middle(values) {
  const sorted = values.toSorted((a, b) => a - b);
  const upper = sorted[Math.floor(values.length / 2)];
  if (values.length % 2) return upper;
  const lower = sorted[values.length / 2 - 1];
  return lower + (upper - lower) / 2;
}

// A pair's own reference matters when the runner speeds up or slows down.
const threshold = before => Math.max(8 * nsPerMs, before / 20);

// Use the median absolute deviation (MAD) of paired changes to distinguish
// a consistent shift from very erratic timings. Scale each change by its own
// threshold so neither very short nor very long rounds dominate the spread.
function pairedSpread(previous, deltas) {
  const changes = deltas.map((delta, i) => delta / threshold(previous[i]));
  const effect = middle(changes);
  const spread = 1.4826 * middle(changes.map(value => Math.abs(value - effect)));
  return { effect, spread };
}

export function compareRounds(previous, current) {
  return compareNanos(previous.map(nanos), current.map(nanos));
}

function compareNanos(previous, current, confirm = false) {
  assert.equal(current.length, previous.length);
  if (confirm) assert.equal(current.length, confirmationRounds, 'Incomplete confirmation');
  else assert.ok(current.length >= 3 && current.length % 2 === 1);
  assert.ok([...previous, ...current].every(Number.isSafeInteger));
  const before = middle(previous);
  const after = middle(current);
  const deltas = current.map((value, i) => value - previous[i]);
  const material = deltas.map((value, i) => value >= threshold(previous[i]));
  const slower = material.filter(Boolean).length;
  const positive = deltas.filter(value => value > 0).length;
  // The first three pairs select candidates only. On fresh data require a
  // consistent direction and material differences in both execution orders.
  const byOrder = [0, 1].map(parity => material.filter((hit, i) => hit && i % 2 === parity).length);
  const { effect, spread } = pairedSpread(previous, deltas);
  const sustained = !confirm || (positive >= 7 && byOrder.every(count => count >= 2) && effect >= spread);
  return {
    before: round(before / nsPerMs),
    after: round(after / nsPerMs),
    changeMs: round((after - before) / nsPerMs),
    changePercent: before ? round((100 * (after - before)) / before) : null,
    slower,
    positive,
    byOrder,
    effect,
    spread,
    rounds: current.length,
    warn: after - before >= threshold(before) && slower > current.length / 2 && sustained,
  };
}

export function exportGroup(id) {
  if (id === 'binary') return 'binary';
  return id.endsWith('-hex') ? 'hex' : 'decimal';
}

// Sum corresponding rounds, not the historical medians. A single slow file
// must not speak for a whole family, even if it is slow in every round.
function familyTrends(report, confirm) {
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
      const result = compareNanos(totals(before), totals(after), confirm);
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

function measureTrends(report, history, confirm) {
  /** @type {Record<string, ReturnType<typeof compareRounds> & {historicMs: Record<string, number>}>} */
  const comparisons = {};
  const warnings = [];
  for (const [name, row] of Object.entries(report.exports)) {
    const prior = report.previous.exports[name];
    assert.equal(row.sha256, prior.sha256, name);
    assert.equal(row.bytes, prior.bytes, name);
    for (const key of metrics) {
      const metric = name + ' ' + key;
      const result = compareNanos(prior.samples[key].map(nanos), row.samples[key].map(nanos), confirm);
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
  const groups = familyTrends(report, confirm);
  const groupWarnings = Object.keys(groups).filter(name => groups[name].warn);
  return {
    comparisons,
    warnings,
    groups,
    groupWarnings,
  };
}

export function screenExports(report, history = []) {
  const initial = measureTrends(report, history, false);
  const files = Object.keys(report.exports).filter(
    name =>
      metrics.some(key => initial.comparisons[name + ' ' + key].warn) ||
      metrics.some(key => initial.groupWarnings.includes(exportGroup(name) + ' ' + key)),
  );
  return { ...initial, files };
}

// Only evidence from this run and the exact same exports can confirm a signal.
// In particular, never infer a group result from the subset of slow files.
function checkConfirmation(report, files) {
  const { confirmation } = report;
  assert.ok(confirmation, 'Missing export confirmation');
  const versions = [report.reference.version, report.version];
  assert.deepEqual(
    confirmation.order,
    Array.from({ length: confirmationRounds }, (_, i) => (i % 2 ? [...versions].reverse() : versions)),
    'Unexpected confirmation order',
  );
  for (const build of [confirmation.previous, confirmation]) {
    assert.deepEqual(Object.keys(build.exports).sort(), [...files].sort(), 'Unexpected confirmation files');
    for (const name of files) {
      const row = build.exports[name];
      assert.equal(row.sha256, report.exports[name].sha256, name + ' confirmation digest');
      assert.equal(row.bytes, report.exports[name].bytes, name + ' confirmation size');
    }
  }
  return measureTrends(confirmation, [], true);
}

export function exportTrends(report, history = []) {
  const {
    comparisons,
    groups,
    warnings: candidates,
    groupWarnings: groupCandidates,
    files,
  } = screenExports(report, history);
  if (files.length === 0) assert.ok(!report.confirmation, 'Unexpected export confirmation');
  const repeated = files.length ? checkConfirmation(report, files) : undefined;
  const wallMs = report.confirmation?.wallMs;
  if (wallMs !== undefined) assert.ok(Number.isSafeInteger(wallMs) && wallMs >= 0, 'Invalid confirmation time');
  function decide(labels, initial, fresh) {
    return labels.filter(label => {
      const row = fresh[label];
      initial[label].confirmation = row;
      initial[label].warn = row.warn;
      return row.warn;
    });
  }
  return {
    version: report.version,
    reference: report.reference.version,
    comparisons,
    groups,
    candidates,
    groupCandidates,
    confirmationPairs: files.length * confirmationRounds,
    confirmationMs: wallMs ?? (files.length ? null : 0),
    warnings: decide(candidates, comparisons, repeated?.comparisons),
    groupWarnings: decide(groupCandidates, groups, repeated?.groups),
  };
}

export function confirmationSummary(trends) {
  const count = trends.candidates.length + trends.groupCandidates.length;
  const confirmed = trends.warnings.length + trends.groupWarnings.length;
  const lines = [`Rechecked ${count} timing ${count === 1 ? 'signal' : 'signals'} and confirmed ${confirmed}.`];
  if (trends.confirmationPairs && trends.confirmationMs !== null)
    lines.push(
      `${trends.confirmationPairs} additional pairs took ${(trends.confirmationMs / 1000).toFixed(1)} s on this runner, including setup and download pauses.`,
    );
  if (!confirmed) return lines;
  lines.push(
    '',
    '| Confirmed metric | Reference ms | Current ms | Change ms | Slower pairs | Above threshold by order |',
    '|---|---:|---:|---:|---:|---:|',
  );
  for (const label of [...trends.warnings, ...trends.groupWarnings]) {
    const row = (trends.comparisons[label] ?? trends.groups[label]).confirmation;
    const orders = row.byOrder.map(n => n + '/' + row.rounds / 2).join(' and ');
    const files = row.files ? ` (${row.affected}/${row.files} files)` : '';
    lines.push(
      '| ' +
        [label + files, row.before, row.after, row.changeMs, row.positive + '/' + row.rounds, orders].join(' | ') +
        ' |',
    );
  }
  return lines;
}
