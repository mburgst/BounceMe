import assert from 'node:assert/strict';
import test from 'node:test';
import { TableEncoder, matchesSource } from '../src/lib/export';

const directives = [
  ['turbo', ['.byte']],
  ['acme', ['!byte', '!word', '!32']],
  ['dasm', ['dc.b', 'dc.w', 'dc.l']],
  ['masm', ['db', 'dw', 'dd']],
] as const;

test('assembler decimal downloads store unsigned bit patterns with exact directives and line endings', () => {
  for (const [format, ops] of directives) {
    for (const [bits, type, op] of [
      [8, 'int8', ops.at(0)],
      [16, 'int16', ops.at(1)],
      [32, 'int32', ops.at(2)],
    ] as const) {
      if (!op) continue;
      const sign = 2 ** (bits - 1);
      const extremes = [-sign, sign - 1, -1, 0, 1, -10, 99, 100];
      for (const size of [8207, 8208, 8209]) {
        const samples = Int32Array.from({ length: size }, (_, i) => extremes[i % extremes.length]!);
        const settings = { format, elementType: type, numberBase: 'decimal' } as const;
        const { bytes } = new TableEncoder().encode(samples, settings).exported;
        const rows: string[] = [];
        for (let i = 0; i < samples.length; i += 16) {
          const row = Array.from(samples.subarray(i, i + 16), n => (n < 0 ? n + 2 ** bits : n));
          rows.push('    ' + op + ' ' + row.join(', '));
        }
        const reference: Uint8Array = new TextEncoder().encode(rows.join('\n') + '\n');
        assert.deepEqual(bytes, reference);
        function valid(source: Uint8Array) {
          const check = matchesSource(samples, settings, type, source);
          for (;;) {
            const step = check.next();
            if (step.done) return step.value;
          }
        }
        assert.ok(valid(bytes));
        for (const at of [4, 9, Math.floor(bytes.length / 2), bytes.length - 2, bytes.length - 1]) {
          const changed = bytes.slice();
          changed[at] = changed[at]! ^ 1;
          assert.equal(valid(changed), false);
        }
        assert.equal(valid(bytes.subarray(0, bytes.length - 1)), false);
      }
    }
  }
});
test('large decimal directives bypass intermediate UTF-8 conversion and keep the exact buffer', context => {
  const encode = context.mock.method(TextEncoder.prototype, 'encode');
  const into = context.mock.method(TextEncoder.prototype, 'encodeInto');
  for (const [format] of directives) {
    const elementType = format === 'turbo' ? 'int8' : 'int32';
    const source = new Int32Array(65537).fill(-1);
    const { exported } = new TableEncoder().encode(source, { format, elementType, numberBase: 'decimal' });
    assert.equal(exported.bytes.byteLength, exported.bytes.buffer.byteLength);
    assert.ok(exported.bytes.length > source.length);
    assert.equal(exported.bytes.at(-1), 10);
  }
  assert.equal(encode.mock.callCount(), 0);
  assert.equal(into.mock.callCount(), 0);
});
