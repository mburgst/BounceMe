import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultSettings } from '../src/lib/core';
import { defaultExportSettings, exportFormats, exportData, TableEncoder } from '../src/lib/export';
import { EngineSession, TEXT_PREVIEW_LIMIT } from '../src/lib/engine-task';
import { prepareEngineResponse, restoreEngineSnapshot } from '../src/lib/engine-transport';
import { ExportHistory } from '../src/components/export-history';
import { createRequest } from '../src/components/result-state';

const settings = { ...defaultSettings(), pointCount: TEXT_PREVIEW_LIMIT + 1 };

test('invalid preview limits never truncate values or silently select a full export', () => {
  const encoder = new TableEncoder();
  const input = Int32Array.of(10, 20, 30, 40);
  for (const format of ['csv', 'binary'] as const) {
    const options = { ...defaultExportSettings(), format };
    for (const limit of [-1, 0, 1.5, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      assert.throws(() => encoder.encode(input, options, limit), {
        name: 'RangeError',
        message: /preview limit/,
      });
    }
  }
});

test('custom preview counts agree with the text and binary previews retain their byte budget', () => {
  const encoder = new TableEncoder();
  const input = Int32Array.of(10, 20, 30, 40);
  const options = { ...defaultExportSettings(), format: 'csv' as const };
  for (const limit of [1, 3, 4, 5, Number.MAX_SAFE_INTEGER, undefined]) {
    const result = encoder.encode(input, options, limit);
    const shown = Math.min(input.length, limit ?? input.length);
    assert.equal(result.plan.shown, shown);
    assert.equal(result.deferred, shown < input.length);
    assert.equal(result.exported.text, input.subarray(0, shown).join(',') + '\n');
    assert.equal(result.exported.bytes.length === 0, result.deferred);
  }
  const binary = encoder.encode(new Int32Array(65), { ...options, format: 'binary', elementType: 'int32' }, 1);
  assert.equal(binary.plan.shown, 64);
  assert.ok(binary.deferred);
});

test('a muted edit retains the active oversized file with fresh previews but never expands history', () => {
  const history = new ExportHistory();
  const session = new EngineSession();
  const input = { ...settings, pointCount: 350000, mix: true, mixMode: 'add' as const, gainA: 0 };
  const format = { format: 'c', numberBase: 'hex', elementType: 'int32' } as const;
  const request = createRequest(input, format);
  const full = session.run(input, format);
  const current = {
    request,
    snapshot: full,
    requestKey: request.requestKey,
    generationKey: request.generationKey,
  };
  assert.ok(full.fileBytes > 4 * 1024 * 1024);
  history.select(request.outputKey, request.fileKey);
  history.remember(request.fileKey, full);
  const edited = { ...input, pattern1: { ...input.pattern1, phaseShift: 45 } };
  const task = createRequest(edited, format);
  const preview = session.run(edited, format, true);
  assert.ok(preview.deferred);
  const output = history.resolvePreview(task, preview, current);
  assert.equal(output.deferred, false);
  assert.equal(output.exported.bytes, full.exported.bytes);
  assert.equal(output.fileBytes, full.fileBytes);
  assert.equal(output.generation, preview.generation);
  assert.notEqual(output.generation.pattern1Values, full.generation.pattern1Values);
  assert.equal(history.select(task.outputKey, task.fileKey, preview.generation), undefined);
  assert.equal(history.resolvePreview(task, preview, null), preview);
  assert.equal(history.resolvePreview(task, preview, { ...current, requestKey: '' }), preview);
  assert.equal(history.resolvePreview(task, preview, { ...current, snapshot: preview }), preview);
  const replaced = structuredClone(preview);
  assert.equal(history.resolvePreview(task, replaced, current), replaced);
  const decimal = { ...format, numberBase: 'decimal' as const };
  const changed = session.run(edited, decimal, true);
  assert.equal(history.resolvePreview(createRequest(edited, decimal), changed, current), changed);
  const audible = { ...edited, gainA: 75 };
  const mixed = session.run(audible, format, true);
  assert.equal(history.resolvePreview(createRequest(audible, format), mixed, current), mixed);
});

test('a later sample can widen the whole binary preview while text still shows 8192 values', () => {
  const session = new EngineSession();
  for (const [maximum, width] of [
    [255, 1],
    [256, 2],
    [65536, 4],
  ] as const) {
    const request = { ...settings, maximum };
    request.pattern1 = { ...settings.pattern1, patternId: 'Square', phases: 0, startPercent: 0 };
    // Both widening thresholds are crossed after the 256-byte preview.
    const options = defaultExportSettings();
    const preview = session.run(request, { ...options, format: 'binary' }, true);
    assert.equal(preview.generation.values.at(-1), maximum);
    assert.equal(preview.previewSampleCount, 256 / width);
    assert.equal(preview.fileBytes, settings.pointCount * width);
    assert.equal(preview.exported.bytes.length, 0);
    const source = session.run(request, { ...options, format: 'csv' }, true);
    assert.equal(source.exported.actualElementType, preview.exported.actualElementType);
    assert.equal(source.previewSampleCount, 8192);
    assert.equal(source.fileBytes, 0);
  }
});

test('decimal worker output matches the reference at every Int32 digit transition and row ending', () => {
  const edges = [0, 2147483647, -2147483648];
  for (let n = 1; n <= 1e9; n *= 10) edges.push(n - 1, n, n + 1, 1 - n, -n, -n - 1);
  for (const count of [8207, 8208, 8209]) {
    const source = Int32Array.from({ length: count }, (_, i) => edges[i % edges.length]!);
    for (const format of ['csv', 'kick'] as const) {
      const options = { ...defaultExportSettings(), format };
      const actual = new TableEncoder().encode(source, options).exported;
      assert.ok(Buffer.from(actual.bytes).equals(Buffer.from(exportData(source, options).bytes)));
    }
  }
});
test('decimal CSV starts exactly at byte zero for short values and leading groups', () => {
  const encoder = new TableEncoder();
  const options = { ...defaultExportSettings(), format: 'csv' as const };
  for (const first of [0, 7, 42, 105, -8, -99, -101, -128, 1000, -1001, 1000000, -1000000000, -2147483648]) {
    const values = new Int32Array(TEXT_PREVIEW_LIMIT + 1);
    values[0] = first;
    values[1] = 9;
    values[2] = first < 0 ? 127 : 255;
    const { bytes } = encoder.encode(values, options).exported;
    assert.equal(bytes.byteLength, bytes.buffer.byteLength);
    assert.equal(Buffer.from(bytes).toString(), values.join(',') + '\n');
  }
});

test('every signed and unsigned 16-bit value keeps its decimal spelling and directive bits', () => {
  const encoder = new TableEncoder();
  for (const elementType of ['int16', 'uint16'] as const) {
    const values = Int32Array.from({ length: 65536 }, (_, i) => (elementType === 'int16' ? i - 32768 : i));
    for (const { id: format } of exportFormats) {
      if (format === 'binary' || format === 'turbo') continue;
      const options = { ...defaultExportSettings(), format, elementType };
      const actual = encoder.encode(values, options).exported;
      assert.equal(actual.actualElementType, elementType);
      assert.equal(actual.bytes.buffer.byteLength, actual.bytes.length);
      assert.deepEqual(actual.bytes, exportData(values, options).bytes, elementType + '/' + format);
    }
  }
});

test('wide decimal CSV fits every leading group at the start of the buffer', () => {
  const encoder = new TableEncoder();
  const options = { ...defaultExportSettings(), format: 'csv', elementType: 'int32' } as const;
  for (const n of [0, 9, 10, 99, 100, 999, 1000, 9999, 10000, 1000001, 9990000, 100000001, 2147483647]) {
    for (const sign of [-1, 1]) {
      const values = new Int32Array(TEXT_PREVIEW_LIMIT + 1);
      values.set([sign * n, 7, -9, 65535, 65536, -65535, -65536, -2147483648]);
      const { bytes } = encoder.encode(values, options).exported;
      assert.equal(Buffer.from(bytes).toString(), values.join(',') + '\n');
    }
  }
});

test('short Int16 CSV prefixes and interrupted runs fit the exact output buffer', () => {
  const encoder = new TableEncoder();
  const csv = { ...defaultExportSettings(), format: 'csv', elementType: 'int16' } as const;
  for (const n of [0, -1, 12, -123, 1234, -9999, 10000, -32768]) {
    const values = new Int32Array(16387).fill(n);
    values[8192] = 100;
    const { bytes } = encoder.encode(values, csv).exported;
    assert.equal(bytes.byteLength, bytes.buffer.byteLength);
    assert.deepEqual(bytes, exportData(values, csv).bytes);
  }
});

test('one encoder keeps decimal signs and directive widths across type changes', () => {
  const encoder = new TableEncoder();
  const samples = {
    uint8: [0, 9, 255],
    int8: [-128, -1, 0, 127],
    int16: [-32768, -1, 0, 9999, 32767],
    uint16: [0, 32768, 65535],
    int32: [-2147483648, -32769, 65536, 2147483647],
  };
  for (const elementType of ['uint8', 'int16', 'uint16', 'int32', 'int8', 'int16', 'uint8'] as const) {
    const pattern = samples[elementType];
    const values = Int32Array.from({ length: TEXT_PREVIEW_LIMIT + 17 }, (_, i) => pattern[i % pattern.length]!);
    for (const format of ['csv', 'kick', 'acme', 'dasm', 'masm', 'c'] as const) {
      const options = { ...defaultExportSettings(), format, elementType };
      const actual = encoder.encode(values, options).exported;
      assert.equal(actual.actualElementType, elementType);
      assert.deepEqual(actual.bytes, exportData(values, options).bytes, elementType + '/' + format);
    }
  }
});

test('Int16 decimal files preserve runs, alternating signs and partial rows', () => {
  const encoder = new TableEncoder();
  const values = Int32Array.from({ length: 16387 }, (_, i) =>
    i < 8192 ? (i < 4096 ? 12345 : -9999) : i % 2 ? 32767 : -32768,
  );
  values.set([1, 0, -9, 99, -999, 1000, -10000]);
  for (const format of ['csv', 'kick', 'acme', 'dasm', 'masm', 'c', 'java', 'javascript'] as const) {
    const options = { ...defaultExportSettings(), format, elementType: 'int16' } as const;
    const { bytes } = encoder.encode(values, options).exported;
    assert.deepEqual(bytes, exportData(values, options).bytes, format);
  }
});

test('all decimal groups retain interior zeroes, signs and unsigned directive values', () => {
  const encoder = new TableEncoder();
  const groups = [0, 1000, -1000, 1000000, -1000000, 1000000000, -1000000000, 2147482000, -2147482000];
  const values = Int32Array.from({ length: groups.length * 1000 }, (_, i) => {
    const base = groups[Math.floor(i / 1000)]!;
    return base < 0 ? base - (i % 1000) : base + (i % 1000);
  });
  for (const format of ['csv', 'c', 'acme', 'java'] as const) {
    const options = { ...defaultExportSettings(), format };
    assert.deepEqual(encoder.encode(values, options).exported.bytes, exportData(values, options).bytes);
  }
});

test('every 8-bit decimal value matches the text formatter in all dialects', () => {
  const encoder = new TableEncoder();
  for (const elementType of ['uint8', 'int8'] as const) {
    const values = Int32Array.from({ length: TEXT_PREVIEW_LIMIT + 17 }, (_, i) =>
      elementType === 'uint8' ? i % 256 : (i % 256) - 128,
    );
    for (const { id: format } of exportFormats) {
      if (format === 'binary') continue;
      const options = { ...defaultExportSettings(), elementType, format };
      assert.deepEqual(encoder.encode(values, options).exported.bytes, exportData(values, options).bytes, format);
    }
  }
});

test('repeated byte rows preserve the header, partial tail and isolated changes at either edge', () => {
  const encoder = new TableEncoder();
  for (const [format, columns] of [
    ['csv', 4096],
    ['java', 512],
    ['kick', 16],
    ['masm', 16],
    ['c', 16],
  ] as const) {
    const options = { ...defaultExportSettings(), format };
    const length = Math.max(16384, 11 * columns);
    for (const tail of [0, 1, columns - 1]) {
      const values = Int32Array.from({ length: length + tail }, (_, i) => ((i % columns) * 73) % 256);
      // Break runs at both ends of a row and change the encoded widths.
      values[2 * columns] = 255;
      values[7 * columns - 1] = 0;
      values[values.length - 1] = 7;
      const actual = encoder.encode(values, options).exported;
      assert.equal(actual.bytes.buffer.byteLength, actual.bytes.length);
      assert.deepEqual(actual.bytes, exportData(values, options).bytes, format + '/' + tail);
    }
  }
});

test('a caller can change and reuse a typed array without truncating binary data', () => {
  const values = Int32Array.of(12, 0);
  const encoder = new TableEncoder();
  const options = { ...defaultExportSettings(), format: 'binary' as const };
  assert.equal(encoder.encode(values, options).exported.actualElementType, 'uint8');
  values[1] = 300;
  assert.throws(() => encoder.encode(values, { ...options, elementType: 'uint8' }), /300 at index 1/);
  const result = encoder.encode(values, options);
  assert.equal(result.exported.actualElementType, 'uint16');
  assert.deepEqual([...result.exported.bytes], [12, 0, 44, 1]);
  values[1] = -1;
  assert.equal(encoder.encode(values, options).exported.actualElementType, 'int8');
});

test('mutable input tails and detached buffers never reuse a stale preview range', () => {
  const encoder = new TableEncoder();
  const values = new Int32Array(TEXT_PREVIEW_LIMIT + 1);
  const options = { ...defaultExportSettings(), format: 'c' as const };
  const preview = () => encoder.encode(values, options, TEXT_PREVIEW_LIMIT);
  assert.equal(preview().max, 0);
  values[TEXT_PREVIEW_LIMIT] = 65536;
  const changed = preview();
  assert.equal(changed.max, 65536);
  assert.match(changed.exported.text, /int32_t sineTable/);
  assert.equal(changed.deferred, true);
  structuredClone(values, { transfer: [values.buffer] });
  assert.throws(preview, /no values/);
});

test('worker row streaming preserves every text dialect, base, row boundary and type', () => {
  const encoder = new TableEncoder();
  for (const size of [TEXT_PREVIEW_LIMIT - 1, TEXT_PREVIEW_LIMIT, TEXT_PREVIEW_LIMIT + 1, 65537]) {
    for (const elementType of ['int8', 'int32'] as const) {
      const values = Int32Array.from({ length: size }, (_, i) =>
        elementType === 'int8' ? (i % 256) - 128 : [-2147483648, 2147483647, -32768, -1, 0, 1][i % 6]!,
      );
      for (const { id: format } of exportFormats)
        for (const numberBase of ['decimal', 'hex'] as const) {
          if (format === 'turbo' && elementType === 'int32') continue;
          const options = { format, numberBase, elementType };
          const actual = encoder.encode(values, options).exported;
          const expected = exportData(values, options);
          assert.ok(Buffer.from(actual.bytes).equals(Buffer.from(expected.bytes)), format + '/' + numberBase);
          assert.equal(actual.bytes.buffer.byteLength, expected.bytes.byteLength);
          assert.ok(actual.text === expected.text);
        }
    }
  }
});

test('a materialized export retains only the matching preview, even across a format change', () => {
  const session = new EngineSession();
  const csv = { ...defaultExportSettings(), format: 'csv' as const };
  const preview = session.run(settings, csv, true).previewText;
  const js = session.run(settings, { ...csv, format: 'javascript' });
  assert.match(js.previewText, /const sineTable/);
  assert.equal(session.run(settings, csv).previewText, preview);
  const changed = session.run({ ...settings, minimum: 8, maximum: 8 }, csv);
  assert.equal(changed.previewText, '8,'.repeat(TEXT_PREVIEW_LIMIT - 1) + '8\n');
});
test('large on-demand exports validate the whole output and preview each format exactly', () => {
  const session = new EngineSession();
  for (const { id: format } of exportFormats) {
    const options = { ...defaultExportSettings(), format };
    const preview = session.run(settings, options, true);
    const complete = session.run(settings, options);
    assert.equal(preview.deferred, true);
    assert.equal(preview.previewText, complete.previewText);
    assert.equal(preview.exported.actualElementType, complete.exported.actualElementType);
    assert.equal(preview.min, complete.min);
    assert.equal(preview.max, complete.max);
    assert.equal(preview.generation, complete.generation);
    const prepared = prepareEngineResponse(1, preview);
    const { snapshot } = structuredClone(prepared.response, { transfer: prepared.transfer });
    assert.ok(snapshot.generation);
    const result = restoreEngineSnapshot(snapshot, snapshot.generation);
    assert.equal(result.exported.bytes.length, 0);
    assert.equal(result.exported.text, complete.previewText);
    assert.equal(result.fileBytes, format === 'binary' ? complete.exported.bytes.length : 0);
    assert.ok(complete.exported.bytes.length > 0);
  }
  const ramp = {
    ...settings,
    maximum: 8193,
    pattern1: { ...settings.pattern1, phases: 0, startPercent: 0, endPercent: 100 },
  };
  for (const format of ['csv', 'binary'] as const)
    assert.throws(
      () => session.run(ramp, { ...defaultExportSettings(), format, elementType: 'int8' }, true),
      /outside/,
    );
});

test('binary previews stop at 256 bytes and downloads preserve all three widths and delta samples', () => {
  const session = new EngineSession();
  for (const [elementType, width] of [
    ['int8', 1],
    ['int16', 2],
    ['int32', 4],
  ] as const) {
    const format = { ...defaultExportSettings(), format: 'binary' as const, elementType };
    for (const pointCount of [256 / width - 1, 256 / width, 256 / width + 1, 999999]) {
      const input = { ...settings, pointCount, minimum: -61, maximum: 60, delta: true };
      const preview = session.run(input, format, true);
      const deferred = pointCount * width > 256;
      assert.equal(preview.deferred, deferred);
      assert.equal(preview.fileBytes, pointCount * width);
      assert.equal(preview.exported.bytes.byteLength, deferred ? 0 : pointCount * width);
      assert.equal(preview.previewSampleCount, Math.min(pointCount, 256 / width));
      const full = session.run(input, format);
      assert.equal(preview.generation, full.generation);
      assert.equal(preview.previewText, full.previewText);
      assert.deepEqual(full.exported.bytes, exportData(full.generation.values, format).bytes);
      const packet = prepareEngineResponse(2, full, prepareEngineResponse(1, preview).state);
      assert.equal(packet.transfer.length, 1);
      assert.equal(packet.transfer[0]!.byteLength, pointCount * width);
    }
  }
});

test('export history keeps at most two complete formats of one output within four MiB', () => {
  const history = new ExportHistory();
  const session = new EngineSession();
  const options = defaultExportSettings();
  const csv = session.run(settings, { ...options, format: 'csv' });
  history.select('a', 'csv', csv.generation);
  history.remember('csv', csv);
  assert.equal(history.select('a', 'csv'), undefined, 'A cached file alone cannot supply the chart');
  const fresh = session.run({ ...settings, pattern2: { ...settings.pattern2, phaseShift: 45 } }, options, true);
  const restored = history.select('a', 'csv', fresh.generation)!;
  assert.equal(restored.generation, fresh.generation);
  assert.notDeepEqual(restored.generation.pattern2Values, csv.generation.pattern2Values);
  assert.deepEqual(restored.generation.values, csv.generation.values);
  assert.equal(restored.exported.bytes, csv.exported.bytes);
  restored.exported.text = 'discard';
  history.remember('kick', session.run(settings, options));
  assert.equal(history.select('a', 'csv', csv.generation)?.exported.text, csv.exported.text);
  history.remember('binary', session.run(settings, { ...options, format: 'binary' }));
  assert.equal(history.select('a', 'kick', csv.generation), undefined);
  assert.ok(history.select('a', 'csv', csv.generation));
  history.remember('partial', session.run(settings, options, true));
  assert.equal(history.select('a', 'partial', csv.generation), undefined);
  history.remember('oversize', { ...csv, exported: { ...csv.exported, bytes: new Uint8Array(4 * 1024 * 1024) } });
  assert.equal(history.select('a', 'oversize', csv.generation), undefined);
  assert.equal(history.select('b', 'csv', csv.generation), undefined);
  assert.equal(history.select('a', 'csv', csv.generation), undefined);
});

test('a type error in the hidden tail prevents a misleading small-integer preview', () => {
  const session = new EngineSession();
  const table = {
    ...settings,
    pointCount: 16384,
    maximum: 255,
    pattern1: { ...settings.pattern1, patternId: 'Square', invert: true },
  };
  const format = { ...defaultExportSettings(), format: 'csv' as const };
  const automatic = session.run(table, format, true);
  assert.equal(automatic.exported.actualElementType, 'uint8');
  assert.equal(
    automatic.generation.values.subarray(0, TEXT_PREVIEW_LIMIT).every(n => n === 0),
    true,
  );
  assert.throws(() => session.run(table, { ...format, elementType: 'int8' }, true), /index 8192/);
});
