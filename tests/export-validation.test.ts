import assert from 'node:assert/strict';
import test from 'node:test';
import { TableEncoder, exportData, matchesSource, type ExportSettings } from '../src/lib/export';

function scan(values: Int32Array, settings: ExportSettings, bytes: Uint8Array) {
  const checks = matchesSource(values, settings, 'int32', bytes);
  let pauses = 0;
  for (;;) {
    const step = checks.next();
    if (step.done) return { valid: step.value, pauses };
    pauses++;
  }
}

for (const format of ['csv', 'kick'] as const) {
  const settings = { format, elementType: 'int32', numberBase: 'decimal' } as const;

  test(format + ' checks exact ASCII across signs, decimal widths, row ends and partial rows', () => {
    const values = Int32Array.of(
      -2147483648,
      2147483647,
      -1,
      0,
      9,
      10,
      -99,
      100,
      -999,
      1000,
      9999,
      -10000,
      100000,
      1000000,
      -10000000,
      100000000,
      1000000000,
    );
    const { bytes } = exportData(values, settings);
    assert.ok(scan(values, settings, bytes).valid);
    for (let i = 0; i < bytes.length; i++) {
      const wrong = bytes.slice();
      wrong[i] = wrong[i]! ^ 1;
      assert.equal(scan(values, settings, wrong).valid, false, 'altered byte ' + i);
      assert.equal(scan(values, settings, bytes.subarray(0, i)).valid, false, 'short file ' + i);
    }
    const extra = new Uint8Array(bytes.length + 1);
    extra.set(bytes);
    assert.equal(scan(values, settings, extra).valid, false);
    for (const token of ['-01', '+1', '-0', '00', ' 0', '0 ', '0.0', '1e0']) {
      const text = exportData([0], settings).text.replace('0', token);
      assert.equal(scan(Int32Array.of(0), settings, new TextEncoder().encode(text)).valid, false, token);
    }
  });

  test(format + ' yields while verifying a full worker export and catches late corruption', () => {
    const values = Int32Array.from({ length: 16387 }, (_, i) => Math.imul(i, -1640531527));
    const { bytes } = new TableEncoder().encode(values, settings).exported;
    assert.deepEqual(bytes, exportData(values, settings).bytes);
    const check = scan(values, settings, bytes);
    assert.ok(check.valid && check.pauses > 1);
    bytes[bytes.length - 4] = 255;
    assert.equal(scan(values, settings, bytes).valid, false);
  });
}
