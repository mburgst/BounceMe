import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { checkDownload, checkRelease } from '../scripts/check-release.mjs';
import { releaseNotes } from '../scripts/release-notes.mjs';

const repo = 'owner/project';
const tag = 'v3.0.1';
const changelog = '## Unreleased\nNext\n## 3.0.1\n- Fix [exports](../README.md).\n## 3.0.0\nOlder';
const bytes = Buffer.from('archive');
const sha256 = createHash('sha256').update(bytes).digest('hex');
const digest = 'sha256:' + sha256;
const different = '0'.repeat(64);

function fixture(ref = tag) {
  const version = ref.replace(/^v/, '');
  const name = `BounceMe-Web-${version}.zip`;
  const url = `https://github.com/${repo}/releases/download/${ref}/${name}`;
  const markdown = changelog.replace('3.0.1', version);
  const { body } = releaseNotes(markdown, ref, repo);
  const release = {
    tag_name: ref,
    draft: false,
    published_at: '2026-12-21T12:00:00Z',
    prerelease: /^[^+]*-/.test(version),
    assets: [{ name, state: 'uploaded', digest, size: bytes.length, browser_download_url: url }],
    body: (body + '\n\nSHA-256 `' + sha256 + '`\n').replaceAll('\n', '\r\n'),
  };
  return { release, markdown, url };
}

test('published notes, build digest and downloaded bytes agree for stable and pre-release tags', () => {
  for (const ref of [tag, '3.0.1', 'v3.0.1-rc.2', '3.0.1+build-1']) {
    const { release, markdown, url } = fixture(ref);
    const [asset] = release.assets;
    assert.ok(asset);
    asset.browser_download_url = url.replaceAll('+', '%2B');
    const result = checkRelease(release, markdown, ref, repo, digest);
    assert.deepEqual(result, { url, sha256, size: bytes.length });
    checkDownload(bytes, result);
  }
});

test('rejects drafts, incorrect tags and wrong release types', () => {
  const { release } = fixture();
  for (const change of [{ draft: true }, { published_at: null }, { tag_name: 'v3.0.0' }, { prerelease: true }]) {
    assert.throws(() => checkRelease({ ...release, ...change }, changelog, tag, repo));
  }
});

test('rejects missing changelog entries, stale text, broken links and incorrect checksums in notes', () => {
  const { release } = fixture();
  assert.throws(() => checkRelease(release, '## 3.0.0\nOlder', tag, repo), /No changelog entry/);
  for (const text of ['Fix', 'blob/v3.0.1', 'download/v3.0.1', sha256]) {
    const body = release.body.replace(text, 'wrong');
    assert.throws(() => checkRelease({ ...release, body }, changelog, tag, repo), /Release notes differ/);
  }
});

test('requires a single uploaded website ZIP with the correct URL and build digest', () => {
  const { release } = fixture();
  const [asset] = release.assets;
  for (const assets of [
    [],
    [asset, asset],
    [{ ...asset, name: 'source.zip' }],
    [{ ...asset, state: 'new' }],
    [{ ...asset, browser_download_url: 'https://example.org/unrelated.zip' }],
    [{ ...asset, digest: null }],
  ]) {
    assert.throws(() => checkRelease({ ...release, assets }, changelog, tag, repo));
  }
  assert.throws(() => checkRelease(release, changelog, tag, repo, 'sha256:' + different), /build artifact/);
});

test('rejects truncated or modified downloads even when the published metadata agrees', () => {
  const expected = checkRelease(fixture().release, changelog, tag, repo);
  assert.throws(() => checkDownload(bytes.subarray(1), expected), /ZIP size/);
  const altered = Buffer.from(bytes);
  altered.writeUInt8(altered.readUInt8(0) ^ 1, 0);
  assert.throws(() => checkDownload(altered, expected), /SHA-256/);
});
