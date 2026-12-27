import assert from 'node:assert/strict';
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

import { checkPair, performanceReference, siteManifest } from './browser-contract.mjs';
import { exportTotals, validationPeaks } from './browser-samples.mjs';
import { confirmationSummary, exportTrends } from './export-trends.mjs';

export { performanceReference };
const engines = ['chromium', 'firefox', 'webkit'];

// No timing thresholds across machines. The same fixtures must produce
// exactly the same bytes in each engine, independent of runner hardware.
export function checkConsistency(reports, version) {
  assert.deepEqual(reports.map(report => report.engine).sort(), [...engines].sort());
  const site = reports[0].site;
  assert.ok(site?.['index.html'], 'Missing site manifest');
  let expected;
  for (const report of reports) {
    assert.equal(report.passed, true, report.engine);
    assert.equal(report.version, version);
    assert.deepEqual(report.site, site, report.engine + ' site differs from other builds');
    assert.deepEqual(report.reference, performanceReference);
    const files = checkPair(report, performanceReference, true);
    assert.deepEqual(report.totals, exportTotals(report), report.engine + ' totals');
    assert.deepEqual(report.trends, exportTrends(report), report.engine + ' trends');
    if (expected) assert.deepEqual(files, expected, report.engine + ' mismatch');
    else expected = files;
  }
  return { version, reference: performanceReference, engines, site, ...expected };
}

async function run() {
  const read = async file => JSON.parse(await readFile(file, 'utf8'));
  const version =
    process.env.GITHUB_REF_TYPE === 'tag'
      ? process.env.GITHUB_REF_NAME?.replace(/^v/, '')
      : (await read('package.json')).version;
  assert.ok(version, 'Missing version for the browser comparison');
  const reports = await Promise.all(engines.map(engine => read('coverage/comparison-' + engine + '.json')));
  const result = checkConsistency(reports, version);
  assert.deepEqual(result.site, await siteManifest('dist'), 'Compared sites differ from the deployment build');
  const summary = [
    '### Browser comparison for v' + version,
    '',
    'All 51 large downloads, 22 preview boundary downloads and seven mixer outputs have matching SHA-256 digests in Chromium, Firefox and WebKit.',
    '',
    'Times in milliseconds are sums of file medians within each engine. Each pair compares v' +
      performanceReference.version +
      ' with v' +
      version +
      ' on the same runner.',
    '',
    '| Engine | Group | Files | Worker | Validation | Download |',
    '|---|---|---:|---:|---:|---:|',
  ];
  result.timings = {};
  result.peaks = {};
  for (const report of reports) {
    result.timings[report.engine] = report.totals;
    for (const [group, { before, after }] of Object.entries(report.totals)) {
      const timings = ['worker', 'validation', 'elapsed'].map(key => before[key] + ' → ' + after[key]);
      summary.push('| ' + [report.engine, group, after.count, ...timings].join(' | ') + ' |');
    }
  }
  for (const { engine, trends } of reports) {
    summary.push('', '#### ' + engine + ' export timings', '', ...confirmationSummary(trends));
    if (trends.crossCheck?.quiet)
      console.log(
        `::notice::${engine} ${trends.crossCheck.label} slowdown did not repeat in fresh browser contexts.`,
      );
    const confirmed = [...trends.warnings, ...trends.groupWarnings];
    if (confirmed.length)
      console.log(
        '::warning::' + engine + ' versus v' + performanceReference.version + ' – ' + confirmed.join(', '),
      );
  }
  summary.push(
    '',
    '### Validation of deferred downloads',
    '',
    'Active validation in ms after the preview. Each row sums the medians for C, CSV, Java and MASM.',
    '',
    '| Engine | Values | Reference | Current |',
    '|---|---:|---:|---:|',
  );
  for (const report of reports) {
    for (const count of [8193, 32768, 65536]) {
      const totals = [report.previous, report].map(build => {
        const cases = Object.entries(build.boundaries).filter(([id]) => id.endsWith('/' + count));
        assert.equal(cases.length, 4);
        return cases.reduce((total, [, row]) => total + row.fileValidation, 0).toFixed(1);
      });
      summary.push('| ' + [report.engine, count, ...totals].join(' | ') + ' |');
    }
  }
  summary.push(
    '',
    '### Longest tasks across all rounds',
    '',
    'Counts include large exports and boundary downloads. A single slow round remains visible separately from repeat events.',
    '',
    '| Engine | Peak ms, reference → current | Cases ≥50 ms once | Cases ≥50 ms repeatedly |',
    '|---|---:|---:|---:|',
  );
  for (const report of reports) {
    const before = validationPeaks(report.previous),
      after = validationPeaks(report);
    result.peaks[report.engine] = { before, after };
    summary.push(
      '| ' +
        [
          report.engine,
          before.maximumMs.toFixed(1) + ' → ' + after.maximumMs.toFixed(1),
          after.isolated.length,
          after.repeated.length,
        ].join(' | ') +
        ' |',
    );
    if (after.repeated.length)
      console.log(
        '::warning::' +
          report.engine +
          ' repeated export tasks of at least 50 ms: ' +
          after.repeated.map(row => row.id).join(', '),
      );
  }
  await writeFile('coverage/consistency.json', JSON.stringify(result, null, 2) + '\n');
  console.log(summary.join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY)
    await appendFile(process.env.GITHUB_STEP_SUMMARY, summary.join('\n') + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await run();
