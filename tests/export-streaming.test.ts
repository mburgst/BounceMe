import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  exportData,
  exportFormats,
  exportText,
  type ActualElementType,
  type ExportSettings,
} from '../src/lib/export';

interface ReferenceCase {
  id: string;
  count: number;
  settings: ExportSettings;
  actualElementType: ActualElementType;
  fileExtension: string;
  mimeType: string;
  isBinary: boolean;
  textCharacters: number;
  bytes: number;
  textSha256: string;
  bytesSha256: string;
  previewCharacters: number;
  previewSha256: string;
}

const reference = JSON.parse(
  readFileSync(new URL('./reference/export-streaming-reference.json', import.meta.url), 'utf8'),
) as { baselineVersion: string; baselineCommit: string; cases: ReferenceCase[] };

function digest(value: string | Uint8Array): string {
  return createHash('sha256').update(value).digest('hex');
}

function valuesFor(item: ReferenceCase): Int32Array {
  if (item.id.includes('/int32/')) {
    const values = Int32Array.from({ length: item.count }, (_, index) => Math.imul(index + 1, 0x9e3779b9));
    values.set([-2147483648, 2147483647, -1, 0, 1]);
    return values;
  }
  return item.id.includes('/uint16/')
    ? Int32Array.from({ length: item.count }, (_, index) => (index * 73) % 65536)
    : Int32Array.from({ length: item.count }, (_, index) => ((index * 73) % 256) - 128);
}

test('bounded export encoding preserves 26 captured pre-refactor files, texts, previews and metadata', () => {
  assert.equal(reference.baselineVersion, '2.0.7');
  assert.equal(reference.baselineCommit, 'da2406b5104ecff48c6b5d488038b6f9b997e2b4');
  assert.equal(reference.cases.length, 26);
  for (const item of reference.cases) {
    const values = valuesFor(item);
    const result = exportData(values, item.settings);
    assert.equal(result.actualElementType, item.actualElementType, item.id);
    assert.equal(result.fileExtension, item.fileExtension, item.id);
    assert.equal(result.mimeType, item.mimeType, item.id);
    assert.equal(result.isBinary, item.isBinary, item.id);
    assert.equal(result.bytes.byteLength, item.bytes, item.id);
    assert.equal(digest(result.bytes), item.bytesSha256, item.id);
    assert.equal(result.text.length, item.textCharacters, item.id);
    assert.equal(digest(result.text), item.textSha256, item.id);
    const preview = exportText(values.subarray(0, 8192), {
      ...item.settings,
      elementType: result.actualElementType,
    });
    assert.equal(preview.length, item.previewCharacters, item.id);
    assert.equal(digest(preview), item.previewSha256, item.id);
  }
});

test('source previews share formatting and validation without allocating encoded bytes', context => {
  const encode = context.mock.method(TextEncoder.prototype, 'encode');
  const encodeInto = context.mock.method(TextEncoder.prototype, 'encodeInto');
  const values = Int32Array.from({ length: 8192 }, (_, index) => ((index * 73) % 256) - 128);
  for (const { id: format } of exportFormats) {
    if (format === 'binary') continue;
    for (const numberBase of ['decimal', 'hex'] as const) {
      assert.ok(exportText(values, { format, numberBase, elementType: 'int8' }).length > 0);
    }
  }
  assert.equal(encode.mock.callCount(), 0);
  assert.equal(encodeInto.mock.callCount(), 0);
  assert.throws(() => exportText([256], { format: 'turbo', numberBase: 'hex', elementType: 'auto' }), /8-bit/);
  assert.throws(() => exportText([0.5], { format: 'csv', numberBase: 'decimal', elementType: 'auto' }), TypeError);
  assert.throws(() => exportText([-1], { format: 'c', numberBase: 'hex', elementType: 'uint8' }), RangeError);
});

test('lazy direct export text remains independent of sample changes and mutated or transferred bytes', context => {
  const item = reference.cases.find(item => item.id === 'c/int32/hex/8193')!;
  const values = valuesFor(item);
  const result = exportData(values, item.settings);
  const descriptor = Object.getOwnPropertyDescriptor(result, 'text');
  assert.equal(typeof descriptor?.get, 'function');
  assert.equal(typeof descriptor?.set, 'function');
  assert.equal(descriptor?.enumerable, true);
  assert.equal(descriptor?.configurable, true);
  values.fill(0);
  result.bytes.fill(0);
  const originalJoin = Array.prototype.join;
  let joins = 0;
  Array.prototype.join = function (separator?: string): string {
    joins++;
    return originalJoin.call(this, separator);
  };
  context.after(() => {
    Array.prototype.join = originalJoin;
  });
  const text = result.text;
  assert.equal(digest(text), item.textSha256);
  const firstAccessJoins = joins;
  assert.equal(firstAccessJoins, 1);
  assert.equal(result.text, text);
  assert.equal(joins, firstAccessJoins, 'Repeated text reads reuse the first joined string.');
  result.text = 'Replacement text';
  assert.equal(result.text, 'Replacement text');
  assert.equal(joins, firstAccessJoins);

  const transferred = exportData(valuesFor(item), item.settings);
  const received = structuredClone(transferred.bytes, { transfer: [transferred.bytes.buffer] });
  assert.equal(transferred.bytes.byteLength, 0);
  received.fill(0);
  assert.equal(digest(transferred.text), item.textSha256, 'Detaching bytes does not discard direct API text.');

  const replaced = exportData(valuesFor(item), item.settings);
  const beforeReplacement = joins;
  replaced.text = 'Assigned before first read';
  assert.equal(replaced.text, 'Assigned before first read');
  assert.equal(joins, beforeReplacement, 'The setter does not join the unused original rows.');
});

test('bounded source encoding preserves UTF-8 sizes and malformed-surrogate replacement', context => {
  const original = Number.prototype.toString;
  // Synthetic formatter tokens exercise the encoding layer beyond the ASCII
  // emitted by normal numeric exports, including two/four-byte characters and
  // isolated UTF-16 surrogates. This is not a target-language syntax fixture.
  context.mock.method(Number.prototype, 'toString', function (this: number, radix?: number): string {
    return radix === 16 && this.valueOf() === 42 ? 'π·Δ·🎵\ud800!\udc00' : original.call(this, radix);
  });
  const values = new Int32Array(8193).fill(42);
  // Use 16-bit literals so the formatter mock bypasses the shared byte lookup.
  const settings = { format: 'csv', numberBase: 'hex', elementType: 'uint16' } as const;
  const expected = exportText(values, settings);
  assert.ok(expected.length > 65536);
  const result = exportData(values, settings);
  assert.deepEqual(result.bytes, new TextEncoder().encode(expected));
  assert.equal(
    result.bytes.buffer.byteLength,
    result.bytes.byteLength,
    'The final buffer has no unused capacity.',
  );
  assert.equal(
    result.text,
    expected,
    'Direct text retains the original UTF-16 string, independently of UTF-8 replacement.',
  );
});
