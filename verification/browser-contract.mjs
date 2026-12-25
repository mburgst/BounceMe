import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkOrder, checkSamples } from './browser-samples.mjs';

// Pinned from the v2.0.113 ZIP, checked independently of the loops that generate
// the reports. Replacing the same case in every engine must still fail.
const fixtures = JSON.parse(readFileSync(new URL('./browser-digests-2.0.113.json', import.meta.url), 'utf8'));
// Time both builds on the same runner. Keep the original file digests above
// independent of the release used for the timing comparison.
export const performanceReference = Object.freeze({
  version: '2.0.120',
  digest: '6c2841078013e92208c45a50054937ad51f6c6df5837f2d3e092ad2958950ed1',
});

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
