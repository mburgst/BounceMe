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
