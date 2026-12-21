import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { releaseNotes, versionChanges } from '../scripts/release-notes.mjs';

const repo = 'mburgst/BounceMe';
const url = 'https://github.com/mburgst/BounceMe/blob/v2.0.10/docs/CHANGELOG.md';

test('the 2.0.10 release includes exactly its three changes and versioned links', () => {
  const changelog = readFileSync(new URL('../docs/CHANGELOG.md', import.meta.url), 'utf8');
  const { body, hasChanges } = releaseNotes(changelog, 'v2.0.10', repo);
  assert.ok(hasChanges);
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
  const { body } = releaseNotes(changelog, '2.0.1', 'owner/project');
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

test('missing and empty sections keep the download without borrowing other changes', () => {
  for (const header of ['', '## 2.0.10\n\n']) {
    const { body, hasChanges } = releaseNotes(header + '## 2.0.9\nOlder change', 'v2.0.10', repo);
    assert.equal(hasChanges, false);
    assert.doesNotMatch(body, /Older change|What's new/);
    assert.ok(body.includes(url));
    assert.ok(body.includes('BounceMe-Web-2.0.10.zip'));
  }
});

test('ambiguous changelog entries fail before publishing', () => {
  assert.throws(() => releaseNotes('## 2.0.10\nA\n## [v2.0.10]\nB', 'v2.0.10', repo), /Duplicate/);
});
