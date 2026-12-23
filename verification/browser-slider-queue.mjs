import { memory, workerSession } from './browser-memory.mjs';
import assert from 'node:assert/strict';
import { preparePage } from './measure-browser.mjs';
import { download } from './browser-exports.mjs';
import { edit, ready, requests, median, timedEdit } from './browser-helpers.mjs';

async function drag(page, size, gap, edits) {
  await edit(page, page.locator('#point-count').fill(String(size)));
  // A full-level stop is identical to selecting B directly. Capture that
  // file before holding any deliveries for the drag.
  const slider = page.locator('#mix-crossfade');
  await edit(page, slider.press('End'));
  const reference = await download(page, 'reference B');
  assert.equal(reference.length, size * 4);
  await edit(page, slider.press('Home'));
  const before = await requests(page);
  await slider.evaluate(control => {
    window.holdPreview = true;
    control.value = '20';
    control.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.waitForFunction(() => !!window.resumePreview);
  // Deterministically simulate a worker that is slower than the controls.
  // The actual worker produced the reply and the app still validates it.
  await slider.evaluate(
    async (control, { gap, edits }) => {
      for (let i = 1; i <= edits; i++) {
        control.value = String(100 - edits + i);
        control.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise(resolve => setTimeout(resolve, gap));
        if (document.querySelector('.export-actions button:enabled')) throw Error('Stale action during drag');
      }
      await new Promise(resolve => setTimeout(resolve, 150));
    },
    { gap, edits },
  );
  assert.equal(await requests(page), before + 1, 'More than one in-flight request');
  await page.evaluate(() => window.resumePreview());
  await ready(page);
  const sent = (await requests(page)) - before;
  assert.equal(sent, 2, 'Only the first and final slider values should reach the worker');
  const lifecycle = await page.evaluate(() => ({ starts: window.workerStarts, stops: window.workerStops }));
  assert.deepEqual(lifecycle, { starts: 1, stops: 0 }, 'Worker cache lost');
  assert.equal(await slider.inputValue(), '100');
  assert.ok(reference.equals(await download(page, 'queued final level')), 'Final file differs from B');
  return { size, gapMs: gap, edits: edits + 1, sent, ...lifecycle, checked: size };
}

async function measurePeriods(page) {
  const cdp = await page.context().newCDPSession(page);
  try {
    const worker = await workerSession(page, cdp);
    const storage = async () => (await memory(worker)).backingStorageSize;
    const full = await storage();
    await edit(page, page.locator('#pattern1-phases').fill('333333'));
    const one = await storage();
    await edit(page, page.locator('#pattern-tab-1').click());
    await edit(page, page.locator('#pattern2-phases').fill('111111'));
    const both = await storage();
    const minimum = 7 * 1024 * 1024;
    assert.ok(full - one >= minimum, 'Channel A retained its full raw buffer');
    assert.ok(one - both >= minimum, 'Channel B retained its full raw buffer');
    return { full, one, both, freed: full - both };
  } finally {
    await cdp.detach();
  }
}

async function periodicMix(page) {
  await page.reload();
  await ready(page);
  await edit(page, page.locator('#export-format').selectOption('binary'));
  await edit(page, page.locator('#element-type').selectOption('int32'));
  await edit(page, page.locator('#point-count').fill('9'));
  await edit(page, page.locator('#pattern1-phases').fill('3'));
  await edit(page, page.locator('#mixer-toggle').click());
  const gain = page.locator('#mix-gainA');
  await edit(page, gain.press('ArrowLeft'));
  const unit = await download(page, 'single joint period');
  assert.equal(unit.length, 36);
  await edit(page, page.locator('#point-count').fill('999999'));
  const trials = async () => {
    const times = [];
    for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowLeft']) {
      times.push(await timedEdit(page, () => gain.press(key)));
    }
    await edit(page, gain.press('ArrowRight'));
    return median(times);
  };
  await edit(page, page.locator('#pattern1-phases').fill('1'));
  const fullMs = await trials();
  const storage = await measurePeriods(page);
  const periodicMs = await trials();
  const limitMs = Math.min(350, Math.round(fullMs * 0.5 + 15));
  assert.ok(periodicMs < limitMs, 'Joint period median ' + periodicMs + ' ms exceeds ' + limitMs + ' ms');
  const result = await download(page, 'expanded joint period');
  assert.equal(result.length, 999999 * 4);
  for (let i = 0; i < 999999; i++) assert.equal(result.readInt32LE(i * 4), unit.readInt32LE((i % 9) * 4));
  return { fullMs, periodicMs, limitMs, storage, checked: 999999 };
}

export async function checkSliderQueue(browser, url) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await preparePage(page, url);
    await edit(page, page.locator('#export-format').selectOption('binary'));
    await edit(page, page.locator('#element-type').selectOption('int32'));
    await edit(page, page.locator('#mixer-toggle').click());
    await edit(page, page.locator('#mix-mode').selectOption('crossfade'));
    const drags = [];
    for (const [size, gap, edits] of [
      [256, 30, 20],
      [8192, 16, 24],
      [8193, 8, 24],
      [65536, 30, 24],
      [999999, 140, 5],
    ]) {
      drags.push(await drag(page, size, gap, edits));
    }
    const periods = await periodicMix(page);
    assert.deepEqual(errors, []);
    return { drags, periods };
  } finally {
    await page.close();
  }
}
