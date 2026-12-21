import assert from 'node:assert/strict';
import test from 'node:test';
import {
  defaultExportSettings,
  elementTypes,
  exportData,
  exportFormats,
  resolveElementType,
  type ActualElementType,
  type ElementType,
  type ExportFormat,
  type ExportSettings,
} from '../src/lib/export/index.ts';

const MIN = -2_147_483_648;
const MAX = 2_147_483_647;

function output(values: ArrayLike<number>, format: ExportFormat, hex = false, elementType: ElementType = 'auto') {
  return exportData(values, { format, numberBase: hex ? 'hex' : 'decimal', elementType });
}

test('export catalogs cover ten formats and all six type choices; defaults are independent', () => {
  assert.deepEqual(
    exportFormats.map(option => option.id),
    ['kick', 'csv', 'turbo', 'acme', 'dasm', 'masm', 'c', 'java', 'javascript', 'binary'],
  );
  assert.deepEqual(
    elementTypes.map(option => option.id),
    ['auto', 'uint8', 'int8', 'uint16', 'int16', 'int32'],
  );
  assert.ok([...exportFormats, ...elementTypes].every(option => option.label.length > 0));
  const a = defaultExportSettings();
  const b = defaultExportSettings();
  assert.deepEqual(a, { format: 'kick', numberBase: 'decimal', elementType: 'auto' });
  a.format = 'binary';
  assert.equal(b.format, 'kick');
});

test('Auto chooses the smallest type that holds the complete signed or unsigned range', () => {
  const cases: [number[], ActualElementType][] = [
    [[0, 255], 'uint8'],
    [[0, 256], 'uint16'],
    [[0, 65_535], 'uint16'],
    [[0, 65_536], 'int32'],
    [[-128, 127], 'int8'],
    [[-129, 127], 'int16'],
    [[-1, 255], 'int16'],
    [[-32_768, 32_767], 'int16'],
    [[-32_769, 32_767], 'int32'],
    [[-1, 65_535], 'int32'],
    [[MIN, MAX], 'int32'],
    [[-0], 'uint8'],
  ];
  for (const [values, expected] of cases) {
    assert.equal(resolveElementType(values), expected);
    assert.equal(output(values, 'binary').actualElementType, expected);
    assert.equal(resolveElementType([...values].reverse()), expected, 'range is independent of order');
  }
});

test('explicit element types reject overflow and signedness mismatches for every format', () => {
  const cases: [ActualElementType, number][] = [
    ['uint8', -1],
    ['uint8', 256],
    ['int8', -129],
    ['int8', 128],
    ['uint16', -1],
    ['uint16', 65_536],
    ['int16', -32_769],
    ['int16', 32_768],
    ['int32', MIN - 1],
    ['int32', MAX + 1],
  ];
  for (const [type, value] of cases) {
    assert.throws(() => resolveElementType([0, value], type), RangeError);
    for (const { id } of exportFormats) {
      assert.throws(
        () => output([0, value], id, true, type),
        error => {
          assert.ok(error instanceof RangeError);
          assert.match(error.message, /index 1/);
          assert.ok(error.message.includes(String(value)));
          return true;
        },
      );
    }
  }
});

test('noninteger, nonfinite, missing and nonnumeric samples cannot be silently coerced', () => {
  const invalid: unknown[] = [0.5, -0.5, NaN, Infinity, -Infinity, undefined, null, '12', 12n];
  for (const value of invalid) {
    assert.throws(() => output([0, value] as number[], 'binary'), TypeError);
  }
  assert.throws(() => output(new Array<number>(2), 'csv'), TypeError);
  assert.throws(() => output(new Uint32Array([2_147_483_648]), 'binary'), RangeError);
});

test('empty, malformed and invalid-settings inputs are rejected', () => {
  const badValues: unknown[] = [
    null,
    undefined,
    '123',
    {},
    { length: -1 },
    { length: 1.5 },
    { length: Infinity },
    { length: NaN },
    { length: 2_147_483_648 },
  ];
  for (const value of badValues) {
    assert.throws(() => output(value as ArrayLike<number>, 'csv'));
  }
  assert.throws(() => output([], 'csv'), /no values/i);
  for (const settings of [
    null,
    undefined,
    {},
    { ...defaultExportSettings(), format: 'unknown' },
    { ...defaultExportSettings(), numberBase: 'octal' },
    { ...defaultExportSettings(), elementType: 'uint32' },
  ]) {
    assert.throws(() => exportData([0], settings as ExportSettings), TypeError);
  }
  assert.throws(() => resolveElementType([0], 'invalid' as ElementType), TypeError);
});

test('typed arrays and ordinary ArrayLike objects have the same output without changing inputs', () => {
  const typed = new Int32Array([-1, 0, 255]);
  const expected = '-1,0,255\n';
  assert.equal(output(typed, 'csv').text, expected);
  assert.equal(output({ 0: -1, 1: 0, 2: 255, length: 3 }, 'csv').text, expected);
  assert.equal(output(Object.freeze([-1, 0, 255]), 'csv').text, expected);
  assert.deepEqual([...typed], [-1, 0, 255]);
});

const binaryCases: [ActualElementType, number[], number[]][] = [
  ['uint8', [0, 255], [0, 255]],
  ['int8', [-128, -1, 0, 127], [128, 255, 0, 127]],
  ['uint16', [0, 1, 255, 256, 65_535], [0, 0, 1, 0, 255, 0, 0, 1, 255, 255]],
  ['int16', [-32_768, -1, 0, 32_767], [0, 128, 255, 255, 0, 0, 255, 127]],
  ['int32', [MIN, -1, 0, MAX], [0, 0, 0, 128, 255, 255, 255, 255, 0, 0, 0, 0, 255, 255, 255, 127]],
];
for (const [type, values, expected] of binaryCases) {
  test(`binary ${type}: exact validated two's-complement bytes in little-endian order`, () => {
    const result = output(values, 'binary', false, type);
    assert.deepEqual([...result.bytes], expected);
    assert.deepEqual(output(values, 'binary', true, type).bytes, result.bytes, 'number base cannot change binary');
    assert.equal(result.actualElementType, type);
    assert.equal(result.isBinary, true);
    assert.equal(result.fileExtension, '.bin');
    assert.equal(result.mimeType, 'application/octet-stream');
  });
}

test('binary preview is bounded, accurately describes its type, and preserves the complete file', () => {
  const result = output(
    Array.from({ length: 1000 }, (_, index) => index),
    'binary',
  );
  assert.equal(result.bytes.length, 2000);
  assert.ok(result.text.startsWith('1000 elements · UInt16 · 2000 bytes · little-endian\n\n'));
  assert.ok(result.text.length < 2000);
  assert.match(result.text, /1744 additional bytes/);
  assert.deepEqual([...result.bytes.slice(-2)], [231, 3]);
  const small = output([-1, 0, 127], 'binary');
  assert.equal(small.text, '3 elements · Int8 · 3 bytes · little-endian\n\n00000000  FF 00 7F\n');
});

// Golden texts retained from the corrected C# exporter; these expectations do
// not derive their syntax or literals from the TypeScript implementation.
const textCases: [ExportFormat, string][] = [
  ['kick', '.var sineTable = List()\n.eval sineTable.add(-$01, $00, $7F)\n'],
  ['csv', '-0x01,0x00,0x7F\n'],
  ['turbo', '    .byte $FF, $00, $7F\n'],
  ['acme', '    !byte $FF, $00, $7F\n'],
  ['dasm', '    dc.b $FF, $00, $7F\n'],
  ['masm', '    db 0FFh, 00h, 7Fh\n'],
  ['c', '#include <stdint.h>\n\nstatic const int8_t sineTable[] = {\n    -0x01, 0x00, 0x7F\n};\n'],
  ['java', 'int[] sineTable = new int[] {\n    -0x01, 0x00, 0x7F\n};\n'],
  ['javascript', 'const sineTable = [\n    -0x01, 0x00, 0x7F\n];\n'],
];
for (const [format, expected] of textCases) {
  test(`${format}: exact signed-byte reference text and UTF-8 bytes`, () => {
    const result = output([-1, 0, 127], format, true);
    assert.equal(result.text, expected);
    assert.deepEqual(result.bytes, new TextEncoder().encode(expected));
    assert.equal(result.actualElementType, 'int8');
    assert.equal(result.isBinary, false);
  });
}

test('decimal lists keep mathematical signs while memory directives encode validated bits', () => {
  assert.equal(output([0, 255], 'kick').text, '.var sineTable = List()\n.eval sineTable.add(0, 255)\n');
  assert.equal(output([-1, 0, 127], 'csv').text, '-1,0,127\n');
  assert.equal(output([-1, 0, 127], 'masm').text, '    db 255, 0, 127\n');
  assert.equal(output([-1, 255], 'acme').text, '    !word 65535, 255\n');
  assert.equal(output([MIN, MAX], 'dasm').text, '    dc.l 2147483648, 2147483647\n');
  assert.equal(output([-0], 'csv', true).text, '0x00\n');
});

test('assembler widths and hexadecimal dialects hold across 16-bit and 32-bit boundaries', () => {
  assert.equal(output([-1, 255], 'acme', true).text, '    !word $FFFF, $00FF\n');
  assert.equal(output([-1, 255], 'dasm', true).text, '    dc.w $FFFF, $00FF\n');
  assert.equal(output([-1, 255], 'masm', true).text, '    dw 0FFFFh, 00FFh\n');
  assert.equal(output([MIN, MAX], 'acme', true).text, '    !32 $80000000, $7FFFFFFF\n');
  assert.equal(output([MIN, MAX], 'dasm', true).text, '    dc.l $80000000, $7FFFFFFF\n');
  assert.equal(output([MIN, MAX], 'masm', true).text, '    dd 80000000h, 7FFFFFFFh\n');
  assert.equal(output([-1], 'masm', true, 'int32').text, '    dd 0FFFFFFFFh\n');
  assert.throws(() => output([256], 'turbo'), /8-bit elements/);
  assert.throws(() => output([1], 'turbo', false, 'uint16'), /8-bit elements/);
});

test('C declares fixed-width signedness and portable signed minimum literals', () => {
  assert.equal(
    output([0, 255], 'c', true).text,
    '#include <stdint.h>\n\nstatic const uint8_t sineTable[] = {\n    0x00, 0xFF\n};\n',
  );
  for (const [type, expected] of [
    ['uint8', 'uint8_t'],
    ['int8', 'int8_t'],
    ['uint16', 'uint16_t'],
    ['int16', 'int16_t'],
    ['int32', 'int32_t'],
  ] as const) {
    assert.ok(output([0], 'c', false, type).text.includes(`static const ${expected} sineTable[]`));
  }
  assert.ok(output([MIN, -40_000, MAX], 'c', true).text.includes('INT32_MIN, -0x00009C40L, 0x7FFFFFFF'));
  assert.ok(output([-32_768, -32_767], 'c', true).text.includes('-0x8000L, -0x7FFF'));
  assert.ok(output([MIN], 'c').text.includes('INT32_MIN'));
});

test('Int32 minimum and unsigned 16-bit values remain correct in list/language formats', () => {
  assert.match(output([MIN], 'kick', true).text, /-\$80000000/);
  assert.equal(output([MIN], 'csv', true).text, '-0x80000000\n');
  assert.ok(output([MIN], 'java', true).text.includes('Integer.MIN_VALUE'));
  assert.ok(output([MIN], 'java').text.includes('-2147483648'));
  assert.ok(output([65_535], 'java', true).text.includes('int[] sineTable = new int[]'));
  assert.ok(output([65_535], 'java', true).text.includes('0xFFFF'));
  assert.ok(output([MIN], 'javascript', true).text.includes('-0x80000000'));
});

test('generated JavaScript evaluates to the original integers in both number bases', () => {
  const values = [MIN, -100_000, -1, 0, 65_536, MAX];
  for (const hexadecimal of [false, true]) {
    const code = output(values, 'javascript', hexadecimal).text;
    const readArray = new Function(code + '\nreturn sineTable;') as () => number[];
    assert.deepEqual(readArray(), values);
  }
});

test('Java keeps the literal initializer through 4096 values and preserves every signed value', () => {
  const values = Int32Array.from({ length: 4096 }, (_, index) => index - 2048);
  values[0] = MIN;
  values[values.length - 1] = MAX;
  for (const hexadecimal of [false, true]) {
    const text = output(values, 'java', hexadecimal).text;
    assert.ok(text.startsWith('int[] sineTable = new int[] {\n'));
    const body = text.slice(text.indexOf('{') + 1, text.lastIndexOf('}'));
    const restored = body.split(',').map(token => {
      const literal = token.trim();
      if (literal === 'Integer.MIN_VALUE') return MIN;
      return Number.parseInt(literal, hexadecimal ? 16 : 10);
    });
    assert.deepEqual(restored, [...values]);
  }
});

test('Java chunked initialization preserves 4097 and 12000 values in decimal and hexadecimal', () => {
  for (const count of [4097, 12000]) {
    const values = Int32Array.from({ length: count }, (_, index) => Math.imul(index + 1, 0x9e3779b9));
    values.set([MIN, MAX, -1, 0, 1]);
    values[count - 1] = MIN;
    for (const hexadecimal of [false, true]) {
      const result = output(values, 'java', hexadecimal);
      assert.ok(result.text.startsWith(`int[] sineTable = new int[${count}];\n{\n`));
      const chunks = [...result.text.matchAll(/^ {8}"([0-9A-Fa-f,-]+)",?$/gm)].map(match => match[1]!);
      assert.equal(chunks.length, Math.ceil(count / 512));
      const restored = chunks.flatMap(chunk =>
        chunk.split(',').map(token => Number.parseInt(token, hexadecimal ? 16 : 10)),
      );
      assert.deepEqual(restored, [...values]);
      assert.ok(chunks.every(chunk => new TextEncoder().encode(chunk).length < 65535));
      assert.match(result.text, new RegExp(`Integer\\.parseInt\\(sineTableValue, ${hexadecimal ? 16 : 10}\\)`));
      assert.deepEqual(result.bytes, new TextEncoder().encode(result.text));
    }
  }
});

test('line chunking preserves commas, elements and directives across the 16-element boundary', () => {
  const values = Array.from({ length: 17 }, (_, index) => index);
  assert.equal(
    output(values, 'acme')
      .text.split('\n')
      .filter(line => line.includes('!byte')).length,
    2,
  );
  assert.equal(
    output(values, 'kick')
      .text.split('\n')
      .filter(line => line.startsWith('.eval')).length,
    2,
  );
  assert.equal(output(values, 'csv').text, '0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16\n');
  for (const format of ['c', 'java', 'javascript'] as const) {
    const text = output(values, format).text;
    assert.ok(text.includes('14, 15,\n    16'));
    assert.ok(!text.includes(',,'));
  }
});

test('all exports are deterministic, use proper file metadata and leave samples unchanged', () => {
  const values = new Int32Array([0, 127, 255]);
  for (const { id } of exportFormats) {
    for (const hexadecimal of [false, true]) {
      const a = output(values, id, hexadecimal);
      const b = output(values, id, hexadecimal);
      assert.equal(a.text, b.text);
      assert.deepEqual(a.bytes, b.bytes);
      assert.ok(a.fileExtension.startsWith('.'));
      if (!a.isBinary) {
        assert.deepEqual(a.bytes, new TextEncoder().encode(a.text));
        assert.notDeepEqual([...a.bytes.subarray(0, 3)], [239, 187, 191]);
        assert.ok(!a.text.includes('\r'));
      }
      assert.deepEqual([...values], [0, 127, 255]);
    }
  }
  assert.equal(output([0], 'csv').fileExtension, '.csv');
  assert.equal(output([0], 'c').fileExtension, '.c');
  assert.equal(output([0], 'java').fileExtension, '.java');
  assert.equal(output([0], 'javascript').fileExtension, '.js');
  assert.equal(output([0], 'csv').mimeType, 'text/csv;charset=utf-8');
  assert.equal(output([0], 'javascript').mimeType, 'text/javascript;charset=utf-8');
  assert.equal(output([0], 'kick').mimeType, 'text/plain;charset=utf-8');
});
