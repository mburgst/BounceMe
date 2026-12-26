import assert from 'node:assert/strict';
import { download } from './browser-exports.mjs';
import { edit, median, ready, requests, timedEdit } from './browser-helpers.mjs';
import { memory, workerSession } from './browser-memory.mjs';
import { preparePage } from './measure-browser.mjs';

const count = 999999;

async function gainTrials(page) {
  const control = page.locator('#mix-gainA');
  const times = [];
  for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowLeft']) {
    times.push(await timedEdit(page, () => control.press(key)));
  }
  await edit(page, control.press('ArrowRight'));
  return median(times);
}

async function silentPartner(page) {
  const points = page.locator('#point-count');
  const gain = page.locator('#mix-gainB');
  await edit(page, points.fill('3'));
  await edit(page, page.locator('#mixer-toggle').click());
  await edit(page, gain.press('Home'));
  const unit = await download(page, 'three-sample average with B muted');
  assert.equal(unit.length, 12);
  await edit(page, page.locator('#pattern1-phases').fill('333333'));
  await edit(page, points.fill(String(count)));
  await edit(page, gain.press('End'));
  const cdp = await page.context().newCDPSession(page);
  try {
    const worker = await workerSession(page, cdp);
    const storage = async () => (await memory(worker)).backingStorageSize;
    const fullMs = await gainTrials(page);
    const full = await storage();
    const original = await download(page, 'original full mix');
    assert.equal(original.length, count * 4);
    await edit(page, gain.press('Home'));
    const mutedMs = await gainTrials(page);
    const muted = await storage();
    const limitMs = Math.min(350, Math.round(fullMs * 0.5 + 15));
    assert.ok(mutedMs < limitMs, 'Silent partner median ' + mutedMs + ' ms exceeds ' + limitMs + ' ms');
    assert.ok(full - muted >= 7 * 1024 * 1024, 'Silent partner retained raw data');
    const result = await download(page, 'expanded muted mix');
    assert.equal(result.length, count * 4);
    for (let i = 0; i < count; i++) assert.equal(result.readInt32LE(i * 4), unit.readInt32LE((i % 3) * 4));
    await edit(page, gain.press('End'));
    const restored = await storage();
    assert.ok(Math.abs(restored - full) < 1024 * 1024, 'Unexpected storage after restoring B');
    assert.ok(original.equals(await download(page, 'restored full mix')), 'Unmuting B changed the original file');
    return { fullMs, mutedMs, limitMs, full, muted, restored, freed: full - muted, checked: count };
  } finally {
    await cdp.detach();
  }
}

async function equalSubtraction(page) {
  const first = await page.locator('#pattern1-pattern').inputValue();
  await edit(page, page.locator('#pattern-tab-1').click());
  await edit(page, page.locator('#pattern2-pattern').selectOption(first));
  await edit(page, page.locator('#pattern2-phases').fill('333333'));
  await edit(page, page.locator('#mix-mode').selectOption('subtract'));
  const before = await requests(page);
  // Dispatch each pair in one edit. Sequential single-slider changes would
  // legitimately need a different waveform between the two positions.
  for (const value of ['75', '43.1', '0', '100']) {
    await page.evaluate(level => {
      for (const key of ['gainA', 'gainB']) {
        const slider = document.querySelector('#mix-' + key);
        if (!(slider instanceof HTMLInputElement)) throw Error('Missing ' + key + ' slider');
        slider.value = level;
        slider.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }, value);
    await page.waitForTimeout(160);
    await ready(page);
    assert.equal(await page.locator('#mix-gainA').inputValue(), value);
    assert.equal(await page.locator('#mix-gainB').inputValue(), value);
  }
  const extraRequests = (await requests(page)) - before;
  assert.equal(extraRequests, 0, 'Matching subtraction levels triggered a new calculation');
  const result = await download(page, 'subtraction midpoint');
  assert.equal(result.length, count * 4);
  for (let i = 0; i < count; i++) assert.equal(result.readInt32LE(i * 4), 128);
  return { extraRequests, checked: count };
}

export async function checkMutedMix(browser, url) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await preparePage(page, url);
    await edit(page, page.locator('#export-format').selectOption('binary'));
    await edit(page, page.locator('#element-type').selectOption('int32'));
    const silent = await silentPartner(page);
    const subtraction = await equalSubtraction(page);
    assert.deepEqual(errors, []);
    return { silent, subtraction };
  } finally {
    await page.close();
  }
}
