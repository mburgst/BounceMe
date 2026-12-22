import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultSettings } from '../src/lib/core';
import { EngineSession } from '../src/lib/engine-task';
import { generationIdentity } from '../src/lib/generation-identity';
import { prepareEngineResponse } from '../src/lib/engine-transport';
import { readDelivery } from '../src/lib/engine-validation';
import { exportFormats, type ExportSettings } from '../src/lib/export';

function transfer(pointCount: number, format: ExportSettings, previewOnly = false) {
  const settings = { ...defaultSettings(), pointCount };
  const expected = { identity: generationIdentity(settings), settings, format, previewOnly };
  const prepared = prepareEngineResponse(1, new EngineSession().run(settings, format, previewOnly));
  const reply = structuredClone(prepared.response, { transfer: prepared.transfer });
  const read = () => readDelivery(reply, expected);
  read();
  return { snapshot: reply.snapshot, read };
}

test('binary previews cover exact little-endian bytes, offsets, totals and truncation', () => {
  for (const [elementType, width] of [
    ['uint8', 1],
    ['uint16', 2],
    ['int32', 4],
  ] as const) {
    const limit = 256 / width;
    for (const count of new Set([limit, limit + 1, 256, 257, 999999])) {
      for (const previewOnly of [false, true]) {
        const { snapshot, read } = transfer(
          count,
          { format: 'binary', elementType, numberBase: 'hex' },
          previewOnly,
        );
        assert.equal(snapshot.deferred, previewOnly && count > limit);
        const original = snapshot.previewText;
        const last = original.split('\n').find(line => line.startsWith('000000F0'))!;
        const end = original.indexOf(last) + last.length - 1;
        const edits = [
          original.replace('  FF', '  00'),
          original.replace('000000F0', '000000E0'),
          original.replace('little-endian', 'middle-endian'),
          original.replace(/^\d/, '0'),
          original.slice(0, end) + (original[end] === '0' ? '1' : '0') + original.slice(end + 1),
        ];
        if (count > limit) edits.push(original.replace(/\d additional/, 'X additional'));
        for (const edit of edits) {
          assert.notEqual(edit, original);
          assert.equal(edit.length, original.length);
          snapshot.previewText = edit;
          assert.throws(read, /binary preview/);
        }
        snapshot.previewText = original;
        read();
      }
    }
  }
});

test('a newline and matching byte length cannot disguise a missing CSV value', () => {
  for (const count of [8192, 8193, 999999]) {
    const { snapshot, read } = transfer(count, { format: 'csv', elementType: 'auto', numberBase: 'decimal' });
    const file = snapshot.exported;
    const original = file.bytes;
    file.bytes = original.slice(0, original.lastIndexOf(44) + 1);
    file.bytes[file.bytes.length - 1] = 10;
    snapshot.fileBytes = file.bytes.length;
    assert.throws(read, /download/);
    file.bytes = new Uint8Array(original.length + 2);
    file.bytes.set(original);
    file.bytes.set([44, 49, 10], original.length - 1);
    snapshot.fileBytes = file.bytes.length;
    assert.throws(read, /download/);
  }
});

test('every source format rejects altered previews and equal-length changes anywhere in the file', () => {
  for (const { id: format } of exportFormats) {
    if (format === 'binary') continue;
    for (const numberBase of ['decimal', 'hex'] as const) {
      const options = { format, numberBase, elementType: 'auto' as const };
      for (const previewOnly of [false, true]) {
        const { snapshot, read } = transfer(8193, options, previewOnly);
        const text = snapshot.previewText;
        snapshot.previewText = 'X' + text.slice(1);
        assert.throws(read, /preview/);
        snapshot.previewText = text;
        if (previewOnly) continue;
        const { bytes } = snapshot.exported;
        for (const i of [0, Math.floor(bytes.length / 2), bytes.length - 2, bytes.length - 1]) {
          const saved = bytes[i]!;
          bytes[i] = saved ^ 1;
          assert.throws(read, /download/);
          bytes[i] = saved;
        }
      }
    }
  }
});
