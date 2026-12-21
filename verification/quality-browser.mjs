import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { benchmark, preparePage, withSite } from './measure-browser.mjs';
import { compareScreens } from './visual-check.mjs';

const limits = { smallMedianMs: 200, largeMedianMs: 750, retainedBytes: 8 * 1024 * 1024 };
const tableBytes = 999999 * Int32Array.BYTES_PER_ELEMENT;

function checkTimings(stats) {
  // A single initial generation has no timing budget. Only gate repeated interactions.
  assert.equal(stats['999999 initial'].arraysBytes, 2 * tableBytes);
  assert.ok(stats['999999 initial'].deferred);
  assert.equal(stats['999999 initial'].fileBytes, 0);
  for (const [name, row] of Object.entries(stats)) {
    if (name === '999999 initial') continue;
    const small = name === 'delta 256';
    const limit = small ? limits.smallMedianMs : limits.largeMedianMs;
    assert.ok(row.toReady <= limit, `${name} median ${row.toReady} ms exceeds ${limit} ms`);
    assert.equal(row.arraysBytes, small ? 256 * 4 : name.endsWith('switch') ? 0 : tableBytes, name);
    if (!small && !name.startsWith('binary')) {
      assert.ok(row.deferred, name);
      assert.equal(row.fileBytes, 0, name);
    }
  }
}

async function checkReuse(page) {
  const phase = page.locator('#pattern1-phase-shift');
  const count = () => page.evaluate(() => window.workerRequests);
  const before = await count();
  for (const angle of ['180', '0', '180', '0']) {
    await phase.fill(angle);
    // Allow time for even an accidentally scheduled, debounced computation to start.
    await page.waitForTimeout(170);
    await ready(page);
  }
  assert.equal(await count(), before, 'Equivalent phase changes caused worker traffic');
  return { phaseChanges: 4, extraRequests: (await count()) - before };
}

async function ready(page) {
  await page.locator('.live-status', { hasText: 'Ready' }).waitFor();
}

async function measureRetained(page) {
  const session = await page.context().newCDPSession(page);
  const delta = page.getByRole('checkbox', { name: /Delta values/ });
  const samples = [];
  try {
    // Take measurements at the same UI state, after GC. Include array buffers outside the JS heap.
    for (let i = 0; i <= 30; i++) {
      if (i) {
        await delta.click();
        await ready(page);
      }
      if (i % 10 === 0) {
        await session.send('HeapProfiler.collectGarbage');
        const { usedSize, backingStorageSize } = await session.send('Runtime.getHeapUsage');
        samples.push({ switches: i, usedSize, backingStorageSize, total: usedSize + backingStorageSize });
      }
    }
    const growth = samples.at(-1).total - samples[0].total;
    return { samples, growth };
  } finally {
    await session.detach();
  }
}

async function stressInputs(page) {
  const download = page.getByRole('button', { name: 'Download', exact: true });
  await page.getByRole('checkbox', { name: /Delta values/ }).uncheck();
  await page.locator('#export-format').selectOption('csv');
  await page.locator('#pattern1-pattern').selectOption('Square');
  await ready(page);
  const expected = (count, length = count) =>
    Array.from({ length }, (_, i) => (i < Math.ceil(count / 2) ? 255 : 0)).join(',') + '\n';
  const bursts = 12;
  const edits = 20;
  for (let i = 0; i < bursts; i++) {
    const final = 8201 + 2 * i;
    // Flush Svelte updates between inputs, but keep editing before the debounce expires.
    await page.locator('#point-count').evaluate(
      async (input, { edits, final }) => {
        for (let j = 1; j <= edits; j++) {
          input.value = String(j === edits ? final : 999999 - j);
          input.dispatchEvent(new Event('input', { bubbles: true }));
          await new Promise(done => setTimeout(done, 0));
        }
      },
      { edits, final },
    );
    await ready(page);
    assert.equal(
      (await page.locator('.signal-metrics strong').first().innerText()).trim(),
      final.toLocaleString('en-US'),
    );
    assert.equal(await page.locator('.code-preview').inputValue(), expected(final, 8192));
  }
  await page.locator('#point-count').fill('0');
  await page.getByRole('alert').waitFor();
  assert.ok(await download.isDisabled());
  await page.locator('#point-count').fill('8401');
  await ready(page);
  const [file] = await Promise.all([page.waitForEvent('download'), download.click()]);
  assert.equal(await readFile(await file.path(), 'utf8'), expected(8401));
  return { bursts, edits: bursts * edits, downloadedValues: 8401 };
}

await mkdir('coverage', { recursive: true });
const browser = await chromium.launch({ channel: process.env.BOUNCEME_BROWSER_CHANNEL, args: ['--disable-gpu'] });
const report = { browser: browser.version(), limits };
try {
  await withSite('dist', async url => {
    report.matchedScreens = await compareScreens(browser, url, process.argv[2]);
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await preparePage(page, url);
    report.timings = await benchmark(page);
    checkTimings(report.timings);
    report.reuse = await checkReuse(page);
    report.memory = await measureRetained(page);
    assert.ok(report.memory.growth <= limits.retainedBytes, 'Retained renderer memory exceeded its budget');
    report.stress = await stressInputs(page);
    assert.deepEqual(errors, []);
  });
  report.passed = true;
} finally {
  await browser.close();
  const output = JSON.stringify(report, null, 2);
  console.log(output);
  await writeFile('coverage/browser.json', output + '\n');
}
