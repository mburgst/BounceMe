import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// Keep these permission and race checks isolated from the real clipboard.
// The native item and Blob path also runs in the Chromium quality job.
export async function checkClipboardDownload(browser, url) {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.addInitScript(() => {
      window.writes = 0;
      window.fullRequests = 0;
      window.Worker = class extends window.Worker {
        postMessage(message, ...args) {
          if (message?.settings && !message.previewOnly) window.fullRequests++;
          return super.postMessage(message, ...args);
        }
      };
      Object.defineProperty(globalThis, 'ClipboardItem', {
        value: class {
          constructor(data) {
            this.data = data;
          }
        },
      });
      window.holdWrite = path => {
        window.copied = null;
        function pending(text) {
          window.copied = text;
          window.writes++;
          return new Promise((resolve, reject) => {
            window.settleWrite = () =>
              path === 'item' ? resolve(undefined) : reject(new Error('Delayed denial'));
          });
        }
        const clipboard =
          path === 'text'
            ? { writeText: pending }
            : { write: async ([item]) => pending(await (await item.data['text/plain']).text()) };
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: clipboard });
      };
    });
    const ready = () => page.locator('.live-status', { hasText: 'Ready' }).waitFor();
    await page.goto(url);
    await ready();
    await page.locator('#export-format').selectOption('csv');
    await ready();
    const download = page.getByRole('button', { name: 'Download', exact: true });
    const copy = page.getByRole('button', { name: 'Copy', exact: true });
    const status = page.locator('.action-status');
    for (const [path, count] of [
      ['text', 8193],
      ['item', 8194],
    ]) {
      await page.locator('#point-count').fill(String(count));
      await ready();
      const before = await page.evaluate(path => {
        window.holdWrite(path);
        return { requests: window.fullRequests, writes: window.writes };
      }, path);
      await copy.click();
      await page.waitForFunction(() => window.copied !== null);
      const text = await page.evaluate(() => window.copied);
      assert.equal(text.trimEnd().split(',').length, count);
      assert.ok(await download.isEnabled(), path + ' blocked the prepared file');
      const [file] = await Promise.all([page.waitForEvent('download'), download.click()]);
      assert.equal(await readFile(await file.path(), 'utf8'), text);
      await file.delete();
      const message = await status.innerText();
      assert.match(message, /Download started/);
      assert.ok(await page.getByRole('button', { name: /Copying/ }).isDisabled());
      await page.evaluate(() => window.settleWrite());
      await copy.waitFor();
      assert.ok(await copy.isEnabled());
      assert.equal(await status.innerText(), message);
      assert.equal(await page.evaluate(() => window.writes), before.writes + 1);
      assert.equal(await page.evaluate(() => window.fullRequests), before.requests + 1);
    }
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}
