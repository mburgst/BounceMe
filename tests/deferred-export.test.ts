import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultSettings } from '../src/lib/core';
import { defaultExportSettings, exportFormats } from '../src/lib/export';
import { EngineSession, TEXT_PREVIEW_LIMIT } from '../src/lib/engine-task';
import { prepareEngineResponse, restoreEngineSnapshot } from '../src/lib/engine-transport';
import { ExportHistory } from '../src/components/export-history';

const settings = { ...defaultSettings(), pointCount: TEXT_PREVIEW_LIMIT + 1 };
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
