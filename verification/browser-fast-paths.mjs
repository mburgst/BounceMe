import assert from 'node:assert/strict';
import { preparePage } from './measure-browser.mjs';
import { download } from './browser-exports.mjs';

const count = 999999;
const bytes = count * Int32Array.BYTES_PER_ELEMENT;

const ready = page => page.locator('.live-status', { hasText: 'Ready' }).waitFor();
const requests = page => page.evaluate(() => window.workerRequests);
const median = times => Math.round(times.toSorted((a, b) => a - b)[Math.floor(times.length / 2)] * 10) / 10;

async function edit(page, action) {
  await action;
  await ready(page);
}

async function timedEdit(page, action) {
  const before = await requests(page);
  await edit(page, action());
  const sample = await page.evaluate(() => window.samples.at(-1));
  assert.equal(await requests(page), before + 1);
  assert.equal(sample.transferred, bytes, 'Expected just one changed waveform');
  assert.ok(sample.deferred && sample.fileBytes === 0);
  return sample.calculation;
}

// Compare with actual sample-by-sample work in the same worker. Allow
// 15 ms for allocation and timer noise, with a ceiling even on slow hosts.
function timing(label, times, control, ratio) {
  const controlMs = median(control);
  const limit = Math.min(350, Math.round(controlMs * ratio + 15));
  const medianMs = median(times);
  assert.ok(medianMs < limit, label + ' median ' + medianMs + ' ms exceeds ' + limit + ' ms');
  return { runs: times.length, medianMs, controlMs, limit };
}

async function periods(page) {
  const size = page.locator('#point-count');
  const cycles = page.locator('#pattern1-phases');
  await edit(page, page.locator('#pattern1-pattern').selectOption('SinusComplete'));
  await edit(page, size.fill('3'));
  const unit = await download(page, 'three-sample reference');
  assert.equal(unit.length, 12);
  assert.notEqual(unit.readInt32LE(0), unit.readInt32LE(4));
  await edit(page, size.fill(String(count)));
  const report = {};
  const constant = [],
    repeating = [],
    sequential = [];
  // All three cycle counts are coprime to the table length.
  for (const n of [2, 4, 1]) sequential.push(await timedEdit(page, () => cycles.fill(String(n))));
  for (let i = 0; i < 5; i++) {
    for (const [label, phases, period, times] of [
      ['constant', 0, 1, constant],
      ['repeated', 333333, 3, repeating],
    ]) {
      times.push(await timedEdit(page, () => cycles.fill(String(phases))));
      if (i !== 4) continue;
      const actual = await download(page, label);
      assert.equal(actual.length, bytes);
      for (let j = 0; j < count; j++) assert.equal(actual.readInt32LE(4 * j), unit.readInt32LE(4 * (j % period)));
      report[label] = { ...timing(label, times, sequential, 0.2), period, checked: count };
    }
  }
  await edit(page, cycles.fill('1'));
  return report;
}

async function extrema(page) {
  const a = await download(page, 'channel A');
  await edit(page, page.locator('#pattern-tab-1').click());
  const b = await download(page, 'channel B');
  assert.equal(a.length, bytes);
  assert.equal(b.length, bytes);
  assert.ok(!a.equals(b));
  await edit(page, page.locator('#mixer-toggle').click());
  const select = page.locator('#mix-mode');
  const report = {};
  const low = [],
    high = [],
    fractional = [];
  const gain = page.locator('#mix-gainA');
  await edit(page, select.selectOption('minimum'));
  for (let i = 0; i < 3; i++) fractional.push(await timedEdit(page, () => gain.press('ArrowLeft')));
  await edit(page, gain.press('End'));
  await edit(page, select.selectOption('maximum'));
  for (let i = 0; i < 5; i++) {
    for (const [mode, combine, times] of [
      ['minimum', Math.min, low],
      ['maximum', Math.max, high],
    ]) {
      times.push(await timedEdit(page, () => select.selectOption(mode)));
      if (i !== 4) continue;
      const actual = await download(page, mode);
      assert.equal(actual.length, bytes);
      for (let j = 0; j < bytes; j += 4)
        assert.equal(actual.readInt32LE(j), combine(a.readInt32LE(j), b.readInt32LE(j)));
      report[mode] = { ...timing(mode, times, fractional, 0.5), checked: count };
    }
  }
  return { report, b };
}

// Sample the chart after Svelte has applied each edit. Keep the final stop
// independent of the mixer by comparing its file to a direct channel download.
async function largeDrag(page, expected) {
  await edit(page, page.locator('#mix-mode').selectOption('crossfade'));
  const before = await requests(page);
  const stats = await page.evaluate(async () => {
    const slider = document.querySelector('#mix-crossfade');
    const chart = document.querySelector('.main-plot .wave-plot');
    const canvas = chart.querySelector('canvas');
    const buttons = document.querySelectorAll('.export-actions button');
    const metrics = document.querySelectorAll('.signal-metrics strong');
    // The additional crossfade control may have changed the plot height.
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const original = canvas.toDataURL();
    if (buttons.length !== 2 || metrics.length !== 4 || buttons[1].disabled) throw Error('Missing ready controls');
    const edits = 20;
    for (let i = 1; i <= edits; i++) {
      slider.value = String(80 + i);
      slider.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise(resolve => setTimeout(resolve, 10));
      if (
        !chart.classList.contains('plot-pending') ||
        chart.querySelector('.plot-empty') ||
        !chart.getAttribute('aria-label').includes('previous') ||
        getComputedStyle(canvas).opacity === '1'
      )
        throw Error('Previous drawing missing');
      if (
        [...buttons].some(button => !button.disabled) ||
        [...metrics].some(item => item.textContent.trim() !== '—')
      )
        throw Error('Stale export or statistics');
    }
    if (canvas.toDataURL() !== original) throw Error('Plot changed before completion');
    return { edits, original };
  });
  await ready(page);
  stats.requests = (await requests(page)) - before;
  assert.equal(stats.requests, 1);
  assert.equal(await page.locator('#mix-crossfade').inputValue(), '100');
  assert.equal(await page.locator('.main-plot .plot-pending').count(), 0);
  const current = await page.locator('.main-plot canvas').evaluate(canvas => canvas.toDataURL());
  assert.ok(stats.original !== current, 'Completed chart was not redrawn');
  assert.ok(expected.equals(await download(page, 'final crossfade stop')));
  return { edits: stats.edits, requests: stats.requests, retained: true, checked: count };
}

async function smallDrag(page) {
  await page.reload();
  await ready(page);
  await edit(page, page.locator('#mixer-toggle').click());
  await edit(page, page.locator('#mix-mode').selectOption('crossfade'));
  const stats = await page.evaluate(async () => {
    const slider = document.querySelector('#mix-crossfade');
    const phase = document
      .querySelector('#pattern1-phase-shift')
      .closest('.number-controls')
      .querySelector('[type=range]');
    const status = document.querySelector('.live-status');
    const buttons = document.querySelectorAll('.export-actions button');
    const before = window.workerRequests;
    const edits = 20;
    if (buttons.length !== 2 || [...buttons].some(button => button.disabled))
      throw Error('Missing enabled text actions');
    const responses = { phase: 0, balance: 0 };
    const start = performance.now();
    for (let i = 0; i < edits; i++) {
      const control = i % 2 ? phase : slider;
      control.value = String(20 + i);
      control.dispatchEvent(new Event('input', { bubbles: true }));
      await Promise.resolve();
      if ([...buttons].some(button => !button.disabled)) throw Error('Actions enabled during edit');
      await new Promise(resolve => setTimeout(resolve, 30));
      if (status.textContent.includes('Ready')) responses[i % 2 ? 'phase' : 'balance']++;
    }
    return {
      edits,
      responses,
      requests: window.workerRequests - before,
      elapsedMs: Math.round(performance.now() - start),
    };
  });
  await ready(page);
  assert.ok(
    stats.responses.phase > 0 && stats.responses.balance > 0 && stats.requests > 1,
    'Small drag never refreshed',
  );
  assert.equal(await page.locator('#pattern1-phase-shift').inputValue(), '39');
  assert.equal(await page.locator('#mix-crossfade').inputValue(), '38');
  await page.locator('#point-count').fill('');
  await page.locator('.main-plot .plot-empty').waitFor();
  assert.equal(await page.locator('.export-actions button:enabled').count(), 0);
  return stats;
}

export async function checkFastPaths(browser, url) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = [];
  page.on('pageerror', problem => errors.push(problem.message));
  try {
    await preparePage(page, url);
    await edit(page, page.locator('#export-format').selectOption('binary'));
    await edit(page, page.locator('#element-type').selectOption('int32'));
    await edit(page, page.locator('#minimum').fill('-999999'));
    await edit(page, page.locator('#maximum').fill('999999'));
    const waves = await periods(page);
    const { report, b } = await extrema(page);
    const large = await largeDrag(page, b);
    const small = await smallDrag(page);
    assert.deepEqual(errors, []);
    return { ...waves, ...report, large, small };
  } finally {
    await page.close();
  }
}
