import test from 'node:test';
import assert from 'node:assert/strict';
import { releaseProfile } from '../scripts/release-profile.mjs';

test('only published historical versions may use the two-entry build and original size budget', () => {
  for (const version of [
    undefined,
    '2.0.8',
    '2.0.36-rc.1',
    '2.0.36+local',
    '2.0.036',
    '2.0.37',
    '2.1.0',
    '3.0.9',
    'bad',
  ]) {
    assert.ok(releaseProfile(version).shared);
    assert.equal(releaseProfile(version).scriptKiB, 136);
  }
  for (let n = 9; n <= 36; n++) {
    const profile = releaseProfile('2.0.' + n);
    assert.equal(profile.shared, false);
    assert.equal(profile.scriptKiB, 144);
  }
});

test('each historical browser assertion remains required from its first release onward', () => {
  for (const [feature, first] of Object.entries({
    accessibility: 17,
    mixer: 23,
    exportRecovery: 24,
    decimalMixer: 29,
    independentLevels: 34,
    downloadDuringCopy: 120,
  })) {
    for (let n = 9; n <= 121; n++) {
      const profile = releaseProfile('2.0.' + n);
      assert.equal(profile[feature as keyof typeof profile], n >= first, feature + ' at 2.0.' + n);
    }
  }
});
