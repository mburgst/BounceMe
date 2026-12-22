import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { preparePage } from './measure-browser.mjs';
import { download } from './browser-exports.mjs';

const count = 999999;
const limitMs = 50;
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
function median(values) {
  return Math.round([...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] * 10) / 10;
}

export function updateStats(rows, label, rate) {
  const frameLimitMs = rate === 1 ? 200 : 400;
  assert.equal(rows.length, 3);
  for (const row of rows) {
    assert.ok(
      row.validationMs >= 0 && row.longestMs >= row.validationMs && row.frameMs >= row.longestMs,
      `${label} incomplete timing sample`,
    );
  }
  const longestMs = median(rows.map(row => row.validationMs));
  const includingUiMs = median(rows.map(row => row.longestMs));
  const frameMs = median(rows.map(row => row.frameMs));
  const slices = median(rows.map(row => row.slices));
  assert.ok(longestMs < limitMs, `${label} validation ran for ${longestMs} ms (median longest task)`);
  assert.ok(includingUiMs < limitMs, `${label} including UI work ran for ${includingUiMs} ms`);
  assert.ok(frameMs < frameLimitMs, `${label} took ${frameMs} ms to reach the next frame pair`);
  assert.ok(slices >= 1);
  return { runs: rows.length, longestMs, includingUiMs, frameMs, frameLimitMs, slices };
}

/** Force a fresh four-array response before each download. Time only the work
 * between actual scheduling boundaries, not the browser's wait to resume. */
async function binaryTrials(page, ready, rate) {
  const input = page.locator('#point-count');
  const previews = [],
    files = [];
  let sha256;
  for (let i = 0; i < 3; i++) {
    await input.fill('128');
    await ready.waitFor();
    const before = await page.evaluate(() => {
      window.measureFrames = true;
      return window.samples.length;
    });
    await input.fill(String(count));
    await ready.waitFor();
    await page.waitForFunction(i => window.samples[i]?.frameMs > 0, before);
    const bytes = await download(page, `Int32 mix, CPU rate ${rate}`);
    await page.waitForFunction(i => window.samples[i]?.frameMs > 0, before + 1);
    assert.equal(bytes.length, count * 4);
    const hash = digest(bytes);
    sha256 ??= hash;
    assert.equal(hash, sha256);
    const replies = await page.evaluate(i => {
      window.measureFrames = false;
      return window.samples.slice(i);
    }, before);
    assert.equal(replies.length, 2);
    const [preview, file] = replies;
    assert.ok(preview.deferred && preview.fileBytes === 0);
    assert.equal(preview.transferred, 4 * count * 4);
    assert.ok(!file.deferred && file.fileBytes === bytes.length);
    assert.equal(file.transferred, 0);
    previews.push(preview);
    files.push(file);
  }
  return {
    rate,
    sha256,
    preview: updateStats(previews, 'Int32 preview', rate),
    binary: updateStats(files, 'Int32 file', rate),
  };
}

async function measureInt32(page, ready) {
  const cdp = await page.context().newCDPSession(page);
  try {
    await page.locator('#export-format').selectOption('binary');
    await ready.waitFor();
    await page.locator('#element-type').selectOption('int32');
    await ready.waitFor();
    for (const [id, value] of [
      ['minimum', '-999999'],
      ['maximum', '999999'],
    ]) {
      await page.locator('#' + id).fill(value);
      await ready.waitFor();
    }
    await page.locator('#mixer-toggle').click();
    await ready.waitFor();
    await page.locator('#mix-mode').selectOption('add');
    await ready.waitFor();
    await page.getByRole('checkbox', { name: /Delta values/ }).check();
    await ready.waitFor();
    const normal = await binaryTrials(page, ready, 1);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const slowed = await binaryTrials(page, ready, 4);
    assert.equal(slowed.sha256, normal.sha256, 'CPU rate changed the Int32 file');
    return { normal, slowed };
  } finally {
    try {
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    } finally {
      await cdp.detach();
    }
  }
}

/** Use Chromium's own ClipboardItem and Blob. Replace only the clipboard destination
 * so a test can never overwrite the system clipboard or depend on OS permissions. */
async function measureClipboard(page, ready) {
  await page.reload();
  await ready.waitFor();
  for (const [id, value] of [
    ['export-format', 'c'],
    ['element-type', 'int32'],
    ['number-base', 'hex'],
  ]) {
    await page.locator('#' + id).selectOption(value);
    await ready.waitFor();
  }
  await page.locator('#point-count').fill(String(count));
  await ready.waitFor();
  await page.evaluate(() => {
    window.copySamples = [];
    window.largeDecodes = 0;
    const decode = TextDecoder.prototype.decode;
    TextDecoder.prototype.decode = function (...args) {
      if (args[0]?.byteLength > 1_000_000) window.largeDecodes++;
      return decode.apply(this, args);
    };
    async function record(blob, path, ms) {
      const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
      const sha256 = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('');
      window.copySamples.push({ path, ms, sha256, bytes: blob.size });
    }
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        async write(items) {
          const start = performance.now();
          if (items.length !== 1 || !(items[0] instanceof ClipboardItem)) throw Error('Missing clipboard item');
          const blob = await items[0].getType('text/plain');
          await record(blob, 'item', performance.now() - start);
        },
        async writeText(text) {
          await record(new Blob([text]), 'text', null);
        },
      },
    });
  });
  const before = await page.evaluate(() => window.workerRequests);
  const copy = page.getByRole('button', { name: 'Copy', exact: true });
  for (let i = 0; i < 5; i++) {
    if (i === 4) {
      assert.equal(await page.evaluate(() => window.largeDecodes), 0, 'Copied UTF-8 bytes were decoded');
      await page.evaluate(() => {
        delete navigator.clipboard.write;
      });
    }
    await copy.click();
    await page.waitForFunction(
      n => window.copySamples.length === n || document.querySelector('.action-error'),
      i + 1,
    );
    await page.locator('.action-status', { hasText: '999,999 values copied to the clipboard.' }).waitFor();
  }
  assert.equal(await page.evaluate(() => window.largeDecodes), 1, 'Expected one fallback decode');
  const bytes = await download(page, 'same file after copying');
  assert.ok(bytes.length > 12_000_000);
  const sha256 = digest(bytes);
  const rows = await page.evaluate(() => window.copySamples);
  assert.deepEqual(
    rows.map(row => row.path),
    ['item', 'item', 'item', 'item', 'text'],
  );
  for (const row of rows) {
    assert.equal(row.bytes, bytes.length);
    assert.equal(row.sha256, sha256);
  }
  assert.equal(await page.evaluate(() => window.workerRequests), before + 1, 'Repeated copy regenerated the file');
  return {
    bytes: bytes.length,
    sha256,
    firstItemMs: Math.round(rows[0].ms * 10) / 10,
    cachedItemMs: median(rows.slice(1, 4).map(row => row.ms)),
    textFallback: true,
    fullExports: 1,
  };
}

export async function checkLargeTables(browser, url) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await preparePage(page, url);
    const ready = page.locator('.live-status', { hasText: 'Ready' });
    const int32 = await measureInt32(page, ready);
    const clipboard = await measureClipboard(page, ready);
    assert.deepEqual(errors, []);
    return { count, limitMs, int32, clipboard };
  } finally {
    await page.close();
  }
}
