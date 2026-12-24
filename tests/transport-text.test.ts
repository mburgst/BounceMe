import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { defaultSettings, type GenerationResult } from '../src/lib/core';
import { defaultExportSettings, exportFormats } from '../src/lib/export';
import { EngineSession, TEXT_PREVIEW_LIMIT } from '../src/lib/engine-task';
import {
  prepareEngineResponse,
  restoreEngineSnapshot,
  type GenerationTransferState,
} from '../src/lib/engine-transport';

test('all export formats and bases retain exact text, bytes and metadata after a real transfer', () => {
  const settings = { ...defaultSettings(), pointCount: TEXT_PREVIEW_LIMIT + 1, minimum: -128, maximum: 127 };
  const session = new EngineSession();
  let previous: GenerationTransferState | undefined;
  let receivedGeneration: GenerationResult | undefined;
  let id = 0;

  for (const { id: format } of exportFormats) {
    for (const numberBase of ['decimal', 'hex'] as const) {
      const label = `${format}/${numberBase}`;
      const snapshot = session.run(settings, { format, numberBase, elementType: 'auto' });
      const expected = { ...snapshot.exported, bytes: snapshot.exported.bytes.slice() };
      const prepared = prepareEngineResponse(++id, snapshot, previous);
      const previousGeneration = receivedGeneration;
      assert.equal(Object.hasOwn(prepared.response.snapshot.exported, 'text'), false, label);
      assert.equal(prepared.transfer.length, previous ? 1 : 3, label);
      assert.equal(
        prepared.transfer.reduce((total, buffer) => total + buffer.byteLength, 0),
        expected.bytes.byteLength + (previous ? 0 : settings.pointCount * 8),
        label,
      );

      const reply = structuredClone(prepared.response, { transfer: prepared.transfer });
      assert.ok(
        prepared.transfer.every(buffer => buffer.byteLength === 0),
        label,
      );
      assert.equal(prepared.state.generation.values.length, settings.pointCount, label);
      assert.equal(Object.hasOwn(reply.snapshot.exported, 'text'), false, label);
      receivedGeneration = reply.snapshot.generation ?? receivedGeneration;
      assert.ok(receivedGeneration, label);
      const restored = restoreEngineSnapshot(reply.snapshot, receivedGeneration);

      assert.deepEqual(restored.exported, expected, label);
      assert.equal(restored.exported.bytes, reply.snapshot.exported.bytes, `${label}: bytes are not copied`);
      assert.equal(restored.generation, receivedGeneration, label);
      assert.equal(restored.previewText, snapshot.previewText, label);
      assert.equal(restored.previewLimited, true, label);
      if (previous) {
        assert.equal(reply.snapshot.generation, null, label);
        assert.equal(reply.generationId, previous.generationId, label);
        assert.equal(restored.generation, previousGeneration, `${label}: graph arrays are reused`);
      }
      previous = prepared.state;
    }
  }
});

test('complete text previews and binary hex dumps do not decode the export bytes', context => {
  const decode = context.mock.method(TextDecoder.prototype, 'decode');
  for (const [format, pointCount] of [
    ['csv', 1],
    ['c', TEXT_PREVIEW_LIMIT],
    ['binary', 1],
    ['binary', TEXT_PREVIEW_LIMIT + 1],
  ] as const) {
    const snapshot = new EngineSession().run(
      { ...defaultSettings(), pointCount },
      {
        ...defaultExportSettings(),
        format,
      },
    );
    const expected = snapshot.exported.text;
    const prepared = prepareEngineResponse(1, snapshot);
    const reply = structuredClone(prepared.response, { transfer: prepared.transfer });
    assert.ok(reply.snapshot.generation);
    const restored = restoreEngineSnapshot(reply.snapshot, reply.snapshot.generation);
    assert.equal(restored.exported.text, expected, `${format}/${pointCount}`);
    assert.equal(restored.exported.text, restored.previewText, `${format}/${pointCount}`);
  }
  assert.equal(decode.mock.callCount(), 0);
});

test('long UTF-8 source is decoded only on first full-text access and cached thereafter', context => {
  const snapshot = new EngineSession().run(
    { ...defaultSettings(), pointCount: TEXT_PREVIEW_LIMIT + 1 },
    {
      ...defaultExportSettings(),
      format: 'javascript',
    },
  );
  // Include multibyte characters to exercise UTF-8 reconstruction beyond numeric ASCII.
  const expected = '// Waveform π · 波 · 🎵\n' + snapshot.exported.text;
  snapshot.exported.text = expected;
  snapshot.exported.bytes = new TextEncoder().encode(expected);
  const prepared = prepareEngineResponse(1, snapshot);
  const reply = structuredClone(prepared.response, { transfer: prepared.transfer });
  assert.ok(reply.snapshot.generation);
  const decode = context.mock.method(TextDecoder.prototype, 'decode');
  const restored = restoreEngineSnapshot(reply.snapshot, reply.snapshot.generation);

  assert.equal(restored.exported.bytes, reply.snapshot.exported.bytes);
  assert.equal(restored.previewText, snapshot.previewText);
  assert.equal(restored.exported.fileExtension, '.js');
  assert.equal(decode.mock.callCount(), 0, 'preview, metadata and download bytes need no full string');
  assert.equal(restored.exported.text, expected);
  assert.equal(decode.mock.callCount(), 1);
  assert.equal(restored.exported.text, expected);
  assert.equal(decode.mock.callCount(), 1, 'repeated clipboard reads reuse the decoded text');
  assert.equal(decode.mock.calls[0]!.arguments[0], reply.snapshot.exported.bytes);
  assert.equal(Object.getOwnPropertyDescriptor(restored.exported, 'text')?.enumerable, true);
  restored.exported.text = 'Replacement text';
  assert.equal(restored.exported.text, 'Replacement text', 'the existing writable string API is preserved');
  assert.equal(decode.mock.callCount(), 1);
});

test('preparing a reply never reads the full source string', () => {
  const snapshot = new EngineSession().run(
    { ...defaultSettings(), pointCount: TEXT_PREVIEW_LIMIT + 1 },
    defaultExportSettings(),
  );
  Object.defineProperty(snapshot.exported, 'text', {
    enumerable: true,
    get() {
      throw new Error('The full text must not be read while preparing a transfer.');
    },
  });
  const prepared = prepareEngineResponse(1, snapshot);
  const reply = structuredClone(prepared.response, { transfer: prepared.transfer });
  assert.equal(Object.hasOwn(reply.snapshot.exported, 'text'), false);
  assert.equal(reply.snapshot.previewText, snapshot.previewText);
});

test('large decimal language exports write only the final byte buffer', context => {
  const encode = context.mock.method(TextEncoder.prototype, 'encode');
  const encodeInto = context.mock.method(TextEncoder.prototype, 'encodeInto');
  const session = new EngineSession();
  for (const format of ['c', 'javascript', 'java'] as const) {
    const snapshot = session.run(
      { ...defaultSettings(), pointCount: 65536 },
      { format, numberBase: 'decimal', elementType: 'auto' },
    );
    assert.equal(snapshot.exported.bytes.buffer.byteLength, snapshot.fileBytes);
    assert.ok(snapshot.fileBytes > 65536);
    assert.equal(typeof Object.getOwnPropertyDescriptor(snapshot.exported, 'text')?.get, 'function');
  }
  assert.equal(encode.mock.callCount(), 0);
  assert.equal(encodeInto.mock.callCount(), 0);
});

test('a maximum-size hex export writes bytes directly and omits its 12,750,012-character string from transport', context => {
  const settings = {
    ...defaultSettings(),
    pointCount: 999999,
    minimum: -999999,
    maximum: 999999,
    delta: true,
  };
  Object.assign(settings.pattern1, { patternId: 'Square', phases: 499999 });
  const encode = context.mock.method(TextEncoder.prototype, 'encode');
  const encodeInto = context.mock.method(TextEncoder.prototype, 'encodeInto');
  const snapshot = new EngineSession().run(settings, { format: 'kick', numberBase: 'hex', elementType: 'auto' });
  assert.equal(
    encode.mock.callCount(),
    0,
    'Neither a full source string nor a discarded preview buffer is encoded.',
  );
  assert.equal(encodeInto.mock.callCount(), 0, 'Hex output does not create intermediate text blocks.');
  assert.equal(snapshot.exported.bytes.buffer.byteLength, snapshot.fileBytes);
  assert.equal(typeof Object.getOwnPropertyDescriptor(snapshot.exported, 'text')?.get, 'function');
  assert.equal(
    createHash('sha256').update(snapshot.exported.bytes).digest('hex'),
    'b625302f5c237cb64973b13a555ef8d577c3723b55feb9781870cd5c665f4148',
    'Exact pre-refactor maximum export bytes.',
  );
  assert.equal(
    createHash('sha256').update(snapshot.previewText).digest('hex'),
    'de185b91082f0fc512b302d330a8dd4a0240ccef5e7806b494c6a3115ffaa7b9',
  );
  const expectedText = snapshot.exported.text;
  const expectedByteCount = snapshot.exported.bytes.byteLength;
  const prepared = prepareEngineResponse(1, snapshot);
  assert.equal(expectedText.length, 12_750_012);
  assert.equal(expectedByteCount, 12_750_012);
  assert.equal(snapshot.previewText.length, 104_471);
  assert.equal(Object.hasOwn(prepared.response.snapshot.exported, 'text'), false);
  assert.equal(
    prepared.transfer.reduce((total, buffer) => total + buffer.byteLength, 0),
    expectedByteCount + settings.pointCount * 12,
  );

  const reply = structuredClone(prepared.response, { transfer: prepared.transfer });
  assert.equal(snapshot.exported.bytes.byteLength, 0, 'the full byte buffer is transferred');
  assert.equal(reply.snapshot.exported.bytes.byteLength, expectedByteCount);
  assert.equal(Object.hasOwn(reply.snapshot.exported, 'text'), false);
  assert.ok(reply.snapshot.generation);
  const restored = restoreEngineSnapshot(reply.snapshot, reply.snapshot.generation);
  assert.equal(restored.exported.bytes, reply.snapshot.exported.bytes);
  assert.equal(restored.exported.text, expectedText, 'the complete source remains available to Copy');
  assert.equal(restored.previewText, snapshot.previewText);
  assert.equal(restored.previewSampleCount, TEXT_PREVIEW_LIMIT);
});
