import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { checkOrder, checkSamples } from './browser-samples.mjs';

// Pinned from the v2.0.113 ZIP, checked independently of the loops that generate
// the reports. Replacing the same case in every engine must still fail.
const fixtures = JSON.parse(readFileSync(new URL('./browser-digests-2.0.113.json', import.meta.url), 'utf8'));
// Time both builds on the same runner. Keep the original file digests above
// independent of the release used for the timing comparison.
export const performanceReference = Object.freeze({
  version: '2.0.126',
  digest: '3777d4db85c91bd441e702b299240681e6a1cb59f4a52036e510d4c966ef872a',
});

// Each runner builds independently. Bind the comparison to every file in the
// site that passed the quality checks, including the worker and shared chunks.
export async function siteManifest(directory) {
  const files = {};
  for (const entry of await readdir(directory, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue;
    assert.ok(entry.isFile(), 'Unexpected site entry ' + entry.name);
    const path = join(entry.parentPath, entry.name);
    const name = relative(directory, path).split(sep).join('/');
    files[name] = createHash('sha256')
      .update(await readFile(path))
      .digest('hex');
  }
  assert.ok(files['index.html'], 'Missing site index');
  return files;
}

function checkedFiles(build, section) {
  const expected = fixtures[section];
  const rows = build[section];
  assert.deepEqual(
    Object.keys(rows).sort(),
    Object.keys(expected).sort(),
    section + ' cases for ' + build.version,
  );
  const files = {};
  for (const [name, reference] of Object.entries(expected)) {
    const row = rows[name];
    const label = build.version + ' ' + section + ' ' + name;
    assert.match(row.sha256, /^[a-f0-9]{64}$/, label);
    const digest = section === 'mixer' ? row.sha256 : { sha256: row.sha256, bytes: row.bytes };
    assert.deepEqual(digest, reference, label + ' differs from the pinned file');
    checkSamples(section, name, row);
    files[name] = digest;
  }
  return files;
}

export function checkPair(pair, reference, withBoundaries) {
  assert.equal(pair.previous.version, reference.version);
  checkOrder({ ...pair, reference }, withBoundaries);
  function compare(section) {
    checkedFiles(pair.previous, section);
    return checkedFiles(pair, section);
  }
  return {
    exports: compare('exports'),
    boundaries: withBoundaries ? compare('boundaries') : undefined,
    mixer: compare('mixer'),
  };
}
