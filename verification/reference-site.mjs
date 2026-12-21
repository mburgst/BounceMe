import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { withSite } from './measure-browser.mjs';

// Keep the visual baseline stable across releases, even when the performance reference advances.
export const baseline = {
  version: '2.0.27',
  digest: 'f75780b3cc1bf1e7c01fe57f55df823f4eb315af723981d352de6f7f6e4e8bba',
};

function filename(version) {
  return `BounceMe-Web-${version}.zip`;
}

export function previousRelease(releases, version) {
  const compare = new Intl.Collator('en', { numeric: true }).compare;
  const current = version.split(/[-+]/)[0];
  const previous = releases
    .filter(r => !r.draft && !r.prerelease && /^v\d+\.\d+\.\d+$/.test(r.tag_name))
    .map(r => ({ version: r.tag_name.slice(1), assets: r.assets }))
    .filter(r => compare(r.version, current) < 0)
    .sort((a, b) => compare(b.version, a.version))[0];
  assert.ok(previous, 'No preceding stable release found');
  const asset = previous.assets.find(a => a.name === filename(previous.version));
  assert.match(asset?.digest ?? '', /^sha256:[a-f0-9]{64}$/, 'Missing digest for ' + filename(previous.version));
  return { version: previous.version, digest: asset.digest.slice(7) };
}

export async function withReference({ version, digest }, check, archive) {
  const temp = await mkdtemp(join(tmpdir(), 'bounceme-reference-'));
  try {
    if (!archive) {
      archive = join(temp, 'reference.zip');
      const url = `https://github.com/mburgst/BounceMe/releases/download/v${version}/${filename(version)}`;
      execFileSync('curl', [
        '--fail',
        '--silent',
        '--show-error',
        '--location',
        '--retry',
        '3',
        '--max-time',
        '60',
        '--output',
        archive,
        url,
      ]);
    }
    assert.equal(
      createHash('sha256')
        .update(await readFile(archive))
        .digest('hex'),
      digest,
      'Unexpected ZIP for v' + version,
    );
    const site = join(temp, 'site');
    execFileSync(process.platform === 'win32' ? 'python' : 'python3', ['-m', 'zipfile', '-e', archive, site]);
    return await withSite(site, check);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
