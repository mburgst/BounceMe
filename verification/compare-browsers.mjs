import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { chromium, firefox, webkit } from 'playwright';
import { exportGroup, exportTrends } from './export-trends.mjs';
import { withReference } from './reference-site.mjs';
import { withSite } from './measure-browser.mjs';
import { measurePair } from './measure-pair.mjs';
import { measureBoundaries } from './browser-boundaries.mjs';
import { performanceReference as reference } from './check-consistency.mjs';

const { version } = JSON.parse(await readFile('package.json', 'utf8'));
const engines = { chromium, firefox, webkit };
const requested = process.argv[2];
if (requested) assert.ok(Object.hasOwn(engines, requested), 'Expected chromium, firefox or webkit');

function totals(exports, select) {
  const files = Object.entries(exports)
    .filter(([id]) => select(id))
    .map(([, row]) => row);
  const sum = key => Math.round(files.reduce((n, row) => n + row[key], 0) * 10) / 10;
  return { count: files.length, worker: sum('worker'), validation: sum('validation'), elapsed: sum('elapsed') };
}

async function compare(name, current, previous) {
  const engine = engines[name];
  const browser = await engine.launch(
    engine === chromium ? { channel: process.env.BOUNCEME_BROWSER_CHANNEL, args: ['--disable-gpu'] } : {},
  );
  const report = {
    version,
    reference,
    engine: name,
    browser: browser.version(),
    node: process.version,
    passed: false,
  };
  try {
    Object.assign(report, await measurePair(browser, previous, current, { checkBoundaries: measureBoundaries }));
    report.trends = exportTrends(report);
    for (const [mode, entry] of Object.entries(report.mixer)) {
      assert.equal(entry.sha256, report.previous.mixer[mode].sha256, 'Mixer output changed for ' + mode);
    }
    assert.deepEqual(Object.keys(report.timings), Object.keys(report.previous.timings));
    report.totals = {};
    for (const group of ['decimal', 'hex', 'binary']) {
      const select = id => exportGroup(id) === group;
      const before = totals(report.previous.exports, select);
      const after = totals(report.exports, select);
      report.totals[group] = { before, after };
      console.log(name, group, before, after);
    }
    report.passed = true;
  } finally {
    await browser.close();
    await writeFile('coverage/comparison-' + name + '.json', JSON.stringify(report, null, 2) + '\n');
  }
}

await mkdir('coverage', { recursive: true });
await withReference(
  reference,
  (oldUrl, oldDir) =>
    withSite('dist', async (url, dir) => {
      for (const name of requested ? [requested] : Object.keys(engines))
        await compare(
          name,
          { url, directory: dir, version },
          { url: oldUrl, directory: oldDir, version: reference.version },
        );
    }),
  process.env.BOUNCEME_EXPORT_ARCHIVE,
);
