import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
const zero = /^0+$/;

// Git supplies one line per ref. Lint the outgoing blobs, even if the
// working tree already contains an uncommitted fix for a broken commit.
for (const line of readFileSync(0, 'utf8').trim().split('\n')) {
  const [, local, ref, remote] = line.split(' ');
  if (ref !== 'refs/heads/main' && !/^refs\/tags\/v?\d+\.\d+\.\d+/.test(ref)) continue;
  if (zero.test(local)) continue;

  const paths = zero.test(remote)
    ? git('ls-tree', '-r', '-z', '--name-only', local, '--', 'src')
    : git('diff', '-z', '--name-only', '--diff-filter=ACMRT', remote, local, '--', 'src');
  const files = paths.split('\0').filter(path => /\.(ts|svelte)$/.test(path));
  if (!files.length) continue;

  const { ESLint } = await import('eslint');
  const eslint = new ESLint();
  const results = [];
  for (const filePath of files) {
    const source = git('show', local + ':' + filePath);
    results.push(...(await eslint.lintText(source, { filePath })));
  }
  if (results.some(result => result.errorCount || result.warningCount)) {
    const formatter = await eslint.loadFormatter();
    console.error(await formatter.format(results));
    console.error('Fix the ESLint findings and commit the changes before pushing ' + ref);
    process.exitCode = 1;
  }
}
