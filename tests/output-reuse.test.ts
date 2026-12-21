import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultSettings, generate, patterns } from '../src/lib/core';
import { EngineSession } from '../src/lib/engine-task';
import { prepareEngineResponse } from '../src/lib/engine-transport';
import { BINARY_PREVIEW_BYTES, exportData, exportText } from '../src/lib/export';

const binary = { format: 'binary', elementType: 'auto', numberBase: 'decimal' } as const;

test('only distinct engine buffers cross the worker boundary at the maximum count', () => {
  const session = new EngineSession();
  for (const [mix, delta, constant, count] of [
    [false, false, false, 2],
    [false, true, false, 3],
    [true, false, false, 3],
    [true, true, false, 4],
    [true, false, true, 1],
    [true, true, true, 2],
  ] as const) {
    const settings = { ...defaultSettings(), pointCount: 999999, mix, delta, maximum: constant ? 0 : 255 };
    const snapshot = session.run(settings, binary);
    const { response, transfer } = prepareEngineResponse(1, snapshot);
    assert.equal(transfer.length, count + 1);
    assert.equal(new Set(transfer).size, count + 1);
    const delivery = structuredClone(response, { transfer }).snapshot.generation!;
    assert.equal(
      new Set([delivery.values, delivery.absoluteValues, delivery.pattern1Values, delivery.pattern2Values]).size,
      count,
    );
    assert.deepEqual(delivery, snapshot.generation);
    assert.notEqual(delivery.values.buffer, snapshot.generation.values.buffer);
    assert.equal(snapshot.generation.values.byteLength, 3999996);
  }
});

test('delta, tab and mix transitions agree with fresh calculations and preserve previous results', () => {
  for (const pointCount of [1, 257, 8193]) {
    const session = new EngineSession();
    const settings = { ...defaultSettings(), pointCount, minimum: -999999, maximum: 999999 };
    Object.assign(settings.pattern1, { phases: 17, randomize: true, randomPercent: 37, seed: -42 });
    Object.assign(settings.pattern2, { phases: 3, patternId: 'Square', endPercent: 0 });
    let previous = session.run(settings, binary);
    let transfer = prepareEngineResponse(1, previous);
    for (const [mix, activePattern, delta] of [
      [false, 0, true],
      [false, 1, true],
      [false, 0, false],
      [true, 0, false],
      [true, 1, true],
      [true, 1, false],
      [false, 1, false],
      [false, 0, true],
    ] as const) {
      const original = structuredClone(previous.generation);
      const enteringMix = mix && !settings.mix;
      Object.assign(settings, { mix, activePattern, delta });
      const next = session.run(settings, binary);
      const expected = generate(settings);
      assert.deepEqual(next.generation, expected);
      assert.deepEqual(next.exported, exportData(expected.values, binary));
      assert.equal(next.min, Math.min(...expected.values));
      assert.equal(next.max, Math.max(...expected.values));
      assert.deepEqual(previous.generation, original);
      assert.notEqual(previous.generation.values, next.generation.values);
      for (const key of ['pattern1Values', 'pattern2Values'] as const) {
        assert.equal(previous.generation[key] === next.generation[key], !enteringMix);
      }
      const id = transfer.response.id + 1;
      transfer = prepareEngineResponse(id, next, transfer.state);
      const response = structuredClone(transfer.response, { transfer: transfer.transfer });
      assert.equal(response.generationId, id);
      const restored = response.patch ? { ...original, ...response.patch.changes } : response.snapshot.generation;
      if (response.patch?.absoluteFrom) restored!.absoluteValues = restored![response.patch.absoluteFrom];
      if (response.patch?.valuesFromAbsolute) restored!.values = restored!.absoluteValues;
      assert.deepEqual(restored, expected);
      previous = next;
    }
  }
});

test('routing changes validate both patterns and recover from an incompatible delta export', () => {
  const session = new EngineSession();
  const settings = defaultSettings();
  settings.pattern1.patternId = 'Square';
  const first = session.run(settings, binary);
  settings.delta = true;
  settings.pattern2.seed = NaN;
  assert.throws(() => session.run(settings, binary), /seed/);
  settings.pattern2.seed = 1;
  assert.throws(() => session.run(settings, { ...binary, elementType: 'uint8' }), /index 128/);
  const corrected = session.run(settings, binary);
  assert.equal(corrected.generation.absoluteValues, first.generation.absoluteValues);
  assert.deepEqual(corrected.generation, generate(settings));
  assert.equal(corrected.min, -255);
  assert.equal(corrected.max, 255);
  assert.equal(corrected.exported.actualElementType, 'int16');
});

test('binary preview encodes only the displayed prefix and validates the entire input', () => {
  for (const last of [255, -128, 65535, -32768, 2147483647]) {
    const values = new Int32Array(513).fill(1);
    values[512] = last;
    const complete = exportData(values, binary);
    const width = complete.bytes.length / values.length;
    let reads = 0;
    const tracked = new Proxy(Array.from(values), {
      get(target, key, receiver) {
        if (typeof key === 'string' && /^\d+$/.test(key)) reads++;
        return Reflect.get(target, key, receiver);
      },
    });
    assert.equal(exportText(tracked, binary), complete.text);
    assert.equal(reads, values.length + BINARY_PREVIEW_BYTES / width);
  }
  const invalid = new Float64Array(513);
  invalid[512] = 0.25;
  assert.throws(() => exportText(invalid, binary), /index 512/);
  assert.throws(
    () => exportText(new Int32Array(513).fill(256, 512), { ...binary, elementType: 'uint8' }),
    /index 512/,
  );
});

test('unmixed edits preserve the other sampler across the whole catalog', () => {
  const settings = { ...defaultSettings(), pointCount: 257, minimum: -523, maximum: 1101 };
  const session = new EngineSession();
  let before = session.run(settings, binary).generation;
  for (const [i, pattern] of patterns.entries()) {
    const active = i % 2 === 0;
    const edited = active ? settings.pattern1 : settings.pattern2;
    Object.assign(edited, {
      patternId: pattern.id,
      phases: i,
      startPercent: i,
      endPercent: 100 - i,
      invert: i % 3 === 0,
      randomize: i % 4 < 2,
      randomPercent: 15,
      seed: i - 25,
    });
    const next = session.run(settings, binary).generation;
    assert.deepEqual(next, generate(settings), pattern.id);
    assert.equal(next.pattern1Values === before.pattern1Values, !active);
    assert.equal(next.pattern2Values === before.pattern2Values, active);
    assert.equal(next.values === before.values, !active);
    before = next;
  }
  for (const change of [
    { mix: true },
    { pattern2: { ...settings.pattern2, phaseShift: 17 } },
    { minimum: 1101 },
    { mix: false, delta: true },
    { pattern1: { ...settings.pattern1, phases: 0 } },
    { pointCount: 1 },
  ]) {
    Object.assign(settings, change);
    assert.deepEqual(session.run(settings, binary).generation, generate(settings));
  }
});

test('native decimal joins agree with generic formatting at row and encoding boundaries', () => {
  for (const length of [1, 15, 16, 17, 4095, 4096, 4097, 8193, 32769]) {
    const values = Int32Array.from({ length }, (_, i) => [-2147483648, 0, 2147483647, -42, 7][i % 5]!);
    for (const format of ['kick', 'csv'] as const) {
      const options = { ...binary, format };
      const expected = exportData([...values], options);
      const actual = exportData(values, options);
      assert.deepEqual(actual.bytes, expected.bytes);
      assert.equal(actual.text, expected.text);
    }
  }
});
