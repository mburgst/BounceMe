import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultSettings, generate } from '../src/lib/core';
import { mixModes, type MixerSettings } from '../src/lib/core/mixer';
import { EngineSession } from '../src/lib/engine-task';
import { defaultExportSettings } from '../src/lib/export';

type Mode = MixerSettings['mixMode'];

for (const mixMode of ['minimum', 'maximum'] as const) {
  test(`${mixMode} rounds each scaled sine independently of the other phase`, () => {
    const sign = mixMode === 'minimum' ? -1 : 1;
    for (const swap of [false, true]) {
      const settings = { ...defaultSettings(), mix: true, mixMode, pointCount: 4, minimum: -100, maximum: 100 };
      const [winner, other] = swap
        ? ([settings.pattern2, settings.pattern1] as const)
        : ([settings.pattern1, settings.pattern2] as const);
      Object.assign(winner, { patternId: 'SinusComplete', phaseShift: 45, invert: sign < 0 });
      other.patternId = 'SinusComplete';
      const session = new EngineSession();
      for (const [amplitude, gain, rounded] of [
        [9, 50, 4],
        [15, 10, 2],
        [1.5, 100, 2],
        [9.1, 50, 5],
        [8.9, 50, 4],
      ] as const) {
        winner.startPercent = winner.endPercent = amplitude;
        settings.gainA = swap ? 90 : gain;
        settings.gainB = swap ? gain : 90;
        for (const offset of [0, 10, 5]) {
          other.phaseShift = (sign < 0 ? 45 : 135) - offset;
          for (const delta of [false, true]) {
            const input = { ...settings, delta };
            const result = session.run(input, defaultExportSettings());
            assert.equal(result.generation.values[0], sign * rounded);
            assert.deepEqual(result.generation, generate(input));
          }
        }
      }
    }
  });
}
// Integer reference for two square waves with a radius of 100 and nine samples.
// Envelope endpoints and levels arrive in tenths of a percent. Interpolation
// across eight steps gives both signed amplitudes a denominator of 80,000.
const denominator = 80000n;
function reference(mode: Mode, center: number, x: bigint, y: bigint, balance: bigint) {
  let n: bigint,
    d = denominator;
  switch (mode) {
    case 'average':
      n = x + y;
      d *= 2n;
      break;
    case 'crossfade':
      n = x * (1000n - balance) + y * balance;
      d *= 1000n;
      break;
    case 'multiply':
      n = x * y;
      d *= 100n * denominator;
      break;
    case 'add':
      n = x + y;
      break;
    case 'subtract':
      n = x - y;
      break;
    case 'minimum':
      n = x < y ? x : y;
      break;
    case 'maximum':
      n = x > y ? x : y;
      break;
  }
  if (n > 100n * d) n = 100n * d;
  if (n < -100n * d) n = -100n * d;
  n += BigInt(center) * d;
  // Divide magnitudes so that a negative remainder cannot reverse a tie.
  const absolute = n < 0n ? -n : n;
  const integer = absolute / d;
  const twice = 2n * (absolute % d);
  const rounded = twice > d || (twice === d && integer % 2n !== 0n) ? integer + 1n : integer;
  return Number(n < 0n ? -rounded : rounded);
}

for (const mode of Object.keys(mixModes) as Mode[]) {
  test(`${mode} agrees with integer arithmetic through fractional envelopes, offsets and delta`, () => {
    const session = new EngineSession();
    const format = { ...defaultExportSettings(), format: 'binary' as const, elementType: 'int32' as const };
    const settings = defaultSettings();
    const levels = [0, 1, 22, 52, 125, 205, 250, 375, 500, 555, 755, 875, 995, 999, 1000];
    const level = (i: number) => levels[i % levels.length]!;
    for (let k = 0; k < 64; k++) {
      const center = [-999899, -101, 0, 127, 999899][k % 5]!;
      const gainA = level(k),
        gainB = level(7 * k + 3),
        balance = level(11 * k + 2);
      const startA = k % 2 ? 1000 : level(k + 4),
        endA = k % 2 ? 1000 : level(k + 10);
      const startB = k % 3 ? 1000 : level(k + 3),
        endB = k % 3 ? 1000 : level(k + 7);
      Object.assign(settings, {
        pointCount: 9,
        minimum: center - 100,
        maximum: center + 100,
        mix: true,
        mixMode: mode,
        gainA: gainA / 10,
        gainB: gainB / 10,
        crossfade: balance / 10,
        delta: k % 2 === 0,
      });
      Object.assign(settings.pattern1, { patternId: 'Square', startPercent: startA / 10, endPercent: endA / 10 });
      Object.assign(settings.pattern2, {
        patternId: 'Square',
        startPercent: startB / 10,
        endPercent: endB / 10,
        phaseShift: 45,
      });
      const absolute = Array.from({ length: 9 }, (_, i) => {
        const x = BigInt(((8 - i) * startA + i * endA) * gainA * (i < 5 ? 1 : -1));
        const y = BigInt(((8 - i) * startB + i * endB) * gainB * (i < 3 || i >= 7 ? 1 : -1));
        return reference(mode, center, x, y, BigInt(balance));
      });
      const expected = absolute.map((v, i) => (settings.delta && i ? v - absolute[i - 1]! : v));
      const result = session.run(settings, format);
      assert.deepEqual([...result.generation.absoluteValues], absolute, 'absolute case ' + k);
      assert.deepEqual([...generate(settings).values], expected, 'fresh case ' + k);
      const file = new DataView(result.exported.bytes.buffer);
      assert.deepEqual(
        expected.map((_, i) => file.getInt32(i * 4, true)),
        expected,
        'file case ' + k,
      );
    }
  });
}
