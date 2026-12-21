import assert from 'node:assert/strict';

const modes = ['average', 'crossfade', 'add', 'subtract', 'multiply', 'minimum', 'maximum'];

function median(values) {
  return Math.round(values.sort((a, b) => a - b)[1] * 10) / 10;
}

async function adjust(page, control, value) {
  await page.locator('#mix-' + control).evaluate((slider, value) => {
    slider.value = String(value);
    window.editStart = performance.now();
    slider.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
  await page.locator('.live-status', { hasText: 'Ready' }).waitFor();
}

/** Exercise the real controls, with one full output hash per mode outside the timed interval. */
export async function benchmarkMixer(page) {
  const ready = page.locator('.live-status', { hasText: 'Ready' });
  assert.equal(await page.locator('#point-count').inputValue(), '999999');
  await page.locator('#export-format').selectOption('csv');
  await ready.waitFor();
  await page.locator('#mixer-toggle').click();
  await ready.waitFor();
  await adjust(page, 'gainB', 70.7);
  const select = page.locator('#mix-mode');
  assert.deepEqual(await select.locator('option').evaluateAll(options => options.map(o => o.value)), modes);
  const stats = {};
  for (const mode of modes) {
    await select.selectOption(mode);
    await ready.waitFor();
    if (mode === 'crossfade') await adjust(page, 'crossfade', 36.3);
    const times = [],
      calculation = [];
    for (const level of [51.3, 33.7, 80.4]) {
      const before = await page.evaluate(hash => {
        window.hashNextMix = hash;
        return window.samples.length;
      }, level === 80.4);
      await adjust(page, 'gainA', level);
      const { sample, count, elapsed } = await page.evaluate(() => ({
        sample: window.samples.at(-1),
        count: window.samples.length,
        elapsed: performance.now() - window.editStart,
      }));
      assert.equal(count, before + 1, mode + ' worker replies');
      assert.equal(sample.transferred, 999999 * Int32Array.BYTES_PER_ELEMENT, mode + ' transfer');
      assert.ok(sample.deferred && sample.fileBytes === 0, mode + ' preview');
      times.push(elapsed);
      calculation.push(sample.calculation);
    }
    const sha256 = await page.evaluate(async () => {
      const values = window.mixToHash;
      delete window.mixToHash;
      if (!(values instanceof Int32Array) || values.length !== 999999) throw new Error('Missing mixer output');
      const hash = await crypto.subtle.digest('SHA-256', values);
      return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('');
    });
    stats[mode] = { runs: times.length, toReady: median(times), worker: median(calculation), sha256 };
  }
  return stats;
}
