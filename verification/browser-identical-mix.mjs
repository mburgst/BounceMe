import assert from 'node:assert/strict';
import { download } from './browser-exports.mjs';
import { edit, ready, requests } from './browser-helpers.mjs';
import { memory, workerSession } from './browser-memory.mjs';
import { preparePage } from './measure-browser.mjs';

async function binary(page) {
  await edit(page, page.locator('#export-format').selectOption('binary'));
  await edit(page, page.locator('#element-type').selectOption('int32'));
}

async function stalledPreview(page) {
  await binary(page);
  await edit(page, page.locator('#pattern-tab-1').click());
  const reference = await download(page, 'unmixed B');
  await edit(page, page.locator('#mixer-toggle').click());
  await edit(page, page.locator('#mix-mode').selectOption('crossfade'));
  const slider = page.locator('#mix-crossfade');
  const before = await requests(page);
  await page.evaluate(() => {
    window.holdPreview = true;
  });
  await slider.press('Home');
  await page.waitForFunction(() => !!window.resumePreview);
  await slider.press('End');
  assert.equal(await page.locator('.export-actions button:enabled').count(), 0);
  // Hold a real response past the grace period. A retry of the old position
  // would produce a third request or leave the page pending for a minute.
  await page.waitForFunction(() => window.workerStarts > 1, undefined, { timeout: 10000 });
  await ready(page);
  await page.evaluate(() => window.resumePreview());
  const lifecycle = await page.evaluate(() => ({ starts: window.workerStarts, stops: window.workerStops }));
  const sent = (await requests(page)) - before;
  assert.deepEqual(lifecycle, { starts: 2, stops: 1 });
  assert.equal(sent, 2);
  assert.equal(await slider.inputValue(), '100');
  assert.ok(reference.equals(await download(page, 'recovered B')), 'Obsolete preview changed the file');
  return { ...lifecycle, sent, checked: reference.length / 4 };
}

async function identicalInputs(page) {
  await binary(page);
  const count = page.locator('#point-count');
  const size = 999999;
  const bytes = size * Int32Array.BYTES_PER_ELEMENT;
  await edit(page, count.fill(String(size)));
  const reference = await download(page, 'unmixed A');
  assert.equal(reference.length, bytes);
  // Discard the worker and any cached files before testing the identical mix.
  await page.reload();
  await ready(page);
  await binary(page);
  const first = await page.locator('#pattern1-pattern').inputValue();
  await edit(page, page.locator('#pattern-tab-1').click());
  await edit(page, page.locator('#pattern2-pattern').selectOption(first));
  await edit(page, page.locator('#mixer-toggle').click());
  const cdp = await page.context().newCDPSession(page);
  try {
    const worker = await workerSession(page, cdp);
    const baseline = await memory(worker);
    await edit(page, count.fill(String(size)));
    const sample = await page.evaluate(() => window.samples.at(-1));
    assert.equal(sample.arrays, 1);
    assert.equal(sample.transferred, bytes);
    const before = await requests(page);
    const modes = ['minimum', 'maximum', 'crossfade', 'average'];
    const select = page.locator('#mix-mode');
    for (const mode of modes) {
      await edit(page, select.selectOption(mode));
      assert.equal(await select.inputValue(), mode);
    }
    const growth = (await memory(worker)).backingStorageSize - baseline.backingStorageSize;
    assert.ok(Math.abs(growth - bytes) < 1024 * 1024, 'Expected one worker waveform, grew by ' + growth);
    const extraRequests = (await requests(page)) - before;
    assert.equal(extraRequests, 0, 'Equivalent modes triggered a calculation');
    assert.ok(reference.equals(await download(page, 'identical channels')), 'Changed unity mix');
    return { checked: size, modes, transferred: sample.transferred, growth, extraRequests };
  } finally {
    await cdp.detach();
  }
}

export async function checkMixerRecovery(browser, url) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await preparePage(page, url);
    const recovery = await stalledPreview(page);
    await page.reload();
    await ready(page);
    const identical = await identicalInputs(page);
    assert.deepEqual(errors, []);
    return { recovery, identical };
  } finally {
    await page.close();
  }
}
