import assert from 'node:assert/strict';
import test from 'node:test';
import { checkConsistency, performanceReference } from '../verification/check-consistency.mjs';

const version = '2.0.117';
function fixture(engine: string) {
  function collection(length: number) {
    return Object.fromEntries(
      Array.from({ length }, (_, i) => {
        const file = { sha256: i.toString(16).padStart(64, '0'), bytes: i + 1 };
        return ['sample-' + i, file] as const;
      }),
    );
  }
  const data = { exports: collection(51), boundaries: collection(22), mixer: collection(7) };
  return {
    version,
    engine,
    passed: true,
    reference: { ...performanceReference },
    previous: { version: performanceReference.version, ...structuredClone(data) },
    ...data,
  };
}

function bundle() {
  const reports = ['chromium', 'firefox', 'webkit'].map(fixture);
  return { reports, last: reports[2]! };
}

test('the consistency check requires all three complete, matching builds', () => {
  const { reports } = bundle();
  assert.equal(checkConsistency(reports, version).version, version);
  assert.throws(() => checkConsistency(reports.slice(1), version));
  assert.throws(() => checkConsistency([...reports.slice(1), reports[2]], version));
  for (const change of [
    { passed: false },
    { version: 'old' },
    { reference: { ...performanceReference, digest: 'x' } },
  ]) {
    const { reports, last } = bundle();
    Object.assign(last, change);
    assert.throws(() => checkConsistency(reports, version));
  }
});

test('one engine cannot disagree even when its own reference matches it', () => {
  for (const section of ['exports', 'boundaries', 'mixer'] as const) {
    const { reports, last } = bundle();
    const item = last[section]['sample-1']!;
    item.sha256 = 'f'.repeat(64);
    assert.throws(() => checkConsistency(reports, version), /changed from reference/);
    last.previous[section]['sample-1']!.sha256 = item.sha256;
    assert.throws(() => checkConsistency(reports, version), /webkit mismatch/);
    item.sha256 = 'bad';
    assert.throws(() => checkConsistency(reports, version));
    delete last[section]['sample-1'];
    assert.throws(() => checkConsistency(reports, version));
  }
});

test('equal digests cannot hide inconsistent file lengths or changed fixture names', () => {
  const { reports, last } = bundle();
  const file = last.exports['sample-0']!;
  file.bytes++;
  assert.throws(() => checkConsistency(reports, version), /size/);
  last.previous.exports['sample-0']!.bytes++;
  assert.throws(() => checkConsistency(reports, version), /webkit mismatch/);
  for (const entry of [last, last.previous]) {
    entry.exports['unexpected'] = entry.exports['sample-0']!;
    delete entry.exports['sample-0'];
  }
  assert.throws(() => checkConsistency(reports, version), /sample-0/);
});
