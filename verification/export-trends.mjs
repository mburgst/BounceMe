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

// Give every remaining pair a material slowdown. The eighth pair is B/A,
// so an odd number of remaining pairs gives B/A one extra opportunity.
function enoughPairs({ positive, slower, byOrder }, remaining) {
  return (
    positive + remaining >= 7 &&
    slower + remaining >= 5 &&
    byOrder[0] + Math.floor(remaining / 2) >= 2 &&
    byOrder[1] + Math.ceil(remaining / 2) >= 2
  );
}

function pairCounts(previous, deltas) {
  const material = deltas.map((value, i) => value >= threshold(previous[i]));
  const slower = material.filter(Boolean).length;
  const positive = deltas.filter(value => value > 0).length;
  const byOrder = [0, 1].map(parity => material.filter((hit, i) => hit && i % 2 === parity).length);
  return { slower, positive, byOrder };
}

function ruledOut(counts, rounds) {
  const remaining = confirmationRounds - rounds;
  return rounds >= 2 && remaining > 0 && !enoughPairs(counts, remaining);
}

// A file can contribute to multiple group and individual signals. Every
// applicable signal must be impossible, even with perfect remaining pairs.
export function canEndConfirmation(screen, name, prior, current, groups = {}) {
  const labels = screen.groupWarnings.filter(label => label.startsWith(exportGroup(name) + ' '));
  const keys = metrics.filter(key => screen.warnings.includes(name + ' ' + key));
  return (
    labels.length + keys.length > 0 &&
    labels.every(label => {
      const group = groups[label];
      return group && group.files === screen.groups[label].files && ruledOut(group, group.rounds);
    }) &&
    keys.every(key => {
      const before = prior[key].map(nanos);
      const deltas = current[key].map((value, i) => nanos(value) - before[i]);
      return ruledOut(pairCounts(before, deltas), deltas.length);
    })
  );
}

function compareNanos(previous, current, confirm = false) {
  assert.equal(current.length, previous.length);
  if (!confirm) assert.ok(current.length >= 3 && current.length % 2 === 1);
  assert.ok([...previous, ...current].every(Number.isSafeInteger));
  const before = middle(previous);
  const after = middle(current);
  const deltas = current.map((value, i) => value - previous[i]);
  const counts = pairCounts(previous, deltas);
  // The first three pairs select candidates only. On fresh data require a
  // consistent direction and material differences in both execution orders.
  const { effect, spread } = pairedSpread(previous, deltas);
  const sustained =
    !confirm || (current.length === confirmationRounds && enoughPairs(counts, 0) && effect >= spread);
  return {
    before: round(before / nsPerMs),
    after: round(after / nsPerMs),
    changeMs: round((after - before) / nsPerMs),
    changePercent: before ? round((100 * (after - before)) / before) : null,
    ...counts,
    effect,
    spread,
    rounds: current.length,
    warn: after - before >= threshold(before) && counts.slower > current.length / 2 && sustained,
  };
}

export function exportGroup(id) {
  if (id === 'binary') return 'binary';
  return id.endsWith('-hex') ? 'hex' : 'decimal';
}

// Sum corresponding rounds, not the historical medians. A single slow file
// must not speak for a whole family, even if it is slow in every round.
export function familyTrends(report, confirm) {
  /** @type {Record<string, ReturnType<typeof compareRounds> & {affected:number, files:number}>} */
  const groups = {};
  for (const group of ['decimal', 'hex']) {
    const names = Object.keys(report.exports).filter(id => exportGroup(id) === group);
    if (names.length < 3) continue;
    // Individual candidates may continue after a group has been ruled out.
    // Only the shared prefix has a complete sum for every file in the group.
    const shared = confirm
      ? Math.min(...names.map(name => report.exports[name].samples.worker.length))
      : undefined;
    for (const key of metrics) {
      const samples = files => names.map(name => files[name].samples[key].slice(0, shared).map(nanos));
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
/** @param {ReturnType<typeof screenExports>} [screen] */
function checkConfirmation(report, files, confirmation, screen) {
  assert.ok(confirmation, 'Missing export confirmation');
  for (const build of [confirmation.previous, confirmation]) {
    assert.deepEqual(Object.keys(build.exports).sort(), [...files].sort(), 'Unexpected confirmation files');
  }
  const stopped = confirmation.stopped ?? {};
  assert.ok(
    Object.keys(stopped).every(name => files.includes(name)),
    'Unknown stopped export',
  );
  let pairs = 0;
  let longest = 0;
  for (const name of files) {
    const early = Object.hasOwn(stopped, name);
    const rounds = early ? stopped[name] : confirmationRounds;
    if (early)
      assert.ok(
        screen &&
          Number.isInteger(rounds) &&
          rounds >= 2 &&
          rounds < confirmationRounds &&
          (!screen.groupWarnings.length || rounds % 2 === 0),
        'Invalid early stop',
      );
    for (const build of [confirmation.previous, confirmation]) {
      const row = build.exports[name];
      assert.equal(row.sha256, report.exports[name].sha256, name + ' confirmation digest');
      assert.equal(row.bytes, report.exports[name].bytes, name + ' confirmation size');
      for (const values of Object.values(row.samples))
        assert.ok(Array.isArray(values) && values.length === rounds, 'Incomplete confirmation');
    }
    pairs += rounds;
    longest = Math.max(longest, rounds);
  }
  const versions = [report.reference.version, report.version];
  assert.deepEqual(
    confirmation.order,
    Array.from({ length: longest }, (_, i) => (i % 2 ? [...versions].reverse() : versions)),
    'Unexpected confirmation order',
  );
  const repeated = measureTrends(confirmation, [], true);
  for (const name of Object.keys(stopped)) {
    assert.ok(
      canEndConfirmation(
        screen,
        name,
        confirmation.previous.exports[name].samples,
        confirmation.exports[name].samples,
        repeated.groups,
      ),
      'Premature confirmation stop for ' + name,
    );
  }
  return { ...repeated, pairs };
}

// Only revisit a lone WebKit download warning with conflicting evidence.
// The initial timing signal came from one execution order, then validation
// suddenly became expensive in the same contexts during confirmation.
export function webkitCrossCheckFile(report, trends) {
  if (report.engine !== 'webkit' || trends.warnings.length !== 1 || trends.groupWarnings.length) return;
  const [name, metric] = trends.warnings[0].split(' ');
  if (metric !== 'elapsed' || !trends.comparisons[name + ' elapsed'].byOrder.includes(0)) return;
  if (['worker', 'validation'].some(key => trends.candidates.includes(name + ' ' + key))) return;
  const samples = (build, metric) => build.exports[name].samples[metric].map(nanos);
  const { confirmation } = report;
  const initial = samples(report, 'validation');
  const reference = samples(confirmation.previous, 'validation');
  const repeated = samples(confirmation, 'validation');
  if (
    middle(repeated) >= 2 * Math.max(middle(initial), middle(reference)) &&
    compareNanos(reference, repeated, true).warn &&
    !compareNanos(samples(confirmation.previous, 'worker'), samples(confirmation, 'worker'), true).warn
  )
    return name;
}

// A slower reference in fresh contexts must not make a regression disappear.
// If individual pairs still cross the threshold, require a clear improvement
// (half the warning threshold) over both reference medians.
function elapsedRecovered(original, previous, current, slower) {
  const baseline = Math.min(middle(original), middle(previous));
  const margin = slower ? threshold(baseline) / 2 : 0;
  const deltas = current.map((value, i) => value - previous[i]);
  return (
    middle(current) <= baseline - margin &&
    deltas.reduce((sum, delta) => sum + delta, 0) <= 0 &&
    [0, 1].every(parity => deltas.filter((delta, i) => i % 2 === parity && delta > 0).length <= 1)
  );
}

function assessCrossCheck(report, trends) {
  const name = webkitCrossCheckFile(report, trends);
  assert.ok(name, 'Unexpected WebKit cross-check');
  const batch = report.crossCheck;
  const { comparisons } = checkConfirmation(report, [name], batch);
  assert.ok(Number.isSafeInteger(batch.wallMs) && batch.wallMs > 0, 'Invalid cross-check time');
  const label = name + ' elapsed';
  const current = batch.exports[name].samples;
  const reference = batch.previous.exports[name].samples;
  const original = report.confirmation.previous.exports[name].samples;
  const quiet = metrics.every(key => {
    const prior = reference[key].map(nanos);
    const fresh = current[key].map(nanos);
    const row = comparisons[name + ' ' + key];
    if (key === 'elapsed') return elapsedRecovered(original.elapsed.map(nanos), prior, fresh, row.slower);
    const before =
      key === 'validation' ? Math.min(middle(prior), middle(original.validation.map(nanos))) : middle(prior);
    return middle(fresh) - before < threshold(before) && row.slower <= row.rounds / 4;
  });
  if (quiet) {
    trends.comparisons[label].warn = false;
    trends.warnings = [];
  }
  trends.crossCheck = { label, comparisons, quiet, wallMs: batch.wallMs };
  trends.confirmationPairs += confirmationRounds;
  if (trends.confirmationMs !== null) trends.confirmationMs += batch.wallMs;
}

export function exportTrends(report, history = []) {
  const screen = screenExports(report, history);
  const { comparisons, groups, warnings: candidates, groupWarnings: groupCandidates, files } = screen;
  if (files.length === 0) assert.ok(!report.confirmation, 'Unexpected export confirmation');
  const repeated = files.length ? checkConfirmation(report, files, report.confirmation, screen) : undefined;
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
  const confirmationPairs = repeated?.pairs ?? 0;
  const skippedPairs = files.length * confirmationRounds - confirmationPairs;
  const trends = {
    version: report.version,
    reference: report.reference.version,
    comparisons,
    groups,
    candidates,
    groupCandidates,
    confirmationPairs,
    confirmationMs: wallMs ?? (files.length ? null : 0),
    warnings: decide(candidates, comparisons, repeated?.comparisons),
    groupWarnings: decide(groupCandidates, groups, repeated?.groups),
  };
  if (skippedPairs) trends.skippedPairs = skippedPairs;
  if (report.crossCheck !== undefined) assessCrossCheck(report, trends);
  return trends;
}

export function confirmationSummary(trends) {
  const count = trends.candidates.length + trends.groupCandidates.length;
  const confirmed = trends.warnings.length + trends.groupWarnings.length;
  const lines = [`Rechecked ${count} timing ${count === 1 ? 'signal' : 'signals'} and confirmed ${confirmed}.`];
  if (trends.confirmationPairs && trends.confirmationMs !== null)
    lines.push(
      `${trends.confirmationPairs} additional pairs took ${(trends.confirmationMs / 1000).toFixed(1)} s on this runner, including setup and download pauses.`,
    );
  if (trends.skippedPairs)
    lines.push(
      `Skipped ${trends.skippedPairs} pairs after the remaining measurements could no longer produce a warning.`,
    );
  if (trends.crossCheck) {
    const { label, comparisons, quiet, wallMs } = trends.crossCheck;
    const first = trends.comparisons[label].confirmation;
    const row = comparisons[label];
    const outcome = quiet ? 'The slowdown did not repeat.' : 'The warning stands.';
    lines.push(
      '',
      `WebKit measured ${label} at ${first.before} → ${first.after} ms in the first confirmation.`,
      `Fresh contexts took ${(wallMs / 1000).toFixed(1)} s for ${row.rounds} more pairs (${row.before} → ${row.after} ms). ${outcome}`,
    );
  }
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
