import assert from 'node:assert/strict';
import test from 'node:test';
import { generate, patterns, type GeneratorSettings, type PatternSettings } from '../src/lib/core';
import { mixModes, type MixerSettings } from '../src/lib/core/mixer';
import { EngineSession } from '../src/lib/engine-task';
import { defaultExportSettings } from '../src/lib/export';
import samples from './reference/pattern-reference.json' with { type: 'json' };
import extrema from './reference/extrema-reference.json' with { type: 'json' };

const pointCount = 32;
const minimum = -743,
  maximum = 1267;
const gainA = 82.7,
  gainB = 96.3,
  crossfade = 37.1;
type Mode = MixerSettings['mixMode'];
const combine: Record<Mode, (a: number, b: number) => number> = {
  average: (a, b) => (a + b) / 2,
  crossfade: (a, b) => a + ((b - a) * crossfade) / 100,
  add: (a, b) => a + b,
  subtract: (a, b) => a - b,
  multiply: (a, b) => a * b,
  maximum: Math.max,
  minimum: Math.min,
};

// Use the archived SineToy samples and independently calculated extrema.
// The two phase sequences land on different subsets of the 128-point grid.
function reference(pattern: { id: string; rawValues: number[] }, channel: 'a' | 'b') {
  const first = channel === 'a';
  const input: PatternSettings = {
    patternId: pattern.id,
    phases: first ? 3 : 5,
    phaseShift: ((first ? 1 : 3) * 180) / 128,
    startPercent: first ? 84.9 : 62.7,
    endPercent: first ? 69.4 : 94.3,
    invert: !first,
    randomize: false,
    randomPercent: 0,
    seed: 1,
  };
  const bounds = extrema.patterns.find(record => record.id === pattern.id);
  assert.ok(bounds, pattern.id);
  const low = Number(bounds.outwardMinimum12Decimals),
    high = Number(bounds.outwardMaximum12Decimals);
  const sign = input.invert !== (pattern.id === 'IvoryTowerWithMoat') ? -1 : 1;
  const levels = Array.from({ length: pointCount }, (_, i) => {
    const phase = (input.phaseShift + (i * input.phases * 180) / pointCount) % 180;
    const raw = pattern.rawValues[samples.phases.indexOf(phase)];
    assert.ok(raw !== undefined && Number.isFinite(raw), pattern.id + ' at ' + phase);
    const t = i / (pointCount - 1);
    const amplitude = ((1 - t) * input.startPercent + t * input.endPercent) / 100;
    return (sign * (2 * raw * amplitude - low - high)) / (high - low);
  });
  return { input, levels };
}

function quantize(level: number) {
  const fraction = Math.min(1, Math.max(0, (level + 1) / 2));
  const value = minimum * (1 - fraction) + maximum * fraction;
  // Halfway cases have dedicated integer tests. Keep this floating reference
  // away from ambiguous boundaries on every platform, without skipping samples.
  if (Math.abs(value - Math.floor(value) - 0.5) < 1e-7) throw Error('Ambiguous reference sample ' + value);
  return Math.round(value) || 0;
}

test('all 14,175 ordered pattern and mixer combinations agree with the archived numerical reference', () => {
  const ids = samples.patterns.map(p => p.id);
  assert.equal(new Set(ids).size, 45);
  assert.deepEqual(ids.sort(), patterns.map(p => p.id).sort());
  assert.deepEqual(Object.keys(combine).sort(), Object.keys(mixModes).sort());
  const left = samples.patterns.map(p => reference(p, 'a'));
  const right = samples.patterns.map(p => reference(p, 'b'));
  const session = new EngineSession();
  const format = { ...defaultExportSettings(), format: 'binary' as const, elementType: 'int32' as const };
  let checked = 0;
  for (const a of left)
    for (const b of right) {
      for (const mixMode of Object.keys(combine) as Mode[]) {
        const label = `${a.input.patternId} / ${b.input.patternId} / ${mixMode}`;
        const settings: GeneratorSettings = {
          pointCount,
          minimum,
          maximum,
          pattern1: a.input,
          pattern2: b.input,
          activePattern: 0,
          mix: true,
          mixMode,
          gainA,
          gainB,
          crossfade,
          delta: true,
        };
        const absolute = a.levels.map((v, i) =>
          quantize(combine[mixMode]((v * gainA) / 100, (b.levels[i]! * gainB) / 100)),
        );
        const deltas = absolute.map((v, i) => v - (absolute[i - 1] ?? 0));
        const fresh = generate(settings);
        const { generation, exported } = session.run(settings, format);
        assert.equal(fresh.startValue, absolute[0], label + ' anchor');
        assert.deepEqual([...fresh.absoluteValues], absolute, label + ' fresh');
        assert.deepEqual([...fresh.values], deltas, label + ' delta');
        assert.deepEqual(generation, fresh, label + ' cached');
        const bytes = exported.bytes;
        assert.equal(bytes.byteLength, pointCount * 4, label);
        const file = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        assert.deepEqual(
          deltas.map((_, i) => file.getInt32(i * 4, true)),
          deltas,
          label + ' binary',
        );
        checked++;
      }
    }
  assert.equal(checked, 14175);
});
