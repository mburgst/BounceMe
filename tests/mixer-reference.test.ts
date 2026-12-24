import assert from 'node:assert/strict';
import test from 'node:test';
import { checkSamples } from '../verification/mixer-samples.mjs';

const settings = {
  pointCount: 3,
  mixMode: 'subtract',
  gainA: 72,
  gainB: 31,
  delta: true,
  pattern1: { patternId: 'Square' },
  pattern2: { patternId: 'SinusHi' },
};

function fixture() {
  const snapshot = {
    pattern1Values: Int32Array.of(12, 0, -72),
    pattern2Values: Int32Array.of(1, 21, 31),
    absoluteValues: Int32Array.of(111, -92, 0),
    values: Int32Array.of(111, -203, 92),
    startValue: 111,
  };
  const rows = new Int8Array(18);
  rows.set([12, 0, -72, 1, 21, 31, 111, -92, 0], 9);
  const bytes = new Uint8Array(14).subarray(1, 13);
  const file = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  snapshot.values.forEach((value, i) => file.setInt32(i * 4, value, true));
  return { snapshot, bytes, check: () => checkSamples(rows, 1, settings, snapshot, bytes) };
}

test('mixer diagnostics identify the first wrong sample, channel, mode and exact settings', () => {
  for (const field of ['pattern1Values', 'pattern2Values', 'absoluteValues', 'values'] as const) {
    const { snapshot, check } = fixture();
    check();
    const expected = snapshot[field][1];
    snapshot[field].fill(42, 1);
    assert.throws(check, (error: Error) => {
      assert.match(error.message, /case 2, Square \/ SinusHi, subtract/);
      assert.ok(error.message.includes(field + '[1] expected ' + expected + ', got 42'));
      assert.ok(error.message.includes(JSON.stringify(settings)));
      return true;
    });
  }
});

test('mixer reference checks anchors and signed little-endian bytes independently of the arrays', () => {
  const { snapshot, bytes, check } = fixture();
  snapshot.startValue = 9;
  assert.throws(check, /anchor\[0\] expected 111, got 9/);
  snapshot.startValue = 111;
  bytes[4] = 0;
  assert.throws(check, /exported Int32\[1\] expected -203, got -256/);
});
