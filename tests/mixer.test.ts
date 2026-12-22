import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultSettings, generate, limits, patterns, type GeneratorSettings } from '../src/lib/core';
import { mixModes, mixerSettings, type MixerSettings } from '../src/lib/core/mixer';
import { generateTable } from '../src/lib/core/generator';
import type { MixerInputs } from '../src/lib/core/mixer-sources';
import { EngineSession, generationSettingsKey } from '../src/lib/engine-task';
import { prepareEngineResponse } from '../src/lib/engine-transport';
import { readDelivery, type Delivery } from '../src/lib/engine-validation';
import { generationIdentity } from '../src/lib/generation-identity';
import { createForm, parseForm } from '../src/components/form-state';
import { calculationDelay, createRequest } from '../src/components/result-state';
import { defaultExportSettings, exportFormats, exportData } from '../src/lib/export';

function squarePair() {
  const input = { ...defaultSettings(), mix: true, pointCount: 4, minimum: -100, maximum: 100 };
  input.pattern1.patternId = 'Square';
  input.pattern2.patternId = 'Square';
  input.pattern2.phaseShift = 45;
  return input;
}

const expected: Record<MixerSettings['mixMode'], number[]> = {
  average: [60, 20, -60, -20],
  crossfade: [70, 50, -70, -50],
  add: [100, 40, -100, -40],
  subtract: [40, 100, -40, -100],
  multiply: [32, -32, 32, -32],
  minimum: [40, -40, -80, -80],
  maximum: [80, 80, -40, 40],
};

const modes = Object.keys(mixModes) as MixerSettings['mixMode'][];

test('zero-amplitude edits share one midpoint result without hiding changes to the previews', () => {
  const format = defaultExportSettings();
  for (const [minimum, maximum, midpoint] of [
    [-53, 44, -4],
    [10, 25, 18],
    [-18, 34, 8],
  ] as const) {
    for (const delta of [false, true]) {
      const session = new EngineSession();
      const base = {
        ...defaultSettings(),
        mix: true,
        minimum,
        maximum,
        pointCount: 127,
        delta,
        gainA: 0,
        gainB: 0,
      };
      Object.assign(base.pattern1, { patternId: 'BonusFxBluntedPeak', randomize: true, randomPercent: 35 });
      const start = session.run(base, format);
      const first = prepareEngineResponse(1, start);
      const expected = Array.from({ length: base.pointCount }, (_, i) => (delta && i > 0 ? 0 : midpoint));
      assert.deepEqual([...start.generation.values], expected);
      for (const change of [
        ...modes.map(mixMode => ({ mixMode, crossfade: 63.2 })),
        { mixMode: 'multiply', gainB: 99.1 },
        { mixMode: 'multiply', gainA: 46 },
        { mixMode: 'crossfade', gainA: 83, crossfade: 100 },
        { mixMode: 'crossfade', gainB: 22, crossfade: 0 },
      ] as const) {
        const input = { ...base, ...change };
        const request = createRequest(input, format);
        assert.equal(request.requestKey, createRequest(base, format).requestKey);
        const result = session.run(input, format);
        assert.equal(result.generation, start.generation);
        assert.deepEqual(generate(input), result.generation);
        assert.equal(prepareEngineResponse(2, result, first.state).transfer.length, 1);
      }
      const resumed = { ...base, mixMode: 'multiply' as const, gainA: 99.5, gainB: 72.4 };
      const warm = session.run(resumed, format);
      assert.notEqual(warm.generation, start.generation);
      assert.deepEqual(warm.generation, generate(resumed));
      const muted = { ...resumed, gainA: 0 };
      const changed = { ...muted, pattern2: { ...muted.pattern2, phaseShift: 45 } };
      for (const item of [
        muted,
        changed,
        { ...changed, gainA: 0.1 },
        { ...changed, mixMode: 'maximum' as const },
      ]) {
        assert.deepEqual(session.run(item, format).generation, generate(item));
      }
      assert.throws(() => session.run({ ...muted, gainB: 101 }, format), /percentage/);
    }
  }
});

test('returning from either crossfade stop transfers only the output and preserves exact samples', () => {
  const format = defaultExportSettings();
  for (const delta of [false, true]) {
    const session = new EngineSession();
    const source = { ...defaultSettings(), mix: true, mixMode: 'crossfade' as const, pointCount: 127, delta };
    Object.assign(source.pattern2, { randomize: true, randomPercent: 35, seed: 77 });
    let state: ReturnType<typeof prepareEngineResponse>['state'] | undefined;
    let id = 0;
    for (const crossfade of [0, 20, 100, 65.3, 0, 50, 100, 99.9]) {
      const input = { ...source, crossfade };
      const task = createRequest(input, format);
      assert.equal(task.settings.mix, true);
      const result = session.run(task.settings, format);
      const packet = prepareEngineResponse(++id, result, state);
      assert.deepEqual(result.generation, generate(input));
      if (state) {
        const stop = crossfade === 0 || crossfade === 100;
        assert.equal(result.generation.pattern1Values, state.generation.pattern1Values);
        assert.equal(result.generation.pattern2Values, state.generation.pattern2Values);
        assert.equal(packet.transfer.length - 1, Number(!stop) + Number(delta));
      }
      state = packet.state;
    }
  }
});

test('equivalent mixes reuse a million-value generation and transfer no waveform buffers', () => {
  const session = new EngineSession();
  const input = { ...squarePair(), pointCount: limits.maximumPointCount, gainA: 72.4, gainB: 55.5, crossfade: 50 };
  const format = defaultExportSettings();
  const first = session.run(input, format, true);
  const fade = { ...input, mixMode: 'crossfade' as const };
  assert.equal(session.run(fade, format, true).generation, first.generation);
  for (const [balance, unused] of [
    [0, 'gainB'],
    [100, 'gainA'],
  ] as const) {
    const active = { ...fade, crossfade: balance };
    const prev = session.run(active, format, true);
    const change = { ...active, [unused]: 30.4 };
    assert.equal(generationSettingsKey(active), generationSettingsKey(change));
    const next = session.run(change, format, true);
    const packet = prepareEngineResponse(2, next, prepareEngineResponse(1, prev).state);
    assert.equal(next.generation, prev.generation);
    assert.equal(packet.response.snapshot.generation, null);
    assert.equal(
      packet.transfer.reduce((total, x) => total + x.byteLength, 0),
      0,
    );
    const moved = { ...change, crossfade: 45 };
    const result = session.run(moved, format, true);
    assert.notEqual(result.generation, next.generation);
    assert.deepEqual(result.generation, generate(moved));
    assert.throws(() => session.run({ ...change, [unused]: 101 }, format, true), /percentage/);
    assert.equal(change[unused], 30.4);
  }
});

test('only the two raw mixer sources and their exact signs are retained alongside previews', () => {
  const inputs: MixerInputs = {};
  const settings = { ...squarePair(), pointCount: limits.maximumPointCount };
  const first = generateTable(settings, true, inputs);
  const a = inputs.pattern1!,
    b = inputs.pattern2!;
  assert.equal(first.pattern1Values, a.preview);
  assert.equal(first.pattern2Values, b.preview);
  assert.equal(
    a.raw.byteLength + b.raw.byteLength + a.signs!.byteLength + b.signs!.byteLength,
    16 * settings.pointCount + 2 * Math.ceil(settings.pointCount / 4),
  );
  const next = generateTable({ ...settings, mixMode: 'subtract', gainA: 2.2, gainB: 5.2 }, true, inputs);
  assert.equal(a, inputs.pattern1);
  assert.equal(b, inputs.pattern2);
  assert.notEqual(first.values, next.values);
  assert.deepEqual([...next.values.subarray(0, 3)], [-3, -3, -3]);
});

test('one cached source serves identical inputs through merges, splits and endpoint switches', () => {
  const format = defaultExportSettings();
  for (const noise of [false, true]) {
    const session = new EngineSession();
    const setup = { ...squarePair(), pointCount: 127, gainA: 72.4, gainB: 31.5 };
    const a = { ...setup.pattern1, randomize: noise, randomPercent: 32.7, seed: -18 };
    const b = { ...a, phaseShift: 45 };
    const same = { ...setup, pattern1: a, pattern2: { ...a, phases: 128 } };
    const cache: MixerInputs = { same: true };
    const direct = generateTable(same, true, cache);
    assert.equal(cache.pattern1, cache.pattern2);
    assert.deepEqual(direct, generate(same));
    let delivery: Delivery | undefined;
    let state: ReturnType<typeof prepareEngineResponse>['state'] | undefined;
    let id = 0;
    function send(settings: GeneratorSettings) {
      const result = session.run(settings, format);
      const next = prepareEngineResponse(++id, result, state);
      const received = readDelivery(
        next.response,
        { identity: generationIdentity(settings), settings, format, previewOnly: false },
        delivery,
      );
      state = next.state;
      delivery = received.delivery;
      assert.deepEqual(received.snapshot.generation, generate(settings));
      return { generation: result.generation, waveforms: next.transfer.length - 1 };
    }
    for (const key of ['pattern1', 'pattern2'] as const) {
      const split = send({ ...same, [key]: b });
      assert.notEqual(split.generation.pattern1Values, split.generation.pattern2Values);
      for (const mixMode of modes) {
        const { generation } = send({ ...same, mixMode, crossfade: 33.3 });
        assert.equal(generation.pattern1Values, generation.pattern2Values);
      }
      for (const crossfade of [100, 0, 100]) {
        const stop = { ...same, mixMode: 'crossfade' as const, gainA: 100, gainB: 100, crossfade };
        const { generation, waveforms } = send(stop);
        assert.equal(waveforms, 0);
        assert.equal(send({ ...stop, mix: false, activePattern: crossfade / 100 }).generation, generation);
        assert.equal(send({ ...stop, crossfade: 100 - crossfade }).waveforms, 0);
        assert.notEqual(send({ ...stop, gainA: 99, gainB: 99 }).generation, generation);
      }
    }
  }
});

test('cached remixes agree with fresh sampling for all patterns, including noise and gain ties', () => {
  const format = defaultExportSettings();
  for (const [i, pattern] of patterns.entries()) {
    const session = new EngineSession();
    const settings: GeneratorSettings = { ...squarePair(), pointCount: 84 };
    Object.assign(settings.pattern1, { patternId: pattern.id, phases: i + 1, startPercent: 70.5 });
    Object.assign(settings.pattern2, { randomize: i % 2 === 1, randomPercent: 35, seed: 8 });
    const initial = session.run(settings, format).generation;
    for (const [j, mixMode] of modes.entries()) {
      Object.assign(settings, { mixMode, gainA: 2.2, gainB: 5.2, crossfade: 37.5, delta: j % 2 === 1 });
      const next = session.run(settings, format).generation;
      assert.equal(next.pattern1Values, initial.pattern1Values);
      assert.equal(next.pattern2Values, initial.pattern2Values);
      assert.deepEqual(next, generate(settings), pattern.id + ' ' + mixMode);
    }
    settings.pattern2.phaseShift += 45;
    const edited = session.run(settings, format).generation;
    assert.equal(edited.pattern1Values, initial.pattern1Values);
    assert.notEqual(edited.pattern2Values, initial.pattern2Values);
    assert.deepEqual(edited, generate(settings));
    settings.pattern1.invert = true;
    const other = session.run(settings, format).generation;
    assert.equal(other.pattern2Values, edited.pattern2Values);
    assert.notEqual(other.pattern1Values, edited.pattern1Values);
    assert.deepEqual(other, generate(settings));
    for (const change of [
      { mix: false },
      { mix: true },
      { maximum: -100 },
      { maximum: 233 },
      { pointCount: 107 },
    ]) {
      Object.assign(settings, change);
      assert.deepEqual(session.run(settings, format).generation, generate(settings));
    }
  }
});

test('decimal gains round exact halves equally for Average and centered Crossfade', () => {
  const input = { ...squarePair(), gainA: 2.2, gainB: 5.2, crossfade: 50 };
  input.pattern2.phaseShift = 90;
  for (const mixMode of ['average', 'crossfade'] as const) {
    const settings = { ...input, mixMode };
    assert.deepEqual([...generate(settings).values], [-2, -2, 2, 2]);
    assert.deepEqual([...generate({ ...settings, delta: true }).values], [-2, 0, 4, 0]);
    assert.equal(generate({ ...settings, gainA: 2.200000000000001 }).values[0], -1);
    assert.equal(generate({ ...settings, gainA: 2.199999999999999 }).values[0], -2);
  }
});

test('all mixer modes match an independent integer reference for decimal levels and offset ranges', () => {
  // Gains and balance are expressed in thousandths. Both square waves have amplitude 100.
  for (const [a, b, t] of [
    [22, 52, 500],
    [125, 400, 300],
    [155, 755, 875],
    [995, 955, 250],
    [10, 500, 125],
    [999, 997, 97],
    [0, 555, 0],
    [205, 0, 1000],
  ] as const) {
    for (const center of [-101, 0, 127]) {
      for (const mixMode of modes) {
        const settings = {
          ...squarePair(),
          minimum: center - 100,
          maximum: center + 100,
          mixMode,
          gainA: a / 10,
          gainB: b / 10,
          crossfade: t / 10,
        };
        const expected = [1, 1, -1, -1].map((sign, i) => {
          const x = a * sign,
            y = b * (i === 0 || i === 3 ? 1 : -1);
          const numerator = {
            average: 500 * (x + y),
            crossfade: x * (1000 - t) + y * t,
            add: 1000 * (x + y),
            subtract: 1000 * (x - y),
            multiply: x * y,
            minimum: 1000 * Math.min(x, y),
            maximum: 1000 * Math.max(x, y),
          }[mixMode];
          const units = center * 10000 + Math.min(1000000, Math.max(-1000000, numerator));
          const floor = Math.floor(units / 10000);
          return units - floor * 10000 === 5000 ? floor + Math.abs(floor % 2) : Math.floor((units + 5000) / 10000);
        });
        assert.deepEqual([...generate(settings).values], expected, mixMode);
      }
    }
  }
});

test('centered crossfade and average stay identical for fractional levels on every pattern', () => {
  for (const pattern of patterns) {
    const settings = { ...squarePair(), pointCount: 127, gainA: 64.3, gainB: 77.7, crossfade: 50 };
    settings.pattern1.patternId = pattern.id;
    assert.deepEqual(generate({ ...settings, mixMode: 'crossfade' }), generate(settings));
  }
});
for (const mixMode of modes) {
  test(`Mixer ${mixMode} applies levels, clamps and respects the output midpoint before delta`, () => {
    const settings = { ...squarePair(), mixMode, crossfade: 25, gainA: 80, gainB: 40 };
    const result = generate(settings);
    assert.deepEqual([...result.pattern1Values], [100, 100, -100, -100]);
    assert.deepEqual([...result.pattern2Values], [100, -100, -100, 100]);
    assert.deepEqual([...result.values], expected[mixMode]);
    const shifted = generate({ ...settings, minimum: 10, maximum: 210, delta: true });
    const absolute = expected[mixMode].map(n => n + 110);
    assert.deepEqual([...shifted.absoluteValues], absolute);
    assert.deepEqual(
      [...shifted.values],
      absolute.map((n, i) => n - (absolute[i - 1] ?? 0)),
    );
    assert.deepEqual([...generate({ ...settings, minimum: 5, maximum: 5, delta: true }).values], [5, 0, 0, 0]);
    assert.deepEqual([...generate({ ...settings, gainA: 0, gainB: 0 }).values], [0, 0, 0, 0]);
  });
}

test('Crossfade stops and midpoint reproduce both inputs and legacy Average across the pattern catalog', () => {
  const input = { ...squarePair(), pointCount: 127, maximum: 255, minimum: 0 };
  for (const [i, pattern] of patterns.entries()) {
    Object.assign(input.pattern1, {
      patternId: pattern.id,
      phases: i + 1,
      startPercent: 20.5,
      randomize: i % 2 === 0,
      randomPercent: 15,
    });
    const average = generate(input);
    for (const [crossfade, reference] of [
      [0, average.pattern1Values],
      [50, average.values],
      [100, average.pattern2Values],
    ] as const) {
      assert.deepEqual(generate({ ...input, mixMode: 'crossfade', crossfade }).values, reference);
    }
    const legacy: GeneratorSettings = { ...input };
    delete legacy.mixMode;
    delete legacy.gainA;
    delete legacy.gainB;
    delete legacy.crossfade;
    assert.deepEqual(generate(legacy), average);
    assert.equal(generationSettingsKey(legacy), generationSettingsKey(input));
  }
});

test('Mixer settings persist through form changes, but inactive controls do not invalidate output', () => {
  const settings = { ...squarePair(), mixMode: 'crossfade' as const, crossfade: 33.3, gainA: 30.2, gainB: 50.1 };
  assert.deepEqual(parseForm(createForm(settings)).settings, settings);
  const inactive = { ...settings, mix: false };
  assert.equal(generationSettingsKey(inactive), generationSettingsKey({ ...inactive, ...mixerSettings() }));
  assert.deepEqual(generate(inactive), generate({ ...inactive, ...mixerSettings() }));
  assert.equal(
    generationSettingsKey({ ...settings, mixMode: 'add' }),
    generationSettingsKey({ ...settings, mixMode: 'add', crossfade: 80 }),
  );
  assert.equal(generationSettingsKey(settings), generationSettingsKey({ ...settings, activePattern: 1 }));
  for (const key of ['gainA', 'gainB', 'crossfade'] as const) {
    const changed = { ...settings, [key]: 45 };
    assert.notEqual(generationSettingsKey(settings), generationSettingsKey(changed));
    assert.equal(calculationDelay(settings, changed, false), 120);
    for (const value of [-1, 101, NaN, Infinity])
      assert.throws(() => generate({ ...inactive, [key]: value }), /percentage/);
  }
  assert.throws(() => generate({ ...settings, mixMode: 'toString' as MixerSettings['mixMode'] }), /mixer mode/);
});

test('Only the output arrays change during mixer edits. Every export follows the new mix', () => {
  const session = new EngineSession();
  const settings = { ...squarePair(), gainA: 80, gainB: 40, crossfade: 25 };
  const first = session.run(settings, defaultExportSettings());
  let state = prepareEngineResponse(1, first).state;
  for (const [i, mixMode] of modes.entries()) {
    const current = { ...settings, mixMode };
    const actual = session.run(current, defaultExportSettings());
    assert.deepEqual([...actual.generation.values], expected[mixMode]);
    const next = prepareEngineResponse(i + 2, actual, state);
    if (i > 0) {
      assert.deepEqual(Object.keys(next.response.patch!.changes).sort(), ['absoluteValues', 'startValue']);
      assert.equal(next.response.patch?.valuesFromAbsolute, true);
      assert.equal(next.transfer.length, 2);
    }
    state = next.state;
    for (const { id: format } of exportFormats) {
      const options = { ...defaultExportSettings(), format };
      const snapshot = session.run(current, options);
      assert.equal(snapshot.generation, actual.generation);
      assert.deepEqual(snapshot.exported.bytes, exportData(expected[mixMode], options).bytes);
    }
  }
  const fade = { ...settings, mixMode: 'crossfade' as const };
  for (const change of [{ gainA: 0 }, { gainB: 0 }, { crossfade: 90 }, { delta: true }, { mix: false }]) {
    const value = { ...fade, ...change };
    assert.deepEqual(session.run(value, defaultExportSettings()).generation, generate(value));
  }
});

test('Subtraction uses unrounded samples and fractional crossfade positions', () => {
  const input = { ...squarePair(), minimum: 0, maximum: 1, mixMode: 'subtract' as const };
  input.pattern1.startPercent = input.pattern1.endPercent = 10;
  input.pattern2.startPercent = input.pattern2.endPercent = 20;
  const result = generate(input);
  assert.equal(result.pattern1Values[0], result.pattern2Values[0]);
  assert.equal(result.values[0], 0);
  assert.equal(result.values[2], 1);
  assert.equal(
    generate({ ...squarePair(), minimum: -1000, maximum: 1000, mixMode: 'crossfade', crossfade: 12.5 }).values[1],
    750,
  );
});
