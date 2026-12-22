import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultSettings, type GeneratorSettings } from '../src/lib/core';
import { defaultExportSettings, type ExportSettings } from '../src/lib/export';
import { EngineSession, generationSettingsKey } from '../src/lib/engine-task';
import { createRequest, selectCurrentResults, type CompletedCalculation } from '../src/components/result-state';

function request(settings: GeneratorSettings, options: ExportSettings, pending = false, failed = false) {
  const generationKey = generationSettingsKey(settings);
  return {
    generationKey,
    requestKey: JSON.stringify({ generationKey, options }),
    pending,
    failed,
  };
}

function completed(
  session: EngineSession,
  settings: GeneratorSettings,
  options: ExportSettings,
): CompletedCalculation {
  const keys = request(settings, options);
  return {
    generationKey: keys.generationKey,
    requestKey: keys.requestKey,
    snapshot: session.run(settings, options),
  };
}

test('matching results retain array identity and canonical mixed-tab selections', () => {
  const session = new EngineSession();
  const settings = { ...defaultSettings(), pointCount: 4, mix: true };
  const options = defaultExportSettings();
  const ready = completed(session, settings, options);
  const initial = selectCurrentResults(null, request(settings, options, true));
  assert.deepEqual(initial, { waveform: null, exported: null });

  for (const activePattern of [0, 1]) {
    const selected = selectCurrentResults(ready, request({ ...settings, activePattern }, options));
    assert.equal(selected.waveform, ready.snapshot);
    assert.equal(selected.exported, ready.snapshot);
    assert.equal(selected.waveform!.generation.values, ready.snapshot.generation.values);
  }
});

test('an export change hides old source and metadata immediately while reusing the waveform', () => {
  const session = new EngineSession();
  const settings = { ...defaultSettings(), pointCount: 4 };
  const csv: ExportSettings = { ...defaultExportSettings(), format: 'csv' };
  const binary: ExportSettings = { ...csv, format: 'binary' };
  const ready = completed(session, settings, csv);
  assert.equal(ready.snapshot.exported.fileExtension, '.csv');

  // The full request mismatch protects the first render before pending is set.
  for (const pending of [false, true]) {
    const selected = selectCurrentResults(ready, request(settings, binary, pending));
    assert.equal(selected.waveform, ready.snapshot);
    assert.equal(selected.exported, null, 'old CSV cannot appear beneath a binary heading');
  }

  const next = completed(session, settings, binary);
  const selected = selectCurrentResults(next, request(settings, binary));
  assert.equal(selected.waveform!.generation.values, ready.snapshot.generation.values);
  assert.equal(selected.exported!.exported.fileExtension, '.bin');
  assert.equal(selected.exported!.exported.isBinary, true);
});

test('numerical edits hide earlier plots and statistics, including during rapid changes and reversion', () => {
  const session = new EngineSession();
  const settings = { ...defaultSettings(), pointCount: 4 };
  const options = defaultExportSettings();
  const ready = completed(session, settings, options);
  const changed = { ...settings, delta: true };

  for (const pending of [false, true]) {
    assert.deepEqual(
      selectCurrentResults(ready, request(changed, options, pending)),
      { waveform: null, exported: null },
      'absolute samples must not be labelled as deltas',
    );
  }
  const reverted = selectCurrentResults(ready, request(settings, options, true));
  assert.equal(reverted.waveform, ready.snapshot, 'matching plots can reappear without new array copies');
  assert.equal(reverted.exported, null, 'an unfinished request does not enable export');

  const next = completed(session, changed, options);
  const selected = selectCurrentResults(next, request(changed, options));
  assert.equal(selected.waveform, next.snapshot);
  assert.notDeepEqual(selected.waveform!.generation.values, ready.snapshot.generation.values);
  assert.equal(selected.exported, next.snapshot);
  assert.deepEqual(
    selectCurrentResults(next, request(settings, options)),
    { waveform: null, exported: null },
    'a later result cannot be reused under different settings',
  );
});

test('failed exports can retain only a matching graph while invalid inputs expose no completed data', () => {
  const session = new EngineSession();
  const settings = { ...defaultSettings(), pointCount: 4, minimum: -100, maximum: 100 };
  const options = defaultExportSettings();
  const ready = completed(session, settings, options);
  const tooSmall: ExportSettings = { ...options, elementType: 'uint8' };
  assert.throws(() => session.run(settings, tooSmall), /UInt8/);
  const failed = selectCurrentResults(ready, request(settings, tooSmall, false, true));
  assert.equal(failed.waveform, ready.snapshot);
  assert.equal(failed.exported, null);
  assert.equal(
    selectCurrentResults(ready, request(settings, options, false, true)).exported,
    null,
    'even a matching old export stays blocked after a failure',
  );
  assert.deepEqual(selectCurrentResults(ready, request({ ...settings, pointCount: 5 }, tooSmall, false, true)), {
    waveform: null,
    exported: null,
  });
  assert.deepEqual(
    selectCurrentResults(ready, { generationKey: '', requestKey: '', pending: false, failed: true }),
    { waveform: null, exported: null },
  );
  assert.deepEqual(
    selectCurrentResults(null, request(settings, options)),
    { waveform: null, exported: null },
    'clearing the completed record leaves no earlier data to expose',
  );

  const repaired = completed(session, settings, options);
  const recovered = selectCurrentResults(repaired, request(settings, options));
  assert.equal(recovered.waveform!.generation, ready.snapshot.generation);
  assert.equal(recovered.exported, repaired.snapshot);
});

test('file identity follows output and encoding independently from the two preview channels', () => {
  const options = defaultExportSettings();
  const input = { ...defaultSettings(), mix: true, gainB: 0 };
  const initial = createRequest(input, options);
  input.pattern2.phaseShift = 17;
  const changed = createRequest(input, options);
  assert.notEqual(changed.requestKey, initial.requestKey);
  assert.equal(changed.outputKey, initial.outputKey);
  for (const edit of [
    { gainB: 1 },
    { delta: true },
    { maximum: 300 },
    { pointCount: 513 },
    { pattern1: { ...input.pattern1, phases: 3 } },
  ]) {
    assert.notEqual(createRequest({ ...input, ...edit }, options).outputKey, initial.outputKey);
  }
  const channel = createRequest({ ...input, mix: false }, options);
  assert.equal(
    createRequest({ ...input, mixMode: 'crossfade', crossfade: 0 }, options).outputKey,
    channel.outputKey,
  );
  assert.notEqual(createRequest(input, { ...options, numberBase: 'hex' }).fileKey, initial.fileKey);
  assert.notEqual(createRequest(input, { ...options, elementType: 'int32' }).fileKey, initial.fileKey);
});

test('a queued request owns its immutable settings and matches canonical equivalents', () => {
  const input = defaultSettings();
  const options = defaultExportSettings();
  const request = createRequest(input, options);
  input.pattern1.phaseShift = 180;
  assert.equal(createRequest(input, options).requestKey, request.requestKey);
  input.pattern1.phaseShift = 17;
  options.format = 'binary';
  assert.equal(request.settings.pattern1.phaseShift, 0);
  assert.equal(request.format.format, 'kick');
  assert.equal(request.generationKey, generationSettingsKey(defaultSettings()));
  for (const item of [
    request,
    request.settings,
    request.settings.pattern1,
    request.settings.pattern2,
    request.format,
  ])
    assert.ok(Object.isFrozen(item));
});
