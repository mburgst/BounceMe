import { ready, requests } from './browser-helpers.mjs';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { benchmark, preparePage, withSite, scriptBytes } from './measure-browser.mjs';
import { compareScreens } from './visual-check.mjs';
import { measureRetained, measureMixerMemory, measureDownloads } from './browser-memory.mjs';
import { benchmarkMixer } from './browser-mixer.mjs';
import { checkRecovery, fullExports, signedExports, download } from './browser-exports.mjs';
import { checkLargeTables } from './browser-large-tables.mjs';
import { checkCacheTransitions } from './browser-cache.mjs';
import { checkSliderQueue } from './browser-slider-queue.mjs';
import { checkMixerRecovery } from './browser-identical-mix.mjs';
import { checkMutedMix } from './browser-muted-mix.mjs';
import { checkFastPaths } from './browser-fast-paths.mjs';
import { baseline, previousRelease, withReference } from './reference-site.mjs';

const limits = {
  smallMedianMs: 200,
  largeMedianMs: 750,
  retainedBytes: 8 * 1024 * 1024,
  mixerPeakBytes: 256 * 1024 * 1024,
  mixerCacheBytes: 32 * 1024 * 1024,
};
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
    if (!small) {
      assert.ok(row.deferred, name);
      assert.equal(row.fileBytes, 0, name);
    }
  }
}

async function checkReuse(page) {
  const phase = page.locator('#pattern1-phase-shift');

  const before = await requests(page);
  for (const angle of ['180', '0', '180', '0']) {
    await phase.fill(angle);
    // Allow time for even an accidentally scheduled, debounced computation to start.
    await page.waitForTimeout(170);
    await ready(page);
  }
  let extraRequests = (await requests(page)) - before;
  assert.equal(extraRequests, 0, 'Equivalent phase changes caused worker traffic');
  const mode = page.locator('#mix-mode');
  await mode.selectOption('average');
  await ready(page);
  await page.getByRole('button', { name: 'Reset levels' }).click();
  await ready(page);
  async function unchanged(edit, label) {
    const previous = await requests(page);
    await edit();
    await page.waitForTimeout(170);
    await ready(page);
    const sent = (await requests(page)) - previous;
    extraRequests += sent;
    assert.equal(sent, 0, label);
  }
  await unchanged(() => mode.selectOption('crossfade'), '50% Crossfade');
  await unchanged(() => mode.selectOption('average'), 'Average');
  await mode.selectOption('crossfade');
  for (const [stop, slider] of [
    ['Home', 'gainB'],
    ['End', 'gainA'],
  ]) {
    await page.locator('#mix-crossfade').press(stop);
    await ready(page);
    const control = page.locator('#mix-' + slider);
    await unchanged(() => control.press('ArrowLeft'), stop + ' unused gain');
    assert.equal(await control.inputValue(), '99.9');
    await control.press('ArrowRight');
    await page.locator('#mix-crossfade').press(stop === 'Home' ? 'ArrowRight' : 'ArrowLeft');
    await ready(page);
    assert.equal(
      await page.evaluate(() => window.samples.at(-1).transferred),
      tableBytes,
      stop + ' return transfer',
    );
  }
  await mode.selectOption('multiply');
  await ready(page);
  const a = page.locator('#mix-gainA'),
    b = page.locator('#mix-gainB');
  await a.press('Home');
  await ready(page);
  await unchanged(() => b.press('ArrowLeft'), 'multiply with zero level A');
  await unchanged(() => b.press('Home'), 'both levels zero');
  await unchanged(() => mode.selectOption('crossfade'), 'zero-level mode change');
  await unchanged(() => page.locator('#mix-crossfade').press('Home'), 'zero-level balance');
  assert.equal(await b.inputValue(), '0');
  await page.getByRole('checkbox', { name: /Delta values/ }).check();
  await ready(page);
  const original = await download(page, 'muted mixer');
  const prior = await requests(page);
  await phase.fill('45');
  await ready(page);
  assert.equal(await requests(page), prior + 1);
  const mutedEditBytes = await page.evaluate(() => window.samples.at(-1).transferred);
  assert.equal(mutedEditBytes, tableBytes, 'Only the changed silent channel should cross the worker boundary');
  const repeated = await download(page, 'muted mixer after phase edit');
  assert.ok(repeated.equals(original), 'A silent channel changed the download');
  const extraExports = (await requests(page)) - prior - 1;
  assert.equal(extraExports, 0, 'A preview-only edit triggered a second full export');
  return { phaseChanges: 4, equivalentMixerEdits: 8, extraRequests, mutedEditBytes, extraExports };
}

async function checkSharedPreviews(page) {
  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  await ready(page);
  const first = await page.locator('#pattern1-pattern').inputValue();
  await page.locator('#pattern-tab-1').click();
  await ready(page);
  const before = await page.evaluate(() => window.samples.length);
  await page.locator('#pattern2-pattern').selectOption(first);
  await ready(page);
  const merged = await page.evaluate(() => window.samples.length);
  assert.equal(merged, before + 1);
  const mergeBytes = await page.evaluate(() => window.samples.at(-1).transferred);
  assert.equal(mergeBytes, 0, 'Joining the existing channel must reuse its preview');
  await page.locator('#point-count').fill('999999');
  await ready(page);
  const identicalBytes = await page.evaluate(() => window.samples.at(-1).transferred);
  assert.equal(identicalBytes, tableBytes, 'Identical channels must share a single waveform');
  return { mergeBytes, identicalBytes };
}

async function stressInputs(page) {
  const download = page.getByRole('button', { name: 'Download', exact: true });
  await page.getByRole('checkbox', { name: /Delta values/ }).uncheck();
  await page.locator('#export-format').selectOption('csv');
  await page.locator('#pattern1-pattern').selectOption('Square');
  await ready(page);
  const expected = (count, length = count) =>
    Array.from({ length }, (_, i) => (i < Math.ceil(count / 2) ? 255 : 0)).join(',') + '\n';
  const bursts = 30;
  const edits = 100;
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

async function measure(browser, url, current, directory) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  try {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await preparePage(page, url);
    const stats = {
      scriptBytes: await scriptBytes(directory),
      timings: await benchmark(page),
      exports: await fullExports(page),
      mixer: await benchmarkMixer(page),
    };
    if (current) {
      await page.locator('.help-button').click();
      assert.equal(await page.locator('#guide h3:visible').count(), 4);
      await page.locator('#guide summary').click();
      assert.equal(await page.locator('#guide h3:visible').count(), 0);
      checkTimings(stats.timings);
      stats.reuse = await checkReuse(page);
      stats.sharedPreviews = await checkSharedPreviews(page);
      // Start from a fresh page so that full-file downloads do not bias the first heap sample.
      await page.reload();
      await ready(page);
      await page.locator('#point-count').fill('999999');
      await ready(page);
      stats.memory = await measureRetained(page);
      assert.ok(stats.memory.growth <= limits.retainedBytes, 'Retained renderer memory exceeded its budget');
      assert.ok(stats.memory.workerGrowth <= limits.retainedBytes, 'Retained worker memory exceeded its budget');
      stats.mixerMemory = await measureMixerMemory(page);
      const { before, enabled, peak, after } = stats.mixerMemory;
      assert.ok(
        enabled.worker - before.worker <= limits.mixerCacheBytes,
        'Worker mixer cache exceeded its budget',
      );
      for (const field of ['worker', 'renderer']) {
        assert.ok(peak[field] <= limits.mixerPeakBytes, 'Mixer memory peak: ' + field);
        assert.ok(after[field] - before[field] <= limits.retainedBytes, 'Retained mixer memory: ' + field);
      }
      stats.downloadMemory = await measureDownloads(page);
      const { samples } = stats.downloadMemory;
      for (const field of ['worker', 'renderer']) {
        const growth = samples.at(-1)[field] - samples[0][field];
        assert.ok(
          growth <= limits.retainedBytes,
          `Retained ${field} memory grew by ${growth} bytes across downloads`,
        );
      }
      await page.reload();
      await ready(page);
      stats.stress = await stressInputs(page);
    }
    Object.assign(stats.exports, await signedExports(page));
    assert.deepEqual(errors, []);
    return stats;
  } finally {
    await page.close();
  }
}

function comparePerformance(current, previous) {
  const differences = {};
  function record(label, ms, prior) {
    const limit = prior * 2 + 150;
    differences[label] = { changeMs: Math.round((ms - prior) * 10) / 10, limitMs: limit };
    assert.ok(ms <= limit, `${label} took ${ms} ms, previous median ${prior} ms`);
  }
  for (const [name, row] of Object.entries(current.timings)) {
    if (row.runs > 1) record(name, row.toReady, previous.timings[name].toReady);
  }
  for (const [name, row] of Object.entries(current.exports)) {
    const before = previous.exports[name];
    assert.ok(row.longestMs < 50, `${name} median longest validation task was ${row.longestMs} ms`);
    if (name.endsWith('-hex')) assert.ok(row.slices > 1, `${name} validation did not yield`);
    if (name !== 'binary')
      assert.ok(row.initialMs < 50, `${name} blocked the UI for ${row.initialMs} ms on receipt`);
    assert.equal(row.sha256, before.sha256, 'Changed output for ' + name);
    assert.equal(row.bytes, before.bytes, 'Changed byte count for ' + name);
    assert.ok(row.validation >= 0 && before.validation >= 0, 'Missing validation time for ' + name);
    record(name + ' validation', row.validation, before.validation);
    record(name + ' worker', row.worker, before.worker);
    record(name + ' download', row.elapsed, before.elapsed);
  }
  for (const [name, row] of Object.entries(current.mixer)) {
    const before = previous.mixer[name];
    assert.equal(row.sha256, before.sha256, 'Changed waveform for ' + name);
    record(name + ' mixer worker', row.worker, before.worker);
    record(name + ' mixer ready', row.toReady, before.toReady);
  }
  return differences;
}

const { version } = JSON.parse(await readFile('package.json', 'utf8'));
const releases = process.env.BOUNCEME_RELEASES;
const reference = releases ? previousRelease(JSON.parse(await readFile(releases, 'utf8')), version) : baseline;
await mkdir('coverage', { recursive: true });
const browser = await chromium.launch({ channel: process.env.BOUNCEME_BROWSER_CHANNEL, args: ['--disable-gpu'] });
const report = { browser: browser.version(), version, limits, baseline, reference };
try {
  await withSite('dist', async (url, directory) => {
    await withReference(
      baseline,
      async (site, folder) => {
        report.matchedScreens = await compareScreens(browser, url, site);
        if (reference.version === baseline.version) {
          assert.equal(reference.digest, baseline.digest);
          report.previous = await measure(browser, site, false, folder);
        }
      },
      process.argv[2],
    );
    report.previous ??= await withReference(reference, (site, folder) => measure(browser, site, false, folder));
    Object.assign(report, await measure(browser, url, true, directory));
    report.scripts = {
      current: report.scriptBytes,
      previous: report.previous.scriptBytes,
      change: report.scriptBytes - report.previous.scriptBytes,
    };
    report.comparison = comparePerformance(report, report.previous);
    report.recovery = await checkRecovery(browser, url);
    report.largeTables = await checkLargeTables(browser, url);
    report.cacheTransitions = await checkCacheTransitions(browser, url);
    report.fastPaths = await checkFastPaths(browser, url);
    report.sliderQueue = await checkSliderQueue(browser, url);
    report.mixerRecovery = await checkMixerRecovery(browser, url);
    report.mutedMix = await checkMutedMix(browser, url);
  });
  report.passed = true;
} finally {
  await browser.close();
  const output = JSON.stringify(report, null, 2);
  console.log(output);
  await writeFile('coverage/browser.json', output + '\n');
}
