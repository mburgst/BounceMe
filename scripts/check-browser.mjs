import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { chromium } from 'playwright';
import { preview } from 'vite';
import metadata from '../package.json' with { type: 'json' };

// Serve the extracted ZIP in isolation, the local build, or check a deployed URL.
const [, , target, directory, version] = process.argv;
const extracted = target === '--site';
if (extracted && (!directory || !version)) throw new Error('Expected --site <directory> <version>');
const remote = extracted ? undefined : target;
const expectedVersion = extracted ? version : metadata.version;
const server = remote
  ? null
  : await preview({
      ...(extracted && {
        root: dirname(resolve(directory)),
        configFile: false,
        publicDir: false,
        build: { outDir: resolve(directory) },
      }),
      base: '/BounceMe/',
      preview: { host: '127.0.0.1', port: 0, open: false },
    });
const url = remote ?? `http://127.0.0.1:${server.httpServer.address().port}/BounceMe/`;
let browser;
try {
  browser = await chromium.launch({ channel: process.env.BOUNCEME_BROWSER_CHANNEL });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => {
    if (!response.ok() && response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
  });
  const ready = () => page.locator('.live-status', { hasText: 'Ready' }).waitFor();
  const download = page.getByRole('button', { name: 'Download', exact: true });
  const copy = page.getByRole('button', { name: 'Copy', exact: true });
  const data = page.locator('.code-preview');
  const count = page.locator('#point-count');
  const format = page.locator('#export-format');

  async function save(extension) {
    const [file] = await Promise.all([page.waitForEvent('download'), download.click()]);
    assert.ok(file.suggestedFilename().endsWith(extension));
    return readFile(await file.path());
  }

  await page.goto(url);
  await ready();
  assert.equal(await page.locator('.version-label').innerText(), `WEB / ${expectedVersion}`);
  assert.equal(await page.locator('#pattern1-pattern option').count(), 45);
  assert.equal(await format.locator('option').count(), 10);
  assert.match(await data.inputValue(), /^\.var sineTable = List\(\)/);
  assert.ok(page.workers().some(worker => worker.url().startsWith(new URL('assets/engine.worker-', url).href)));
  assert.equal(await page.locator('canvas').count(), 3);

  const tabA = page.locator('#pattern-tab-0');
  const tabB = page.locator('#pattern-tab-1');
  await tabA.press('ArrowRight');
  await ready();
  assert.equal(await tabB.getAttribute('aria-selected'), 'true');
  await page.locator('#pattern2-phases').fill('-1');
  await page.getByRole('alert').waitFor();
  assert.ok(await tabB.evaluate(tab => tab.classList.contains('tab-error')));
  await page.locator('#pattern2-phases').fill('1');
  await tabB.press('Home');
  await ready();
  assert.equal(await tabA.getAttribute('aria-selected'), 'true');

  await count.fill('0');
  await page.getByRole('alert').waitFor();
  assert.ok((await download.isDisabled()) && (await copy.isDisabled()));
  await count.fill('8193');
  await page.locator('#pattern1-pattern').selectOption('Square');
  await format.selectOption('csv');
  await ready();
  const expected = Array.from({ length: 8193 }, (_, i) => (i < 4097 ? 255 : 0));
  assert.equal(await data.inputValue(), expected.slice(0, 8192).join(',') + '\n');
  assert.equal((await save('.csv')).toString(), expected.join(',') + '\n');

  await page.getByRole('checkbox', { name: /Delta values/ }).check();
  await format.selectOption('binary');
  await ready();
  assert.ok(await copy.isDisabled());
  const bytes = await save('.bin');
  assert.equal(bytes.length, expected.length * 2);
  for (let i = 0; i < expected.length; i++) {
    assert.equal(bytes.readInt16LE(2 * i), expected[i] - (expected[i - 1] ?? 0));
  }

  await page.setViewportSize({ width: 375, height: 812 });
  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  await ready();
  assert.equal(await count.inputValue(), '256');
  assert.equal(await format.inputValue(), 'kick');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  assert.deepEqual(errors, []);
  console.log(`Passed BounceMe ${expectedVersion} on Chromium ${browser.version()} at ${url}`);
} finally {
  await browser?.close();
  await server?.close();
}
