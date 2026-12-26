import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { releaseNotes, versionChanges } from '../scripts/release-notes.mjs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const repo = 'mburgst/BounceMe';
const url = 'https://github.com/mburgst/BounceMe/blob/v2.0.10/docs/CHANGELOG.md';

test('the 2.0.10 release includes exactly its three changes and versioned links', () => {
  const changelog = readFileSync(new URL('../docs/CHANGELOG.md', import.meta.url), 'utf8');
  const body = releaseNotes(changelog, 'v2.0.10', repo);
  assert.equal(body.match(/^- /gm)?.length, 3);
  assert.match(body, /Publish a ready-to-host ZIP/);
  assert.doesNotMatch(body, /Generate GitHub release notes|Reuse the two sampled patterns|Noise-field correction/);
  assert.ok(body.includes('(https://github.com/mburgst/BounceMe/blob/v2.0.10/docs/WEB_HOSTING.md#self-hosting)'));
  assert.ok(
    body.includes('(https://github.com/mburgst/BounceMe/releases/download/v2.0.10/BounceMe-Web-2.0.10.zip)'),
  );
});

test('version matching separates prefixes, pre-releases and build metadata even with CRLF', () => {
  const changelog = [
    '## Unreleased',
    'Next',
    '## 2.0.10 — December 21',
    'Ten',
    '## [v2.0.1-rc.1] - December 20',
    'Candidate',
    '## 2.0.1+build.7',
    'Build',
    '## 2.0.1',
    'One',
  ].join('\r\n');
  assert.equal(versionChanges(changelog, 'v2.0.1', url), 'One');
  assert.equal(versionChanges(changelog, '2.0.10', url), 'Ten');
  assert.equal(versionChanges(changelog, 'v2.0.1-rc.1', url), 'Candidate');
  assert.equal(versionChanges(changelog, '2.0.1+build.7', url), 'Build');
  const body = releaseNotes(changelog, '2.0.1', 'owner/project');
  assert.ok(body.includes('https://github.com/owner/project/releases/download/2.0.1/BounceMe-Web-2.0.1.zip'));
});

test('subheadings and code samples stay intact and only relative links are rewritten', () => {
  const entry = [
    '### Changes',
    '',
    '- [Guide](../README.md#development) and [external](https://example.org/).',
    '- `[literal](file.md)` and $(echo example)',
    '',
    '```md',
    '## 2.0.9',
    '[literal](file.md)',
    '```',
    '~~~',
    '## 2.0.10',
    '~~~',
    'Last line.',
  ].join('\n');
  const changelog = `# Changelog\n\n## 2.0.10\n\n${entry}\n\n## Earlier\nSkip this`;
  assert.equal(
    versionChanges(changelog, 'v2.0.10', url),
    entry.replace('../README.md', 'https://github.com/mburgst/BounceMe/blob/v2.0.10/README.md'),
  );
});

test('missing and empty sections block publication without borrowing other changes', () => {
  for (const header of ['', '## 2.0.10\n\n']) {
    assert.throws(() => releaseNotes(header + '## 2.0.9\nOlder change', 'v2.0.10', repo), /No changelog entry/);
  }
});

test('the release CLI exits before writing any notes for a missing version', () => {
  const cli = fileURLToPath(new URL('../scripts/release-notes.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [cli, 'v0.0.0-missing'], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /No changelog entry for v0\.0\.0-missing/);
  assert.equal(result.stdout, '');
});

test('ambiguous changelog entries fail before publishing', () => {
  assert.throws(() => releaseNotes('## 2.0.10\nA\n## [v2.0.10]\nB', 'v2.0.10', repo), /Duplicate/);
});
