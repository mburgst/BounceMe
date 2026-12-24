import assert from 'node:assert/strict';
import test from 'node:test';
import { TableEncoder, exportData, exportFormats, matchesSource, type ExportSettings } from '../src/lib/export';
import { hex } from '../src/lib/export/literals';

test('hex byte pairs preserve every word, leading zeros and high unsigned bits', () => {
  for (let i = 0; i <= 65535; i++) {
    assert.equal(hex(i, 4), i.toString(16).toUpperCase().padStart(4, '0'));
    const large = Math.imul(i, -1640531527) >>> 0;
    assert.equal(hex(large, 8), large.toString(16).toUpperCase().padStart(8, '0'));
  }
});

test('the byte writer emits every unsigned word with canonical padding in CSV and MASM', () => {
  const values = Int32Array.from({ length: 65536 }, (_, i) => i);
  const words = Array.from(values, n => n.toString(16).toUpperCase().padStart(4, '0'));
  const encoder = new TableEncoder();
  const options = { numberBase: 'hex', elementType: 'uint16' } as const;
  const csv = encoder.encode(values, { ...options, format: 'csv' }).exported;
  assert.equal(new TextDecoder().decode(csv.bytes), words.map(w => '0x' + w).join(',') + '\n');
  const masm = encoder.encode(values, { ...options, format: 'masm' }).exported;
  const directives = [];
  for (let i = 0; i < words.length; i += 16) {
    const row = words.slice(i, i + 16).map(w => (/^[A-F]/.test(w) ? '0' : '') + w + 'h');
    directives.push('    dw ' + row.join(', '));
  }
  assert.equal(new TextDecoder().decode(masm.bytes), directives.join('\n') + '\n');
});

for (const { id: format } of exportFormats) {
  if (format === 'binary') continue;
  test(format + ' hexadecimal worker bytes match the text API at complete and partial row boundaries', () => {
    const limits = {
      int8: [-128, 127],
      uint8: [0, 255],
      int16: [-32768, 32767],
      uint16: [0, 65535],
      int32: [-2147483648, 2147483647],
    } as const;
    for (const elementType of Object.keys(limits) as Array<keyof typeof limits>) {
      if (format === 'turbo' && !elementType.endsWith('8')) continue;
      const [min, max] = limits[elementType];
      const settings: ExportSettings = { format, numberBase: 'hex', elementType };
      const edge = [
        min,
        max,
        0,
        1,
        -1,
        9,
        10,
        15,
        16,
        159,
        160,
        255,
        256,
        32767,
        -32767,
        -32768,
        -32769,
        65535,
        65536,
      ].filter(n => n >= min && n <= max);
      for (const size of [8703, 8704, 8705]) {
        const source = Int32Array.from({ length: size }, (_, i) => edge[i % edge.length]!);
        const { bytes } = new TableEncoder().encode(source, settings).exported;
        assert.deepEqual(bytes, exportData(source, settings).bytes);
        assert.equal(bytes.byteLength, bytes.buffer.byteLength);
        function valid(input: Uint8Array) {
          const scan = matchesSource(source, settings, elementType, input);
          let slices = 0;
          for (;;) {
            const step = scan.next();
            if (step.done) return step.value && slices > 1;
            slices++;
          }
        }
        assert.ok(valid(bytes));
        if (size === 8705) {
          assert.equal(valid(bytes.subarray(0, bytes.length - 1)), false);
          const longer = new Uint8Array(bytes.length + 1);
          longer.set(bytes);
          assert.equal(valid(longer), false);
          for (const index of [0, Math.floor(bytes.length / 2), bytes.length - 1]) {
            const wrong = bytes.slice();
            wrong[index] = wrong[index]! ^ 1;
            assert.equal(valid(wrong), false);
          }
        }
      }
    }
  });
}
