import { metrics, summarizeSamples } from './browser-samples.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { ready } from './browser-helpers.mjs';
import { download, pairedRounds } from './browser-exports.mjs';

// Pin the public file and preview boundaries independently of application code.
const counts = [8191, 8192, 8193, 32768, 65536];
const formats = ['c', 'csv', 'java', 'masm'];

// Start the download gap after the preceding case has fully finished. The
// next preview can use this time. Keep it outside the download measurement.
export function remainingDownloadPause(previewMs) {
  return Math.max(0, Math.ceil(250 - previewMs));
}

async function measure(page, count, label) {
  const preparing = performance.now();
  // A new count invalidates the previous output and its download history.
  const before = await page.evaluate(() => window.samples.length);
  await page.locator('#point-count').fill(String(count));
  await ready(page);
  const preview = await page.evaluate(i => window.samples.slice(i), before);
  assert.equal(preview.length, 1, label);
  const first = preview[0];
  const deferred = count > 8192;
  assert.equal(first.deferred, deferred, label);
  assert.equal(first.previewCount, Math.min(count, 8192), label);
  assert.equal(first.elementType, 'int32', label);
  assert.ok(first.minimum < 0 && first.maximum > 0, label);
  const pause = remainingDownloadPause(performance.now() - preparing);
  if (pause) await page.waitForTimeout(pause);
  const start = performance.now();
  const bytes = await download(page, label);
  const elapsed = performance.now() - start;
  const replies = await page.evaluate(i => window.samples.slice(i), before + 1);
  assert.equal(replies.length, Number(deferred), label);
  const file = replies[0] ?? first;
  assert.equal(file.deferred, false, label);
  assert.equal(file.fileBytes, bytes.length, label);
  if (deferred) {
    assert.equal(first.fileBytes, 0, label);
    assert.equal(file.transferred, 0, label);
  }
  return {
    bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    deferred,
    previewWorker: first.calculation,
    previewValidation: first.totalValidationMs,
    fileWorker: replies[0]?.calculation ?? 0,
    fileValidation: replies[0]?.totalValidationMs ?? 0,
    longestMs: Math.max(first.longestMs, file.longestMs),
    elapsed,
  };
}

function summarize(rows) {
  assert.equal(rows.length, 3);
  const { sha256, bytes, deferred } = rows[0];
  assert.ok(rows.every(row => row.sha256 === sha256 && row.bytes === bytes && row.deferred === deferred));
  const samples = Object.fromEntries(metrics.boundaries.map(key => [key, rows.map(row => row[key])]));
  return { sha256, bytes, deferred, ...summarizeSamples('boundaries', samples) };
}

async function runBatch({ page, rows }) {
  await page.bringToFront();
  await page.reload();
  await ready(page);
  for (const [id, value] of [
    ['minimum', '-999999'],
    ['maximum', '999999'],
  ]) {
    await page.locator('#' + id).fill(value);
    await ready(page);
  }
  await page.locator('#element-type').selectOption('int32');
  await ready(page);
  for (const format of formats) {
    await page.locator('#export-format').selectOption(format);
    await ready(page);
    const base = format === 'masm' ? 'hex' : 'decimal';
    await page.locator('#number-base').selectOption(base);
    await ready(page);
    for (const count of format === 'java' ? [4096, 4097, ...counts] : counts) {
      const label = [format, base, count].join('/');
      (rows[label] ??= []).push(await measure(page, count, label));
    }
  }
}

export async function measureBoundaries(pair) {
  const batch = pair.map(site => ({ ...site, rows: {} }));
  const order = await pairedRounds(batch, runBatch, true);
  for (const { stats, rows } of batch) {
    stats.boundaries = Object.fromEntries(
      Object.entries(rows).map(([name, samples]) => [name, summarize(samples)]),
    );
    assert.equal(Object.keys(stats.boundaries).length, 22);
  }
  for (const [label, current] of Object.entries(pair[1].stats.boundaries)) {
    const previous = pair[0].stats.boundaries[label];
    assert.equal(current.sha256, previous.sha256, label);
    assert.equal(current.bytes, previous.bytes, label);
  }
  return order;
}
