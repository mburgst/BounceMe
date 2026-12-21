import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultSettings, generate, patterns, type GeneratorSettings } from '../src/lib/core';
import { canonicalGenerationSettings, EngineSession, generationSettingsKey } from '../src/lib/engine-task';
import { prepareEngineResponse } from '../src/lib/engine-transport';
import { defaultExportSettings } from '../src/lib/export';
import { GenerationCache } from '../src/lib/generation-cache';

test('imported pattern field order never changes a cache key and invalid requests leave the last valid data intact', () => {
  const cache = new GenerationCache();
  const settings = noisySettings();
  const initial = cache.calculate(settings);
  const reversed = Object.fromEntries(Object.entries(settings.pattern1).reverse()) as typeof settings.pattern1;
  const reordered = { ...settings, pattern1: reversed };
  assert.equal(generationSettingsKey(settings), generationSettingsKey(reordered));
  assert.equal(cache.calculate(reordered), initial);
  assert.throws(() => cache.calculate({ ...settings, pointCount: 0 }), /pointCount/);
  assert.equal(cache.calculate(settings), initial);
  for (const delta of [false, true]) {
    const changed = { ...settings, delta };
    assert.deepEqual(cache.calculate(changed), generate(changed));
  }
});

function noisySettings(pointCount = 256): GeneratorSettings {
  const settings = defaultSettings();
  Object.assign(settings, { pointCount, minimum: -255, maximum: 255, mix: true, delta: true });
  Object.assign(settings.pattern1, {
    patternId: 'DenseFunction',
    phases: 1,
    phaseShift: -17.125,
    startPercent: 13,
    endPercent: 87,
    randomize: true,
    randomPercent: 37.5,
    seed: -42,
  });
  Object.assign(settings.pattern2, {
    patternId: 'MolarTooth',
    phases: 2,
    phaseShift: 45.125,
    startPercent: 83,
    endPercent: 11,
    randomize: true,
    randomPercent: 21,
    seed: 2147483647,
  });
  return settings;
}

const binary = { ...defaultExportSettings(), format: 'binary' as const };

test('whole-cycle aliases reuse noisy mixed envelope and delta arrays without changing caller settings', () => {
  const session = new EngineSession();
  const settings = noisySettings();
  const initial = session.run(settings, binary);
  let transferred = prepareEngineResponse(1, initial);
  for (const [first, second] of [
    [257, 514],
    [513, 770],
    [999937, 999938],
  ]) {
    settings.pattern1.phases = first!;
    settings.pattern2.phases = second!;
    const untouched = structuredClone(settings);
    const canonical = canonicalGenerationSettings(settings);
    assert.equal(canonical.pattern1.phases, 1);
    assert.equal(canonical.pattern2.phases, 2);
    assert.notEqual(canonical.pattern1, settings.pattern1);
    assert.notEqual(canonical.pattern2, settings.pattern2);

    const next = session.run(settings, binary);
    assert.equal(next.generation, initial.generation);
    assert.deepEqual(
      next.generation,
      generate(settings),
      'The original cycle counts independently generate the same complete result.',
    );
    assert.deepEqual(next.exported.bytes, initial.exported.bytes);
    assert.deepEqual(settings, untouched);
    transferred = prepareEngineResponse(transferred.response.id + 1, next, transferred.state);
    assert.equal(transferred.response.snapshot.generation, null);
    assert.equal(transferred.response.generationId, 1);
    assert.equal(
      transferred.transfer.length,
      1,
      'Only export bytes are transferred; the four waveform arrays are retained.',
    );
  }
});

test('one-sample and maximum-count cycle endpoints reuse their complete generation', () => {
  for (const pointCount of [1, 999999]) {
    const settings = noisySettings(pointCount);
    settings.pattern1.phases = settings.pattern2.phases = 0;
    const session = new EngineSession();
    const initial = session.run(settings, binary);
    const key = generationSettingsKey(settings);
    settings.pattern1.phases = settings.pattern2.phases = 999999;
    assert.equal(generationSettingsKey(settings), key);
    const next = session.run(settings, binary);
    assert.equal(next.generation, initial.generation);
    assert.deepEqual(next.generation, generate(settings));
    assert.deepEqual(next.exported.bytes, initial.exported.bytes);
    assert.equal(settings.pattern1.phases, 999999);
    assert.equal(settings.pattern2.phases, 999999);
    const bytes = [
      next.generation.values,
      next.generation.absoluteValues,
      next.generation.pattern1Values,
      next.generation.pattern2Values,
    ].reduce((total, values) => total + values.byteLength, 0);
    assert.equal(bytes, pointCount === 1 ? 16 : 15999984);
  }
});

test('sample-count and non-equivalent cycle changes still invalidate generation identity', () => {
  const settings = noisySettings();
  settings.pattern1.phases = 257;
  settings.pattern2.phases = 514;
  const session = new EngineSession();
  const initial = session.run(settings, binary);
  const key = generationSettingsKey(settings);
  settings.pointCount = 257;
  assert.notEqual(generationSettingsKey(settings), key);
  assert.equal(canonicalGenerationSettings(settings).pattern1.phases, 0);
  assert.equal(canonicalGenerationSettings(settings).pattern2.phases, 0);
  const resized = session.run(settings, binary);
  assert.notEqual(resized.generation, initial.generation);
  assert.equal(resized.generation.values.length, 257);
  settings.pattern1.phases++;
  const changed = session.run(settings, binary);
  assert.notEqual(changed.generation, resized.generation);
  assert.notDeepEqual(changed.generation.pattern1Values, resized.generation.pattern1Values);
  settings.pattern1.seed++;
  assert.notEqual(
    session.run(settings, binary).generation,
    changed.generation,
    'Active noise remains part of the identity.',
  );
});

test('invalid original cycles cannot reuse a matching remainder, including at equal output bounds', () => {
  for (const [minimum, maximum] of [
    [0, 255],
    [-12, -12],
  ]) {
    const settings = noisySettings();
    Object.assign(settings, { minimum, maximum });
    settings.pattern1.phases = settings.pattern2.phases = 64;
    const session = new EngineSession();
    const initial = session.run(settings, binary);
    for (const name of ['pattern1', 'pattern2'] as const) {
      for (const phases of [1000000, -1, 1.5, NaN, Infinity]) {
        const invalid = structuredClone(settings);
        invalid[name].phases = phases;
        if (phases === 1000000) {
          assert.equal(
            generationSettingsKey(invalid),
            generationSettingsKey(settings),
            'The invalid original value would otherwise share the cached residue 64.',
          );
        }
        assert.throws(() => session.run(invalid, binary), /phases/);
      }
    }
    for (const pointCount of [0, 1.5, 1000000]) {
      assert.throws(() => session.run({ ...settings, pointCount }, binary), /pointCount/);
    }
    settings.pattern1.phases = settings.pattern2.phases = 320;
    assert.equal(session.run(settings, binary).generation, initial.generation);
  }
});

test('whole phase periods reuse the same result for every waveform, preserving signed boundary neighbors', () => {
  for (const { id } of patterns) {
    const settings = noisySettings(513);
    settings.pattern1.patternId = id;
    settings.pattern1.phaseShift = 0;
    const session = new EngineSession();
    const first = session.run(settings, binary);
    for (const offset of [-360, 180, 360]) {
      settings.pattern1.phaseShift = offset;
      assert.equal(session.run(settings, binary).generation, first.generation);
      assert.deepEqual(generate(settings), first.generation);
    }
    settings.pattern1.phaseShift = -Number.MIN_VALUE;
    assert.notEqual(session.run(settings, binary).generation, first.generation);
  }
});

test('constant bounds, muted noise and single samples reuse only independent settings', () => {
  const session = new EngineSession();
  const settings = noisySettings();
  settings.minimum = settings.maximum = 21;
  const initial = session.run(settings, binary).generation;
  settings.pattern1.phases = 14;
  settings.pattern2.invert = true;
  settings.mix = false;
  settings.activePattern = 1;
  assert.equal(session.run(settings, binary).generation, initial);
  settings.pattern2.phases = -1;
  assert.throws(() => session.run(settings, binary), /phases/);
  settings.pattern2.phases = 0;
  settings.delta = false;
  assert.deepEqual(session.run(settings, binary).generation, generate(settings));
  settings.minimum = -200;
  settings.pattern1.startPercent = settings.pattern1.endPercent = 0;
  const muted = session.run(settings, binary);
  Object.assign(settings.pattern1, { phaseShift: 100, phases: 20, seed: 166 });
  assert.equal(session.run(settings, binary).generation, muted.generation);
  assert.deepEqual(muted.generation, generate(settings));
  settings.pattern1.randomPercent = 66;
  assert.notEqual(session.run(settings, binary).generation, muted.generation);
  assert.deepEqual(session.run(settings, binary).generation, generate(settings));
  settings.pointCount = 1;
  const one = session.run(settings, binary);
  settings.pattern2.endPercent = 96;
  assert.equal(session.run(settings, binary).generation, one.generation);
  assert.deepEqual(one.generation, generate(settings));
});
