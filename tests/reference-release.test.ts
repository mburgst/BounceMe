import assert from 'node:assert/strict';
import test from 'node:test';
import { previousRelease } from '../verification/reference-site.mjs';

const digest = 'a'.repeat(64);
function release(version: string) {
  return {
    tag_name: 'v' + version,
    draft: false,
    prerelease: false,
    assets: [{ name: 'BounceMe-Web-' + version + '.zip', digest: 'sha256:' + digest }],
  };
}

test('the comparison uses the nearest lower stable version even on reruns', () => {
  const releases = [
    release('2.1.0'),
    release('2.0.12'),
    release('2.0.9'),
    release('2.0.11-rc.1'),
    { ...release('2.0.11'), draft: true },
    { ...release('2.0.10'), prerelease: true },
    release('2.0.8'),
  ];
  assert.deepEqual(previousRelease(releases, '2.0.12'), { version: '2.0.9', digest });
  assert.deepEqual(previousRelease(releases, '2.1.0-rc.1'), { version: '2.0.12', digest });
});

test('missing or unverifiable Web assets block the release comparison', () => {
  const invalid = release('2.0.10');
  assert.throws(() => previousRelease([], '2.0.11'), /No preceding/);
  invalid.assets[0]!.digest = 'sha256:abc';
  assert.throws(() => previousRelease([invalid], '2.0.11'), /Missing digest/);
  invalid.assets = release('2.0.9').assets;
  assert.throws(() => previousRelease([invalid, release('2.0.9')], '2.0.11'), /Missing digest/);
});
