import { validationPeaks } from './browser-samples.mjs';
import { execFileSync } from 'node:child_process';
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { withTestDirectory } from '../scripts/test-temp.mjs';
import { confirmationSummary, exportTrends } from './export-trends.mjs';

const read = async file => JSON.parse(await readFile(file, 'utf8'));
const report = await read('coverage/browser.json');
const history = [];
const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8', timeout: 30000 });

// Pushes to main build the version in package.json. An equal version cannot
// contribute a historical median, so avoid downloading its entire archive.
function sameVersion(sha) {
  if (!/^[0-9a-f]{40}$/.test(sha)) return false;
  try {
    const manifest = execFileSync('git', ['cat-file', 'blob', sha + ':package.json'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return JSON.parse(manifest).version === report.version;
  } catch {
    // A previous push may lie outside the shallow checkout. Read its report.
    return false;
  }
}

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
      'databaseId,headSha',
    ),
  );
  const order = new Intl.Collator('en', { numeric: true });
  for (const { databaseId, headSha } of runs) {
    if (history.length === 3) break;
    if (sameVersion(headSha)) continue;
    try {
      const old = await withTestDirectory(directory => {
        gh('run', 'download', String(databaseId), '--name', 'BounceMe-Quality', '--dir', directory);
        return read(join(directory, 'browser.json'));
      });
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
    '. Full timings are in BounceMe-Quality/export-trends.json.',
  '',
  'Historical runs ' + (result.history.map(r => 'v' + r.version).join(', ') || 'unavailable'),
  '',
  ...confirmationSummary(result),
];
const confirmed = [...result.warnings, ...result.groupWarnings];
if (process.env.GITHUB_ACTIONS && confirmed.length)
  console.log('::warning::Confirmed export slowdowns for ' + confirmed.join(', '));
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
