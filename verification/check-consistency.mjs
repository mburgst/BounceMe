import assert from 'node:assert/strict';
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export const performanceReference = {
  version: '2.0.108',
  digest: '4bf18d5552e71d91c977736dc7159cfad727f01fe0616ea76aca752c5619eed1',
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
      if (section === 'exports') {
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
    const files = { exports: digests(report, 'exports', 51), mixer: digests(report, 'mixer', 7) };
    if (!expected) {
      expected = files;
      continue;
    }
    for (const section of ['exports', 'mixer']) {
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
    'All 51 downloads and seven mixer outputs have matching SHA-256 digests in Chromium, Firefox and WebKit.',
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
  await writeFile('coverage/consistency.json', JSON.stringify(result, null, 2) + '\n');
  console.log(summary.join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY)
    await appendFile(process.env.GITHUB_STEP_SUMMARY, summary.join('\n') + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await run();
