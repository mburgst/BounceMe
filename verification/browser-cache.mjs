import assert from 'node:assert/strict';
import { preparePage } from './measure-browser.mjs';
import { workerSession, memory } from './browser-memory.mjs';
import { download } from './browser-exports.mjs';

const count = 999999;
const tableBytes = count * Int32Array.BYTES_PER_ELEMENT;
const MiB = 1024 * 1024;
const limits = { retainedBytes: 2 * MiB, minimumMixerSavings: 15 * MiB, fileOverhead: 4 * MiB };

const ready = page => page.locator('.live-status', { hasText: 'Ready' }).waitFor();
const requests = page => page.evaluate(() => window.workerRequests);
async function edit(page, action) {
  await action;
  await ready(page);
}
async function maximumTable(page) {
  await edit(page, page.locator('#point-count').fill(String(count)));
  assert.equal((await page.locator('.signal-metrics strong').first().innerText()).trim(), '999,999');
}

// Sample V8 backing stores after collection. Do not mix the cost of GC with UI timings.
async function mixerStops(page, cdp) {
  await maximumTable(page);
  const worker = await workerSession(page, cdp);
  const storage = async () => (await memory(worker)).backingStorageSize;
  const toggle = page.locator('#mixer-toggle');
  const fade = page.locator('#mix-crossfade');
  const baseline = await storage();
  const stops = [];
  for (const [tab, key] of [
    [0, 'Home'],
    [1, 'End'],
  ]) {
    await edit(page, page.locator('#pattern-tab-' + tab).click());
    await edit(page, toggle.click());
    await edit(page, page.locator('#mix-mode').selectOption('crossfade'));
    // Move away from any retained endpoint to populate the unrounded sources.
    await edit(page, fade.press('ArrowRight'));
    await edit(page, fade.press(key));
    const atStop = await storage();
    const before = await requests(page);
    const releases = await page.evaluate(() => window.workerReleases);
    await edit(page, toggle.click());
    await page.waitForFunction(n => window.workerReleases === n + 1, releases);
    await page.waitForTimeout(170); // Include the full edit debounce window.
    assert.equal(await requests(page), before, key + ' triggered another calculation');
    const off = await storage();
    assert.ok(atStop - off >= limits.minimumMixerSavings, key + ' retained mixer sources');
    assert.ok(off - baseline <= limits.retainedBytes, key + ' worker memory after mixer shutdown');
    stops.push({ key, atStop, off, freed: atStop - off });
  }
  return { baseline, stops };
}

async function deltaSwitch(page) {
  await edit(page, page.locator('#export-format').selectOption('binary'));
  await edit(page, page.locator('#element-type').selectOption('int32'));
  await edit(page, page.locator('#mixer-toggle').click());
  await edit(page, page.locator('#mix-mode').selectOption('add'));
  const delta = page.getByRole('checkbox', { name: /Delta values/ });
  await edit(page, delta.check());
  await maximumTable(page);
  const last = () => page.evaluate(() => window.samples.at(-1));
  assert.equal((await last()).transferred, 4 * tableBytes);
  const original = await download(page, 'fresh delta');
  const before = await requests(page);
  await edit(page, delta.uncheck());
  assert.equal(await requests(page), before + 1);
  const absolute = await last();
  assert.equal(absolute.transferred, 0, 'Absolute waveform retransferred');
  const values = await download(page, 'absolute mix');
  assert.equal(values.length, tableBytes);
  assert.equal(original.length, tableBytes);
  let sample = 0;
  for (let offset = 0; offset < tableBytes; offset += 4) {
    sample += original.readInt32LE(offset);
    assert.equal(values.readInt32LE(offset), sample);
  }
  await edit(page, delta.check());
  const restored = await last();
  assert.equal(restored.transferred, tableBytes);
  assert.ok(original.equals(await download(page, 'restored delta')));
  return { checkedValues: count, absoluteBytes: absolute.transferred, deltaBytes: restored.transferred };
}

async function oversizedExport(page, cdp) {
  const storage = async () => (await memory(method => cdp.send(method))).backingStorageSize;
  for (const [id, value] of [
    ['export-format', 'c'],
    ['element-type', 'int32'],
    ['number-base', 'hex'],
  ]) {
    await edit(page, page.locator('#' + id).selectOption(value));
  }
  await edit(page, page.locator('#mixer-toggle').click());
  await edit(page, page.locator('#mix-mode').selectOption('add'));
  const gain = page.locator('#mix-gainA');
  await edit(page, gain.press('Home'));
  await maximumTable(page);
  const baseline = await storage();
  const original = await download(page, 'large C export');
  assert.ok(original.length > 12_000_000);
  const before = await requests(page);
  for (const angle of ['45', '90']) {
    await edit(page, page.locator('#pattern1-phase-shift').fill(angle));
    const preview = await page.evaluate(() => window.samples.at(-1));
    assert.equal(preview.transferred, tableBytes);
    assert.equal(preview.fileBytes, 0);
    const repeated = await download(page, 'muted change ' + angle);
    assert.ok(repeated.equals(original));
  }
  const extraExports = (await requests(page)) - before - 2;
  assert.equal(extraExports, 0, 'Silent edits regenerated an oversized file');
  await page.waitForTimeout(1100); // Let download URLs expire before sampling.
  const active = await storage();
  assert.ok(active - baseline <= original.length + limits.fileOverhead, 'Extra copy of active file');
  await edit(page, gain.press('End'));
  const released = await storage();
  assert.ok(released - baseline <= limits.fileOverhead, 'Obsolete oversized file retained');
  const fresh = await download(page, 'unmuted change');
  assert.ok(!fresh.equals(original), 'Audible edit reused stale content');
  return { fileBytes: original.length, extraExports, baseline, active, released };
}

export async function checkCacheTransitions(browser, url) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const failures = [];
  page.on('pageerror', error => failures.push(error.message));
  try {
    await preparePage(page, url);
    const cdp = await page.context().newCDPSession(page);
    try {
      const mixer = await mixerStops(page, cdp);
      await page.reload();
      await ready(page);
      const delta = await deltaSwitch(page);
      await page.reload();
      await ready(page);
      const file = await oversizedExport(page, cdp);
      assert.deepEqual(failures, []);
      return { limits, mixer, delta, file };
    } finally {
      await cdp.detach();
    }
  } finally {
    await page.close();
  }
}
