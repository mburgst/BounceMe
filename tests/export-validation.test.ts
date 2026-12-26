import assert from 'node:assert/strict';
import test from 'node:test';
import { TableEncoder, exportData, exportFormats, matchesSource, type ExportSettings } from '../src/lib/export';

function scan(values: Int32Array, settings: ExportSettings, bytes: Uint8Array) {
  assert.ok(settings.elementType !== 'auto');
  const checks = matchesSource(values, settings, settings.elementType, bytes);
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

test('all 16-bit hex words match the text formatter and pass independent byte validation', () => {
  const encoder = new TableEncoder();
  for (const elementType of ['int16', 'uint16'] as const) {
    const values = Int32Array.from({ length: 65536 }, (_, i) => (elementType === 'int16' ? i - 32768 : i));
    for (const { id: format } of exportFormats) {
      if (format === 'binary' || format === 'turbo') continue;
      const settings = { format, elementType, numberBase: 'hex' } as const;
      const { bytes } = encoder.encode(values, settings).exported;
      assert.deepEqual(bytes, exportData(values, settings).bytes, elementType + '/' + format);
      assert.deepEqual(scan(values, settings, bytes), { valid: true, pauses: 63 });
    }
  }
});

test('repeated Java byte literals validate both digits and the comma in a three-byte span', () => {
  const values = new Int32Array(8193).fill(0xab);
  const settings = { format: 'java', elementType: 'uint8', numberBase: 'hex' } as const;
  const { bytes, text } = exportData(values, settings);
  const start = text.indexOf('AB,AB,AB');
  assert.ok(start > 0);
  assert.deepEqual(scan(values, settings, bytes), { valid: true, pauses: 8 });
  for (const index of [start + 5, start + 6, start + 7]) {
    const bad = bytes.slice();
    bad[index] = bad[index]! ^ 32;
    assert.equal(scan(values, settings, bad).valid, false);
    assert.equal(scan(values, settings, bytes.subarray(0, index)).valid, false);
  }
});

test('repeated hex words check every byte up to a row break, a pause or the end of a view', () => {
  const values = new Int32Array(9219).fill(-0x1234);
  values.fill(-32768, 1026, 4097);
  values.fill(0x7abc, 4097, 8194);
  for (const { id: format } of exportFormats) {
    if (format === 'binary' || format === 'turbo') continue;
    const settings = { format, elementType: 'int16', numberBase: 'hex' } as const;
    const { bytes, text } = exportData(values, settings);
    const file = new Uint8Array(bytes.length + 7).subarray(3, 3 + bytes.length);
    file.set(bytes);
    assert.deepEqual(scan(values, settings, file), { valid: true, pauses: 9 });
    const word = ['acme', 'dasm', 'masm'].includes(format) ? 'EDCC' : '1234';
    const first = text.indexOf(word);
    const last = text.lastIndexOf(word);
    assert.ok(first > 0 && last > first + 48);
    for (const start of [first, last - 20]) {
      for (let i = start; i < start + 24; i++) {
        assert.equal(scan(values, settings, file.subarray(0, i)).valid, false);
        file[i] = bytes[i]! ^ 1;
        assert.equal(scan(values, settings, file).valid, false, format + ' at byte ' + i);
        file[i] = bytes[i]!;
      }
    }
    // The following word changes on the sample side only. A matching run must stop there.
    const changed = values.slice();
    changed[1025] = 0x1234;
    assert.equal(scan(changed, settings, file).valid, false);
  }
});

test('decimal groups preserve every four-digit combination and interior zeroes', () => {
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

test('four-digit validation rejects every altered byte and respects the input view', () => {
  const settings = { format: 'csv', elementType: 'int32', numberBase: 'decimal' } as const;
  for (const n of [1000, -9090, 10000, -32768, 65535, 99999]) {
    const values = Int32Array.of(n);
    const { bytes } = exportData(values, settings);
    const buffer = new Uint8Array(bytes.length + 7);
    const file = buffer.subarray(3, 3 + bytes.length);
    file.set(bytes);
    assert.ok(scan(values, settings, file).valid);
    for (let i = 0; i < file.length; i++) {
      assert.equal(scan(values, settings, file.subarray(0, i)).valid, false);
      for (let byte = 0; byte < 256; byte++) {
        file[i] = byte;
        assert.equal(scan(values, settings, file).valid, byte === bytes[i]);
      }
      file[i] = bytes[i]!;
    }
  }
});

test('Int16 runs check every separator, sign and digit in overlapping and adjacent reads', () => {
  for (const format of ['csv', 'kick', 'acme'] as const) {
    const settings = { format, elementType: 'int16', numberBase: 'decimal' } as const;
    for (const n of [0, 12, 123, -123, 12345, -32768]) {
      const values = new Int32Array(19).fill(n);
      const { bytes } = exportData(values, settings);
      const buffer = new Uint8Array(bytes.length + 7);
      const view = buffer.subarray(3, 3 + bytes.length);
      view.set(bytes);
      assert.ok(scan(values, settings, view).valid);
      for (let i = 0; i < bytes.length; i++) {
        assert.equal(scan(values, settings, view.subarray(0, i)).valid, false);
        view[i] = bytes[i]! ^ 1;
        assert.equal(scan(values, settings, view).valid, false, format + '/' + n + ' at byte ' + i);
        view[i] = bytes[i]!;
      }
    }
  }
});

test('Int16 runs stop at changes, row prefixes and validation checkpoints', () => {
  const values = new Int32Array(8195).fill(-32768);
  for (const i of [15, 17, 510, 1026, 4095, 8194]) values[i] = -32767;
  for (const format of ['csv', 'kick', 'acme', 'dasm', 'masm', 'c', 'java', 'javascript'] as const) {
    const settings = { format, elementType: 'int16', numberBase: 'decimal' } as const;
    const { bytes } = new TableEncoder().encode(values, settings).exported;
    assert.deepEqual(bytes, exportData(values, settings).bytes);
    assert.deepEqual(scan(values, settings, bytes), { valid: true, pauses: 8 });
    const wrong = values.slice();
    for (const i of [15, 16, 512, 1023, 1024, 4096, 8192, 8194]) {
      wrong[i] = values[i] === -32768 ? -32767 : -32768;
      assert.equal(scan(wrong, settings, bytes).valid, false, format + ' at sample ' + i);
      wrong[i] = values[i]!;
    }
  }
});

test('decimal validation rejects matching prefixes, leading zeroes and overflow in a later block', () => {
  const settings = { format: 'kick', elementType: 'int32', numberBase: 'decimal' } as const;
  const values = new Int32Array(2050);
  values.set([10, -2147483648, 2147483647], 2047);
  const { text, bytes } = exportData(values, settings);
  assert.deepEqual(scan(values, settings, bytes), { valid: true, pauses: 2 });
  for (const [original, malformed] of [
    ['10', '100'],
    ['10', '010'],
    ['-2147483648', '-214748364'],
    ['-2147483648', '-02147483648'],
    ['2147483647', '6442450943'],
    ['2147483647', '1'.repeat(10000)],
  ] as const) {
    const invalid = text.replace(original, malformed);
    assert.notEqual(invalid, text);
    assert.equal(scan(values, settings, new TextEncoder().encode(invalid)).valid, false);
  }
});

test('decimal validation preserves the last unsigned 32-bit value across a row and pause', () => {
  const settings = { format: 'dasm', elementType: 'int32', numberBase: 'decimal' } as const;
  const values = new Int32Array(1025).fill(-1);
  const { bytes, text } = exportData(values, settings);
  assert.ok(text.endsWith('    dc.l 4294967295\n'));
  assert.deepEqual(scan(values, settings, bytes), { valid: true, pauses: 1 });
  const boundary = text.lastIndexOf('dc.l');
  for (const i of [boundary - 5, boundary, boundary + 4, bytes.length - 2]) {
    const bad = bytes.slice();
    bad[i] = 0;
    assert.equal(scan(values, settings, bad).valid, false);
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

for (const numberBase of ['decimal', 'hex'] as const) {
  test(numberBase + ' CSV uses one comma across block and preview row boundaries and only one final LF', () => {
    const settings = { format: 'csv', elementType: 'int32', numberBase } as const;
    const tokens = [-2147483648, 0, 2147483647, -1, 10, 100];
    const values = Int32Array.from({ length: 12289 }, (_, i) => tokens[i % tokens.length]!);
    const { bytes } = new TableEncoder().encode(values, settings).exported;
    const fields = Array.from(values, n =>
      numberBase === 'decimal'
        ? String(n)
        : (n < 0 ? '-0x' : '0x') + Math.abs(n).toString(16).toUpperCase().padStart(8, '0'),
    );
    const expected = fields.join(',') + '\n';
    assert.equal(new TextDecoder().decode(bytes), expected);
    assert.equal(bytes.byteLength, bytes.buffer.byteLength);
    assert.deepEqual(scan(values, settings, bytes), { valid: true, pauses: 12 });
    for (const index of [1, 1024, 4096, 8192, 12288]) {
      const comma = fields.slice(0, index).join(',').length;
      assert.equal(bytes[comma], 44);
      for (const at of [comma - 1, comma, comma + 1]) {
        const corrupted = bytes.slice();
        corrupted[at] = 32;
        assert.equal(scan(values, settings, corrupted).valid, false);
      }
    }
    for (const ending of ['', ',', ',\n', '\r\n', '\n\n']) {
      const altered = new TextEncoder().encode(expected.slice(0, -1) + ending);
      assert.equal(scan(values, settings, altered).valid, false);
    }
  });
}

test('digit groups retain byte order at odd offsets and partial final rows in both bases', () => {
  const edges = [0, 1, -1, 9, -10, 99, -100, 101, 999, 1000, 10001, 65535, -32768, -2147483648, 2147483647];
  const encoder = new TableEncoder();
  for (const count of [8193, 8207, 8208, 8209, 8703, 8704, 8705]) {
    const input = Int32Array.from({ length: count }, (_, i) => edges[i % edges.length]!);
    input[0] = -2147483648;
    input[count - 1] = -2147483648;
    for (const format of ['csv', 'c', 'java', 'masm'] as const) {
      for (const numberBase of ['decimal', 'hex'] as const) {
        const options = { format, numberBase, elementType: 'int32' } as const;
        const { bytes } = encoder.encode(input, options).exported;
        assert.equal(bytes.byteLength, bytes.buffer.byteLength);
        assert.deepEqual(bytes, exportData(input, options).bytes);
        assert.equal(scan(input, options, bytes).valid, true);
      }
    }
  }
});
