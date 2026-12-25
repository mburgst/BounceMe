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

test('only the exact uppercase character is accepted in each half of every hexadecimal pair', () => {
  const values = new Int32Array(8193).fill(0x7fffffff);
  const settings = { format: 'csv', numberBase: 'hex', elementType: 'int32' } as const;
  const { bytes } = new TableEncoder().encode(values, settings).exported;
  for (let offset = 2; offset < 10; offset++) {
    const original = bytes[offset]!;
    for (let byte = 0; byte <= 255; byte++) {
      if (byte === original) continue;
      bytes[offset] = byte;
      const step = matchesSource(values, settings, 'int32', bytes).next();
      assert.equal(step.done, true);
      assert.equal(step.value, false);
    }
    bytes[offset] = original;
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

test('hex verification enforces canonical digits, signs, suffixes and late row boundaries', () => {
  const values = Int32Array.from(
    { length: 9219 },
    (_, i) => [-2147483648, -32768, 0xabcdef, -1, 0, 2147483647][i % 6]!,
  );
  for (const [format, tokens] of [
    ['c', ['INT32_MIN', '-0x00008000L', '0x00ABCDEF', ',\n    ', '\n};\n']],
    ['masm', ['0FFFFFFFFh', '80000000h', '\n    dd ']],
    ['java', ['-80000000', '00ABCDEF', '",\n        "', 'split(",")']],
    ['dasm', ['$FFFFFFFF', '\n    dc.l ']],
  ] as const) {
    const settings = { format, elementType: 'int32', numberBase: 'hex' } as const;
    const { bytes, text } = exportData(values, settings);
    function valid(input: Uint8Array) {
      const scan = matchesSource(values, settings, 'int32', input);
      for (;;) {
        const step = scan.next();
        if (step.done) return step.value;
      }
    }
    assert.ok(valid(bytes));
    for (const token of tokens) {
      const start = text.lastIndexOf(token);
      assert.ok(start > 0, format + ' ' + token);
      for (let i = start; i < start + token.length; i++) {
        const bad = bytes.slice();
        const code = bad[i]!;
        bad[i] = code >= 65 && code <= 70 ? code + 32 : code === 48 ? 49 : 255;
        assert.equal(valid(bad), false, format + ' changed ' + token + ' at ' + i);
      }
      assert.equal(valid(bytes.subarray(0, start + 1)), false);
    }
  }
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
