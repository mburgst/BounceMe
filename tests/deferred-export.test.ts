import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultSettings } from '../src/lib/core';
import { defaultExportSettings, exportFormats, exportData, TableEncoder } from '../src/lib/export';
import { EngineSession, TEXT_PREVIEW_LIMIT } from '../src/lib/engine-task';
import { prepareEngineResponse, restoreEngineSnapshot } from '../src/lib/engine-transport';
import { ExportHistory } from '../src/components/export-history';

const settings = { ...defaultSettings(), pointCount: TEXT_PREVIEW_LIMIT + 1 };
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
test('worker row streaming preserves every text dialect, base, row boundary and type', () => {
  const encoder = new TableEncoder();
  for (const size of [8193, 65537]) {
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
    assert.equal(preview.deferred, format !== 'binary');
    assert.equal(preview.previewText, complete.previewText);
    assert.equal(preview.exported.actualElementType, complete.exported.actualElementType);
    assert.equal(preview.min, complete.min);
    assert.equal(preview.max, complete.max);
    assert.equal(preview.generation, complete.generation);
    const prepared = prepareEngineResponse(1, preview);
    const { snapshot } = structuredClone(prepared.response, { transfer: prepared.transfer });
    assert.ok(snapshot.generation);
    const result = restoreEngineSnapshot(snapshot, snapshot.generation);
    if (format === 'binary') assert.deepEqual(result.exported.bytes, complete.exported.bytes);
    else {
      assert.equal(result.exported.bytes.length, 0);
      assert.equal(result.exported.text, complete.previewText);
      assert.ok(complete.exported.bytes.length > 0);
    }
  }
  const ramp = {
    ...settings,
    maximum: 8193,
    pattern1: { ...settings.pattern1, phases: 0, startPercent: 0, endPercent: 100 },
  };
  assert.throws(() => session.run(ramp, { ...defaultExportSettings(), elementType: 'int8' }, true), /outside/);
});

test('export history keeps at most two complete formats of one generation within four MiB', () => {
  const history = new ExportHistory();
  const session = new EngineSession();
  const options = defaultExportSettings();
  const csv = session.run(settings, { ...options, format: 'csv' });
  history.select('a', 'csv');
  history.remember('csv', csv);
  history.remember('kick', session.run(settings, options));
  assert.equal(history.select('a', 'csv')?.exported.text, csv.exported.text);
  history.remember('binary', session.run(settings, { ...options, format: 'binary' }));
  assert.equal(history.select('a', 'kick'), undefined);
  assert.ok(history.select('a', 'csv'));
  history.remember('partial', session.run(settings, options, true));
  assert.equal(history.select('a', 'partial'), undefined);
  history.remember('oversize', { ...csv, exported: { ...csv.exported, bytes: new Uint8Array(4 * 1024 * 1024) } });
  assert.equal(history.select('a', 'oversize'), undefined);
  assert.equal(history.select('b', 'csv'), undefined);
  assert.equal(history.select('a', 'csv'), undefined);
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
