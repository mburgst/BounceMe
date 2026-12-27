import { checkPair } from './browser-contract.mjs';
import assert from 'node:assert/strict';
import { benchmark, preparePage, scriptBytes } from './measure-browser.mjs';
import { confirmExports, measureExports } from './browser-exports.mjs';
import { exportTrends, screenExports } from './export-trends.mjs';
import { benchmarkMixer } from './browser-mixer.mjs';

/** @typedef {{url: string, directory: string, version: string}} Site */

/**
 * Both builds stay warm in separate contexts. Only one page is measured at a time.
 * @param {import('playwright').Browser} browser
 * @param {Site} previous
 * @param {Site} current
 * @param {{checkCurrent?: (page: import('playwright').Page, stats: {version: string, exports: object}) => Promise<void>,
 *          checkBoundaries?: typeof import('./browser-boundaries.mjs').measureBoundaries}} [options]
 */
export async function measurePair(browser, previous, current, { checkCurrent, checkBoundaries } = {}) {
  const pair = [];
  const errors = [];
  try {
    for (const { url, directory, version } of [previous, current]) {
      const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
      page.on('pageerror', error => errors.push(error.message));
      const stats = { version, exports: {} };
      pair.push({ page, version, stats });
      await preparePage(page, url);
      assert.equal(await page.locator('.version-label').innerText(), 'WEB / ' + version);
      stats.scriptBytes = await scriptBytes(directory);
      stats.timings = await benchmark(page);
    }
    const unsigned = await measureExports(pair);
    for (const { page, stats } of pair) {
      await page.bringToFront();
      stats.mixer = await benchmarkMixer(page);
      assert.equal(Object.keys(stats.mixer).length, 7);
    }
    if (checkCurrent) await checkCurrent(pair[1].page, pair[1].stats);
    const int16 = await measureExports(pair, 'int16');
    const int32 = await measureExports(pair, 'int32');
    const exportOrder = { unsigned, int16, int32 };
    if (checkBoundaries) exportOrder.boundaries = await checkBoundaries(pair);
    assert.deepEqual(errors, []);
    for (const { stats } of pair) assert.equal(Object.keys(stats.exports).length, 51);
    const result = { previous: pair[0].stats, ...pair[1].stats, exportOrder };
    checkPair(result, previous, Boolean(checkBoundaries));
    const { files } = screenExports(result);
    const report = { ...result, confirmation: await confirmExports(pair, files) };
    assert.deepEqual(errors, []);
    return { ...report, trends: exportTrends({ ...report, reference: previous }) };
  } finally {
    await Promise.all(pair.map(({ page }) => page.close()));
  }
}
