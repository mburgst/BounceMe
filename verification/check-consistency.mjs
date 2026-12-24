import assert from 'node:assert/strict';
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export const performanceReference = {
  version: '2.0.113',
  digest: '70f208e41b8a935234154e895eff93348cf012889b38196cc901766241961eb1',
};

const engines = ['chromium', 'firefox', 'webkit'];

function digests(report, section, count) {
  const entries = Object.entries(report[section]);
  assert.equal(entries.length, count, report.engine + ' ' + section);
  return Object.fromEntries(
    entries.map(([name, row]) => {
      const label = [report.engine, section, name].join(' ');
      const previous = report.previous[section][name];
      assert.match(row.sha256, /^[a-f0-9]{64}$/, label);
      assert.equal(row.sha256, previous?.sha256, label + ' changed from reference');
      if (section !== 'mixer') {
        assert.ok(Number.isSafeInteger(row.bytes) && row.bytes > 0, label);
        assert.equal(row.bytes, previous.bytes, label + ' size');
        return [name, { sha256: row.sha256, bytes: row.bytes }];
      }
      return [name, row.sha256];
    }),
  );
}

// No timing thresholds across machines. The same fixtures must produce
// exactly the same bytes in each engine, independent of runner hardware.
export function checkConsistency(reports, version) {
  assert.deepEqual(reports.map(report => report.engine).sort(), [...engines].sort());
  let expected;
  for (const report of reports) {
    assert.equal(report.passed, true, report.engine);
    assert.equal(report.version, version);
    assert.deepEqual(report.reference, performanceReference);
    assert.equal(report.previous.version, performanceReference.version);
    const files = {
      exports: digests(report, 'exports', 51),
      boundaries: digests(report, 'boundaries', 22),
      mixer: digests(report, 'mixer', 7),
    };
    if (!expected) {
      expected = files;
      continue;
    }
    for (const section of Object.keys(files)) {
      for (const [name, row] of Object.entries(expected[section]))
        assert.deepEqual(files[section][name], row, report.engine + ' mismatch for ' + section + ' ' + name);
    }
  }
  return { version, reference: performanceReference, engines, ...expected };
}

async function run() {
  const read = async file => JSON.parse(await readFile(file, 'utf8'));
  const version =
    process.env.GITHUB_REF_TYPE === 'tag'
      ? process.env.GITHUB_REF_NAME.replace(/^v/, '')
      : (await read('package.json')).version;
  const reports = await Promise.all(engines.map(engine => read('coverage/comparison-' + engine + '.json')));
  const result = checkConsistency(reports, version);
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
  for (const report of reports) {
    result.timings[report.engine] = report.totals;
    for (const group of ['decimal', 'hex', 'binary']) {
      const { before, after } = report.totals[group];
      const timings = ['worker', 'validation', 'elapsed'].map(key => before[key] + ' → ' + after[key]);
      summary.push('| ' + [report.engine, group, after.count, ...timings].join(' | ') + ' |');
    }
    if (report.trends.groupWarnings.length)
      console.log(
        '::warning::' +
          report.engine +
          ' versus v' +
          performanceReference.version +
          ' – ' +
          report.trends.groupWarnings.join(', '),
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
  await writeFile('coverage/consistency.json', JSON.stringify(result, null, 2) + '\n');
  console.log(summary.join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY)
    await appendFile(process.env.GITHUB_STEP_SUMMARY, summary.join('\n') + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await run();
