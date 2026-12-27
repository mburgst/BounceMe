import { summarizeSamples } from './browser-samples.mjs';
import { canEndConfirmation, confirmationRounds, familyTrends } from './export-trends.mjs';
import { ready } from './browser-helpers.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const formats = ['csv', 'kick', 'turbo', 'acme', 'dasm', 'masm', 'c', 'java', 'javascript', 'binary'];

// One clock for both pages. Only work after a completed download can count
// toward the next gap. No preparation or waiting enters the timed interval.
export function downloadGap(now = () => performance.now()) {
  const intervalMs = 250;
  let deadline = now() + intervalMs;
  return {
    savedMs: 0,
    restart() {
      deadline = now() + intervalMs;
    },
    async wait(page) {
      let pause = Math.ceil(deadline - now());
      this.savedMs += intervalMs - Math.max(0, pause);
      while (pause > 0) {
        await page.waitForTimeout(pause);
        pause = Math.ceil(deadline - now());
      }
    },
  };
}

export async function download(page, label) {
  const button = page.getByRole('button', { name: 'Download', exact: true });
  const [file] = await Promise.all([page.waitForEvent('download'), button.click()]).catch(async error => {
    const state = await page
      .locator('.live-status')
      .innerText({ timeout: 2000 })
      .catch(() => 'unavailable');
    throw new Error(`Download failed for ${label} (status: ${state})`, { cause: error });
  });
  try {
    return await readFile(await file.path());
  } finally {
    await file.delete();
  }
}

async function prepareUnsigned(page) {
  await page.getByRole('checkbox', { name: /Delta values/ }).uncheck();
  await ready(page);
  assert.equal(await page.locator('#point-count').inputValue(), '999999');
  const select = page.locator('#export-format');
  assert.deepEqual(
    (await select.locator('option').evaluateAll(options => options.map(o => o.value))).sort(),
    [...formats].sort(),
  );
}

async function prepareSigned(page, type, bound) {
  await page.reload();
  await ready(page);
  for (const [id, value] of [
    ['minimum', -bound],
    ['maximum', bound],
    ['point-count', 999999],
  ]) {
    await page.locator('#' + id).fill(String(value));
    await ready(page);
  }
  await page.locator('#element-type').selectOption(type);
  await ready(page);
}

// Keep each pair sequential. Reverse the order at both round and batch
// boundaries without changing the order of samples within either build.
export async function pairedRounds(pair, measure, reverse = false) {
  assert.equal(pair.length, 2);
  const order = [];
  for (let round = 0; round < 3; round++) {
    const sequence = reverse ? [...pair].reverse() : pair;
    order.push(sequence.map(site => site.version));
    for (const site of sequence) await measure(site, round);
    reverse = !reverse;
  }
  return order;
}

export async function measureExports(pair, signedType) {
  const gap = downloadGap();
  const source = formats.filter(name => name !== 'binary' && !(signedType && name === 'turbo'));
  const variants = [...source, ...source.map(name => name + '-hex')];
  if (!signedType) variants.push('binary');
  const batch = pair.map(({ page, version, stats }) => ({ page, version, stats, rows: {}, gap }));
  const order = await pairedRounds(
    batch,
    async (build, round) => {
      const { page } = build;
      await page.bringToFront();
      if (round === 0) {
        if (signedType) await prepareSigned(page, signedType, signedType === 'int16' ? 30000 : 999999);
        else await prepareUnsigned(page);
      }
      await measureRound(build, variants, signedType, round);
    },
    signedType === 'int16',
  );
  for (const { stats, rows } of batch) {
    for (const [name, row] of Object.entries(rows)) stats.exports[name] = summarize(row);
  }
  console.log(signedType || 'unsigned', 'export download pauses saved (ms)', gap.savedMs);
  return order;
}

async function measureRound({ page, rows: stats, gap }, variants, signedType, round) {
  const select = page.locator('#export-format');
  const base = page.locator('#number-base');
  let numberBase = await base.inputValue();
  // Cycle through every format before repeating one to evict the small file cache.
  for (const variant of variants) {
    const format = variant.split('-')[0];
    // Change base on the previous text format, outside the timed interval.
    const desired = variant.endsWith('-hex') ? 'hex' : 'decimal';
    if (numberBase !== desired) {
      await base.selectOption(desired);
      numberBase = desired;
      await ready(page);
    }
    await gap.wait(page);
    const before = await page.evaluate(() => window.samples.length);
    const start = performance.now();
    await select.selectOption(format);
    await ready(page);
    if (format !== 'binary') assert.equal(await base.inputValue(), variant.endsWith('-hex') ? 'hex' : 'decimal');
    const bytes = await download(page, `${variant}, round ${round + 1} at ${page.url()}`);
    const elapsed = performance.now() - start;
    gap.restart();
    const replies = await page.evaluate(i => window.samples.slice(i), before);
    const result = replies.at(-1);
    assert.equal(result?.deferred, false, format + ' did not produce a new complete file');
    assert.equal(result.fileBytes, bytes.length, format);
    if (signedType) {
      assert.equal(result.elementType, signedType);
      assert.ok(result.minimum < 0 && result.maximum > 0, 'Expected both signs for ' + variant);
    }
    if (format === 'binary') assert.equal(bytes.length, 999999);
    else {
      assert.equal(replies[0].deferred, true, format);
      assert.ok(bytes.length >= 2 * 999999, format);
    }
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const name = signedType ? signedType + '-' + variant : variant;
    const row = (stats[name] ??= {
      bytes: bytes.length,
      sha256,
      worker: [],
      validation: [],
      elapsed: [],
      initialMs: [],
      longestMs: [],
      previewLongestMs: [],
      slices: [],
    });
    row.previewLongestMs.push(Math.max(0, ...replies.slice(0, -1).map(reply => reply.longestMs)));
    row.longestMs.push(result.longestMs);
    row.slices.push(result.slices);
    row.initialMs.push(result.initialMs);
    assert.equal(row.sha256, sha256, 'Inconsistent ' + name + ' download');
    assert.equal(row.bytes, bytes.length, 'Inconsistent ' + name + ' download size');
    row.worker.push(result.calculation);
    row.validation.push(result.totalValidationMs);
    row.elapsed.push(elapsed);
  }
}

function summarize(row) {
  const { bytes, sha256, ...samples } = row;
  return { bytes, sha256, ...summarizeSamples('exports', samples) };
}

// ExportHistory keeps at most 4 MiB including preview text. Check the actual
// downloads from both builds. If even one file might fit, clear both histories.
// Oversized files survive only as the active output, so repeatFile still
// switches formats and measureRound requires fresh worker responses.
export function needsWaveformReset(builds, names) {
  return builds.some(({ rows }) =>
    names.some(name => {
      const bytes = rows[name]?.bytes;
      return !Number.isSafeInteger(bytes) || bytes <= 4 * 1024 * 1024;
    }),
  );
}

async function setCount(page, count) {
  await page.locator('#point-count').fill(String(count));
  await ready(page);
}

async function prepareRecheck(page, type, round) {
  await page.bringToFront();
  if (round === 0) {
    if (type) return prepareSigned(page, type, type === 'int16' ? 30000 : 999999);
    await page.reload();
    await ready(page);
    await setCount(page, 999999);
    await prepareUnsigned(page);
  } else {
    await setCount(page, 999998);
    await setCount(page, 999999);
  }
}

async function repeatFile(build, name, type, round) {
  const { page } = build;
  await page.bringToFront();
  const variant = type ? name.slice(type.length + 1) : name;
  const format = variant.split('-')[0];
  const select = page.locator('#export-format');
  const previous = await select.inputValue();
  // A single candidate may repeat the selected format or follow binary.
  // Always time an actual format switch with an available base selector.
  if (previous === format || previous === 'binary') {
    await select.selectOption(format === 'kick' ? 'csv' : 'kick');
    await ready(page);
  }
  await measureRound(build, [variant], type, round);
}

async function measureRecheckRound(sequence, active, type, round, changedType) {
  const reset = !changedType && needsWaveformReset(sequence, active);
  if (changedType || reset) {
    for (const { page } of sequence) await prepareRecheck(page, type, changedType ? 0 : round);
  }
  // Measure corresponding files back-to-back to limit drift within a pair.
  for (const name of active) {
    for (const build of sequence) await repeatFile(build, name, type, round);
  }
  return reset ? sequence.length : 0;
}

function samplesFor({ rows }) {
  return Object.fromEntries(
    Object.entries(rows).map(([name, { bytes, sha256, ...samples }]) => [name, { bytes, sha256, samples }]),
  );
}

// The independent WebKit cross-check has no screening pass and always runs in full.
/** @param {ReturnType<typeof import('./export-trends.mjs').screenExports>} [screen] */
export async function confirmExports(pair, files, screen, measure = measureRecheckRound) {
  if (!files.length) return undefined;
  const started = performance.now();
  const gap = downloadGap();
  const builds = pair.map(({ page, version }) => ({ page, version, rows: {}, gap }));
  const sequences = Array.from({ length: confirmationRounds }, (_, i) => (i % 2 ? [...builds].reverse() : builds));
  const stopped = {};
  let longest = 0;
  let waveformResets = 0;
  const samples = () => ({ previous: { exports: samplesFor(builds[0]) }, exports: samplesFor(builds[1]) });
  const batches = ['', 'int16', 'int32'].map(type => ({
    type,
    names: files.filter(name => (name.match(/^(int16|int32)-/)?.[1] ?? '') === type),
  }));
  // Group totals require the same two rounds from every type before we can
  // stop any member. Otherwise finish one type at a time as before.
  const grouped = screen?.groupWarnings.length;
  const stride = grouped ? 2 : 1;
  let previousType;
  for (const series of grouped ? [batches] : batches.map(batch => [batch])) {
    for (let first = 0; first < confirmationRounds; first += stride) {
      const measured = [];
      for (const { type, names } of series) {
        const active = names.filter(name => !Object.hasOwn(stopped, name));
        if (!active.length) continue;
        for (let round = first; round < first + stride; round++) {
          waveformResets += await measure(sequences[round], active, type, round, previousType !== type);
          previousType = type;
        }
        measured.push(...active);
      }
      if (!measured.length) break;
      const completed = first + stride;
      longest = Math.max(longest, completed);
      if (!screen || completed < 2 || completed === confirmationRounds) continue;
      const groups = grouped ? familyTrends(samples(), true) : {};
      for (const name of measured) {
        if (canEndConfirmation(screen, name, builds[0].rows[name], builds[1].rows[name], groups))
          stopped[name] = completed;
      }
    }
  }
  return {
    order: sequences.slice(0, longest).map(sequence => sequence.map(build => build.version)),
    ...(Object.keys(stopped).length ? { stopped } : {}),
    ...samples(),
    waveformResets,
    downloadPauseSavedMs: gap.savedMs,
    wallMs: Math.round(performance.now() - started),
  };
}

export async function checkRecovery(browser, url) {
  return { payload: await recoverBinary(browser, url, false), preview: await recoverBinary(browser, url, true) };
}

async function recoverBinary(browser, url, alterPreview) {
  const page = await browser.newPage();
  try {
    await page.addInitScript(alterPreview => {
      let damaged = false;
      window.workerCount = 0;
      window.Worker = class extends window.Worker {
        constructor(url, options) {
          super(url, options);
          window.workerCount++;
          this.addEventListener('message', ({ data }) => {
            const file = data.snapshot?.exported;
            if (file?.isBinary && !damaged) {
              if (alterPreview) data.snapshot.previewText = data.snapshot.previewText.replace('  FF', '  00');
              else file.bytes = file.bytes.slice(1);
              damaged = true;
            }
          });
        }
      };
    }, alterPreview);
    await page.goto(url);
    await ready(page);
    const count = alterPreview ? 257 : 256;
    if (alterPreview) {
      await page.locator('#point-count').fill(String(count));
      await ready(page);
    }
    const workers = await page.evaluate(() => window.workerCount);
    await page.locator('#export-format').selectOption('binary');
    await page.getByRole('alert').getByText('Calculation interrupted').waitFor();
    assert.ok(await page.getByRole('button', { name: 'Download', exact: true }).isDisabled());
    await page.getByRole('button', { name: 'Retry calculation' }).click();
    await ready(page);
    assert.equal(await page.evaluate(() => window.workerCount), workers + 1);
    const bytes = await download(page, 'binary recovery');
    assert.equal(bytes.length, count);
    assert.equal(bytes[0], 255);
    return {
      rejected: alterPreview ? 'altered binary preview' : 'truncated binary',
      recoveredBytes: bytes.length,
    };
  } finally {
    await page.close();
  }
}
