import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const formats = ['csv', 'kick', 'turbo', 'acme', 'dasm', 'masm', 'c', 'java', 'javascript', 'binary'];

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

export async function fullExports(page) {
  const ready = page.locator('.live-status', { hasText: 'Ready' });
  await page.getByRole('checkbox', { name: /Delta values/ }).uncheck();
  await ready.waitFor();
  assert.equal(await page.locator('#point-count').inputValue(), '999999');
  const select = page.locator('#export-format');
  assert.deepEqual(
    (await select.locator('option').evaluateAll(options => options.map(o => o.value))).sort(),
    [...formats].sort(),
  );
  const stats = {};
  const source = formats.filter(name => name !== 'binary');
  const variants = [...source, ...source.map(name => name + '-hex'), 'binary'];
  const base = page.locator('#number-base');
  // Cycle through every format before repeating one to evict the small file cache.
  for (let round = 0; round < 3; round++) {
    for (const variant of variants) {
      const format = variant.split('-')[0];
      // Change base on the previous text format, outside the timed interval.
      if (variant === 'csv-hex' || variant === 'binary') {
        await base.selectOption(variant === 'binary' ? 'decimal' : 'hex');
        await ready.waitFor();
      }
      // Separate consecutive browser downloads even on very fast runners.
      // Leave this pause outside both timing measurements.
      await page.waitForTimeout(250);
      const before = await page.evaluate(() => window.samples.length);
      const start = performance.now();
      await select.selectOption(format);
      await ready.waitFor();
      if (format !== 'binary') assert.equal(await base.inputValue(), variant.endsWith('-hex') ? 'hex' : 'decimal');
      const bytes = await download(page, `${variant}, round ${round + 1} at ${page.url()}`);
      const elapsed = performance.now() - start;
      const replies = await page.evaluate(i => window.samples.slice(i), before);
      const result = replies.at(-1);
      assert.equal(result?.deferred, false, format + ' did not produce a new complete file');
      assert.equal(result.fileBytes, bytes.length, format);
      if (format === 'binary') assert.equal(bytes.length, 999999);
      else {
        assert.equal(replies[0].deferred, true, format);
        assert.ok(bytes.length >= 2 * 999999, format);
      }
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      const row = (stats[variant] ??= {
        bytes: bytes.length,
        sha256,
        worker: [],
        elapsed: [],
        initialMs: [],
        longestMs: [],
        slices: [],
      });
      row.longestMs.push(result.longestMs);
      row.slices.push(result.slices);
      row.initialMs.push(result.initialMs);
      assert.equal(row.sha256, sha256, 'Inconsistent ' + variant + ' download');
      row.worker.push(result.calculation);
      row.elapsed.push(elapsed);
    }
  }
  const median = values => Math.round(values.sort((a, b) => a - b)[1] * 10) / 10;
  return Object.fromEntries(
    Object.entries(stats).map(([name, row]) => [
      name,
      {
        bytes: row.bytes,
        sha256: row.sha256,
        worker: median(row.worker),
        elapsed: median(row.elapsed),
        initialMs: median(row.initialMs),
        longestMs: median(row.longestMs),
        slices: median(row.slices),
      },
    ]),
  );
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
        constructor(...args) {
          super(...args);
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
    const ready = page.locator('.live-status', { hasText: 'Ready' });
    await ready.waitFor();
    const count = alterPreview ? 257 : 256;
    if (alterPreview) {
      await page.locator('#point-count').fill(String(count));
      await ready.waitFor();
    }
    const workers = await page.evaluate(() => window.workerCount);
    await page.locator('#export-format').selectOption('binary');
    await page.getByRole('alert').getByText('Calculation interrupted').waitFor();
    assert.ok(await page.getByRole('button', { name: 'Download', exact: true }).isDisabled());
    await page.getByRole('button', { name: 'Retry calculation' }).click();
    await ready.waitFor();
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
