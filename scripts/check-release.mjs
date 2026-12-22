import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { appendFile, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { releaseNotes, versionChanges } from './release-notes.mjs';

export function checkRelease(release, markdown, tag, repository, expectedDigest = '') {
  const version = tag.replace(/^v/, '');
  const filename = `BounceMe-Web-${version}.zip`;
  const url = `https://github.com/${repository}/releases/download/${tag}/${filename}`;
  assert.equal(release.tag_name, tag, 'Wrong release tag');
  assert.ok(!release.draft && release.published_at, 'Release is not published');
  assert.equal(release.prerelease, version.split('+')[0].includes('-'), 'Wrong pre-release status');

  const assets = release.assets.filter(asset => asset.name === filename);
  assert.equal(assets.length, 1, `Expected exactly one ${filename}`);
  const [asset] = assets;
  assert.equal(asset.state, 'uploaded', 'ZIP upload is incomplete');
  assert.equal(decodeURIComponent(asset.browser_download_url), url, 'Wrong ZIP URL');
  assert.match(asset.digest, /^sha256:[0-9a-f]{64}$/, 'Missing or invalid GitHub SHA-256 digest');
  if (expectedDigest) assert.equal(asset.digest, expectedDigest, 'ZIP differs from the verified build artifact');

  const { body, hasChanges } = releaseNotes(markdown, tag, repository);
  assert.ok(hasChanges, `No changelog entry for ${tag}`);
  const sha256 = asset.digest.slice('sha256:'.length);
  const notes = (release.body || '').replaceAll('\r\n', '\n').trimEnd();
  const namedDownload = repository === 'mburgst/BounceMe' && tag === 'v2.0.10';
  // Two historical releases predate the current notes template. Preserve the
  // original hand-written text and pin the ZIP which did not yet list a digest.
  if (repository === 'mburgst/BounceMe' && tag === 'v2.0.9') {
    assert.equal(
      createHash('sha256').update(notes).digest('hex'),
      '5cfdc40180dd0d03c8dd562fc49fe2d8eb410b086e100650204cfd214e5cbed5',
      'Archived v2.0.9 notes differ',
    );
    assert.equal(
      sha256,
      'c901d5ac510e06c6f60fab9eaeb662ce86dc9bab3c9bd0722af402d2fd244f7b',
      'Archived v2.0.9 ZIP differs',
    );
  } else if (namedDownload) {
    const changes = versionChanges(
      markdown,
      tag,
      `https://github.com/${repository}/blob/${tag}/docs/CHANGELOG.md`,
    );
    assert.ok(notes.startsWith("## What's new\n\n" + changes + '\n\n'), 'Archived v2.0.10 changes differ');
    assert.ok(notes.includes('SHA-256 `' + sha256 + '`'), 'Archived v2.0.10 checksum differs');
    assert.equal(
      createHash('sha256').update(notes).digest('hex'),
      '03c1873894a555746b70c10826ee0b4698ab18bf238d8592ff3e61db5c3d0c11',
      'Archived v2.0.10 notes differ',
    );
  } else {
    assert.equal(
      notes,
      body + '\n\nSHA-256 `' + sha256 + '`',
      'Release notes differ from the tagged changelog, links or SHA-256',
    );
  }
  // The archived v2.0.10 notes name the attachment directly. The asset URL
  // above and the downloaded bytes are checked for every version.
  if (namedDownload) assert.ok(notes.includes(`Download **${filename}**`), 'Missing ZIP filename');
  else assert.ok(notes.includes(`](${url})`), 'Missing public download link');
  return { url, size: asset.size, sha256 };
}

export function checkDownload(bytes, expected) {
  assert.equal(bytes.length, expected.size, 'Wrong ZIP size');
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    expected.sha256,
    'Downloaded ZIP failed SHA-256 check',
  );
}

// Newly published releases and their asset redirects can take a moment to propagate.
async function get(url, headers = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(url, { headers, signal: AbortSignal.timeout(30_000) });
      if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      if (attempt === 3) throw error;
      console.warn(`${error.message}. Retrying…`);
      await delay(2000 * 2 ** attempt);
    }
  }
}

async function main(tag, output) {
  if (!tag || !output) throw new Error('Usage: node scripts/check-release.mjs <tag> <output.zip>');
  const identifier = '[0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*';
  const versionTag = new RegExp(`^v?\\d+\\.\\d+\\.\\d+(?:-${identifier})?(?:\\+${identifier})?$`);
  assert.match(tag, versionTag, 'Invalid version tag');
  const repository = process.env.GITHUB_REPOSITORY || 'mburgst/BounceMe';
  const headers = process.env.GH_TOKEN ? { Authorization: `Bearer ${process.env.GH_TOKEN}` } : {};
  const api = async path =>
    JSON.parse((await get(`https://api.github.com/repos/${repository}/${path}`, headers)).toString());

  const { sha } = await api(`commits/refs/tags/${tag}`);
  if (process.env.EXPECTED_COMMIT) assert.equal(sha, process.env.EXPECTED_COMMIT, 'Tag moved after publication');
  const [release, changelog] = await Promise.all([
    api(`releases/tags/${tag}`),
    api(`contents/docs/CHANGELOG.md?ref=${sha}`),
  ]);
  const markdown = Buffer.from(changelog.content, 'base64').toString('utf8');
  const expected = checkRelease(release, markdown, tag, repository, process.env.EXPECTED_DIGEST);
  console.log(
    tag === 'v2.0.9' && repository === 'mburgst/BounceMe'
      ? 'Verified archived handwritten release notes for v2.0.9'
      : `Release notes match docs/CHANGELOG.md at ${sha} for ${tag}`,
  );

  // Fetch the verified asset URL without an API token or cookies.
  const bytes = await get(expected.url);
  checkDownload(bytes, expected);
  await writeFile(output, bytes, { flag: 'wx' });
  console.log(`Verified ${expected.url} (${bytes.length} bytes)\nSHA-256 ${expected.sha256}`);
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `sha256=${expected.sha256}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main(process.argv[2], process.argv[3]);
}
