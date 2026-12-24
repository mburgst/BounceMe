import { ready, median } from './browser-helpers.mjs';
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
  await page.getByRole('checkbox', { name: /Delta values/ }).uncheck();
  await ready(page);
  assert.equal(await page.locator('#point-count').inputValue(), '999999');
  const select = page.locator('#export-format');
  assert.deepEqual(
    (await select.locator('option').evaluateAll(options => options.map(o => o.value))).sort(),
    [...formats].sort(),
  );
  const source = formats.filter(name => name !== 'binary');
  const variants = [...source, ...source.map(name => name + '-hex'), 'binary'];
  return measureExports(page, variants);
}

/** Reuse the same timing and hash checks for signed files larger than the preview cache. */
export async function signedExports(page) {
  const stats = {};
  const wide = formats.filter(name => name !== 'binary' && name !== 'turbo');
  const variants = [...wide, ...wide.map(name => name + '-hex')];
  for (const [type, bound] of [
    ['int16', 30000],
    ['int32', 999999],
  ]) {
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
    const measurements = await measureExports(page, variants, type);
    for (const [key, row] of Object.entries(measurements)) stats[type + '-' + key] = row;
  }
  return stats;
}

async function measureExports(page, variants, signedType) {
  const stats = {};
  const select = page.locator('#export-format');
  const base = page.locator('#number-base');
  let numberBase = await base.inputValue();
  // Cycle through every format before repeating one to evict the small file cache.
  for (let round = 0; round < 3; round++) {
    for (const variant of variants) {
      const format = variant.split('-')[0];
      // Change base on the previous text format, outside the timed interval.
      const desired = variant.endsWith('-hex') ? 'hex' : 'decimal';
      if (numberBase !== desired) {
        await base.selectOption(desired);
        numberBase = desired;
        await ready(page);
      }
      // Separate consecutive browser downloads even on very fast runners.
      // Leave this pause outside both timing measurements.
      await page.waitForTimeout(250);
      const before = await page.evaluate(() => window.samples.length);
      const start = performance.now();
      await select.selectOption(format);
      await ready(page);
      if (format !== 'binary') assert.equal(await base.inputValue(), variant.endsWith('-hex') ? 'hex' : 'decimal');
      const bytes = await download(page, `${variant}, round ${round + 1} at ${page.url()}`);
      const elapsed = performance.now() - start;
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
      const row = (stats[variant] ??= {
        bytes: bytes.length,
        sha256,
        worker: [],
        validation: [],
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
      row.validation.push(result.totalValidationMs);
      row.elapsed.push(elapsed);
    }
  }

  return Object.fromEntries(
    Object.entries(stats).map(([name, row]) => [
      name,
      {
        bytes: row.bytes,
        sha256: row.sha256,
        samples: { worker: row.worker, validation: row.validation, elapsed: row.elapsed },
        worker: median(row.worker),
        validation: median(row.validation),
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
