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

test('decimal pairs preserve every four-digit combination and interior zeroes', () => {
  const values = Int32Array.from({ length: 20001 }, (_, i) => i - 10000);
  const settings = { format: 'csv', elementType: 'int32', numberBase: 'decimal' } as const;
  const encoder = new TableEncoder();
  for (const factor of [1, 10001]) {
    const input = values.map(value => value * factor);
    const { bytes } = encoder.encode(input, settings).exported;
    assert.equal(new TextDecoder().decode(bytes), input.join(',') + '\n');
    assert.ok(scan(input, settings, bytes).valid);
  }
});

test('decimal language bytes preserve signed extrema, Java chunk boundaries and C minimum macros', () => {
  const edges = [-2147483648, 2147483647, -1000000000, 1000000000, 0, -1, 1, 100, 99999, -99999];
  for (const format of ['c', 'java', 'javascript'] as const) {
    const settings = { format, elementType: 'int32', numberBase: 'decimal' } as const;
    for (const count of [8703, 8704, 8705]) {
      const values = Int32Array.from({ length: count }, (_, i) => edges[i % edges.length]!);
      values[count - 1] = -2147483648;
      const { bytes } = new TableEncoder().encode(values, settings).exported;
      assert.deepEqual(bytes, exportData(values, settings).bytes);
      assert.equal(bytes.byteLength, bytes.buffer.byteLength);
      const full = scan(values, settings, bytes);
      assert.ok(full.valid && full.pauses > 1);
      const text = new TextDecoder().decode(bytes);
      const token = format === 'c' ? 'INT32_MIN' : '-2147483648';
      const first = text.indexOf(token);
      const last = text.lastIndexOf(token);
      const lineBreak = text.lastIndexOf('\n', last);
      assert.ok(first > 0 && lineBreak > first && last > lineBreak);
      for (const index of [
        0,
        first,
        first + token.length - 1,
        first + token.length,
        lineBreak - 1,
        lineBreak,
        lineBreak + 1,
        last,
        bytes.length - 2,
        bytes.length - 1,
      ]) {
        const bad = bytes.slice();
        bad[index] = bad[index]! ^ 1;
        assert.equal(scan(values, settings, bad).valid, false, format + ' at ' + index);
      }
      assert.equal(scan(values, settings, bytes.subarray(0, bytes.length - 1)).valid, false);
      const extra = new Uint8Array(bytes.length + 1);
      extra.set(bytes);
      assert.equal(scan(values, settings, extra).valid, false);
    }
  }
});
