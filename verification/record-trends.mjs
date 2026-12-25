import { validationPeaks } from './browser-samples.mjs';
import { execFileSync } from 'node:child_process';
import { appendFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exportTrends } from './export-trends.mjs';

const read = async file => JSON.parse(await readFile(file, 'utf8'));
const report = await read('coverage/browser.json');
const history = [];
const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8', timeout: 30000 });

// Archives expire. The paired measurements in browser.json remain mandatory.
async function previousRuns() {
  const runs = JSON.parse(
    gh(
      'run',
      'list',
      '--workflow',
      'verify.yml',
      '--branch',
      'main',
      '--event',
      'push',
      '--status',
      'success',
      '--limit',
      '6',
      '--json',
      'databaseId',
    ),
  );
  const order = new Intl.Collator('en', { numeric: true });
  for (const { databaseId } of runs) {
    if (history.length === 3) break;
    const directory = await mkdtemp(join(tmpdir(), 'bounceme-trends-'));
    try {
      gh('run', 'download', String(databaseId), '--name', 'BounceMe-Quality', '--dir', directory);
      const old = await read(join(directory, 'browser.json'));
      if (
        old.passed &&
        old.exports &&
        /^\d+\.\d+\.\d+$/.test(old.version) &&
        order.compare(old.version, report.version) < 0 &&
        !history.some(entry => entry.version === old.version)
      )
        history.push({ version: old.version, exports: old.exports, databaseId });
    } catch {
      console.log('No readable archive for run ' + databaseId);
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  }
}

if (process.env.GH_TOKEN && process.env.GITHUB_ACTIONS) {
  try {
    await previousRuns();
  } catch {
    console.log('Historical measurements unavailable. Using the paired comparison.');
  }
}
const result = exportTrends(report, history);
result.validationPeaks = { before: validationPeaks(report.previous), after: validationPeaks(report) };
result.history = history.map(({ version, databaseId }) => ({ version, databaseId }));
await writeFile('coverage/export-trends.json', JSON.stringify(result, null, 2) + '\n');
const summary = [
  '### Repeated export measurements',
  '',
  'Compared ' +
    Object.keys(result.comparisons).length +
    ' timings with v' +
    result.reference +
    '. ' +
    result.warnings.length +
    ' repeated slowdowns. Full timings are in BounceMe-Quality/export-trends.json.',
  '',
  'Historical runs ' + (result.history.map(r => 'v' + r.version).join(', ') || 'unavailable'),
  '',
];
if (result.warnings.length) {
  summary.push('| Metric | Previous ms | Current ms | Change ms | Slower rounds |', '|---|---:|---:|---:|---:|');
  for (const label of result.warnings) {
    const row = result.comparisons[label];
    summary.push(
      '| ' + [label, row.before, row.after, row.changeMs, row.slower + '/' + row.rounds].join(' | ') + ' |',
    );
  }
  if (process.env.GITHUB_ACTIONS)
    console.log(
      '::warning::' + result.warnings.length + ' sustained export timing increases. See the job summary.',
    );
}
if (result.groupWarnings.length) {
  summary.push(
    '',
    '| Group | Previous ms | Current ms | Slower files | Slower rounds |',
    '|---|---:|---:|---:|---:|',
  );
  for (const label of result.groupWarnings) {
    const row = result.groups[label];
    summary.push(
      '| ' +
        [label, row.before, row.after, row.affected + '/' + row.files, row.slower + '/' + row.rounds].join(' | ') +
        ' |',
    );
  }
  if (process.env.GITHUB_ACTIONS)
    console.log('::warning::Repeated export slowdowns across ' + result.groupWarnings.join(', '));
}
const { maximumMs, isolated, repeated } = result.validationPeaks.after;
summary.push(
  '',
  'Longest measured task across all export rounds: ' +
    maximumMs.toFixed(1) +
    ' ms. Files reaching 50 ms once: ' +
    isolated.length +
    '. Files reaching it repeatedly: ' +
    repeated.length +
    '.',
);
if (repeated.length)
  console.log('::warning::Repeated export tasks of at least 50 ms: ' + repeated.map(row => row.id).join(', '));
console.log(summary.join('\n'));
if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, summary.join('\n') + '\n');
