import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultSettings, generate, patterns, type GeneratorSettings } from '../src/lib/core';

function muted(patternId = 'SinusComplete', pointCount = 1): GeneratorSettings {
  const settings = defaultSettings();
  Object.assign(settings, { pointCount, minimum: -100, maximum: 100, mix: true });
  Object.assign(settings.pattern1, { patternId, phases: 0, phaseShift: 17, startPercent: 0, endPercent: 0 });
  Object.assign(settings.pattern2, { patternId: 'Square', phases: 0, startPercent: 9, endPercent: 9 });
  return settings;
}

function exactRound(numerator: bigint, denominator: bigint): number {
  const negative = numerator < 0n;
  const magnitude = negative ? -numerator : numerator;
  let whole = magnitude / denominator;
  const remainder = magnitude % denominator;
  if (2n * remainder > denominator || (2n * remainder === denominator && whole % 2n !== 0n)) whole++;
  return Number(negative ? -whole : whole);
}

test('a proven muted midpoint participates in exact mixing without rounding the midpoint first', () => {
  for (const patternId of ['SinusComplete', 'DenseFunction']) {
    const settings = muted(patternId);
    const result = generate(settings);
    assert.deepEqual([...result.pattern1Values], [0]);
    assert.deepEqual([...result.pattern2Values], [9]);
    assert.deepEqual([...result.values], [4], 'The exact mixed value is 4.5.');
  }
  const unsigned = muted();
  Object.assign(unsigned, { minimum: 0, maximum: 255 });
  Object.assign(unsigned.pattern2, { startPercent: 80, endPercent: 80 });
  const result = generate(unsigned);
  assert.deepEqual([...result.pattern1Values], [128]);
  assert.deepEqual([...result.values], [178], 'Mixing uses midpoint 127.5, not its rounded preview 128.');
});

test('zero endpoints and a single sample qualify without freezing the other envelope samples', () => {
  const one = muted();
  Object.assign(one.pattern1, { endPercent: 61, randomize: true, randomPercent: 100, seed: 2 });
  assert.deepEqual([...generate(one).values], [4], 'A single sample uses only the zero start amplitude.');

  const settings = muted('DenseFunction', 3);
  Object.assign(settings.pattern1, { endPercent: 100, randomize: true, randomPercent: 100 });
  const start = generate(settings);
  assert.deepEqual([...start.pattern1Values], [0, -42, -33]);
  assert.deepEqual([...start.values], [4, -17, -12]);
  Object.assign(settings.pattern1, { startPercent: 100, endPercent: 0 });
  const end = generate(settings);
  assert.deepEqual([...end.pattern1Values], [-33, -42, 0]);
  assert.deepEqual([...end.values], [-12, -17, 4]);

  const varyingMix = muted('DenseFunction', 5);
  varyingMix.pattern2.endPercent = 17;
  assert.deepEqual(
    [...generate(varyingMix).values],
    [4, 6, 6, 8, 8],
    'The muted first sampler still advances the shared exact-mixing index.',
  );
});

test('positive subnormal amplitudes and nonzero noisy samples retain their existing precision scope', () => {
  const settings = muted('SinusComplete', 4);
  settings.pattern1.startPercent = Number.MIN_VALUE;
  assert.deepEqual([...generate(settings).values], [5, 5, 5, 4]);
  Object.assign(settings.pattern1, { startPercent: 0, endPercent: Number.MIN_VALUE });
  assert.deepEqual([...generate(settings).values], [4, 5, 5, 5]);
  settings.pointCount = 1;
  Object.assign(settings.pattern1, { startPercent: Number.MIN_VALUE, endPercent: 0 });
  assert.deepEqual(
    [...generate(settings).values],
    [5],
    'An unused zero end amplitude cannot mute a nonzero single sample.',
  );

  const noisy = muted('Square', 3);
  Object.assign(noisy.pattern1, {
    phaseShift: 0,
    endPercent: 100,
    randomize: true,
    randomPercent: 100,
    seed: -1013904242,
  });
  // The second PRNG state is exactly zero. At positive amplitude, its noisy
  // raw cancellation must not be mistaken for a pre-noise exact unit sample.
  const result = generate(noisy);
  assert.deepEqual([...result.pattern1Values], [0, 0, 57]);
  assert.deepEqual([...result.values], [4, 5, 33]);
});

test('all symmetric catalog bounds preserve exact muted mixing with noise, inversion and deltas', () => {
  const symmetric = patterns.filter(pattern => pattern.rawMinimum === -pattern.rawMaximum);
  assert.equal(symmetric.length, 37);
  const ranges = [
    [-100, 100],
    [0, 200],
    [-200, 0],
  ];
  let cases = 0;
  for (let patternIndex = 0; patternIndex < symmetric.length; patternIndex++) {
    for (const randomPercent of [0, 37.5, 100])
      for (const invert of [false, true])
        for (const swap of [false, true]) {
          const settings = muted(symmetric[patternIndex]!.id, 5);
          [settings.minimum, settings.maximum] = ranges[patternIndex % ranges.length]! as [number, number];
          settings.delta = randomPercent === 37.5;
          Object.assign(settings.pattern1, {
            phases: 3,
            invert,
            randomize: true,
            randomPercent,
            seed: -2147483648,
          });
          settings.pattern2.endPercent = 17;
          if (swap) [settings.pattern1, settings.pattern2] = [settings.pattern2, settings.pattern1];
          const distance = BigInt(settings.pointCount - 1);
          const span = BigInt(settings.maximum - settings.minimum);
          const expected: number[] = [];
          const other: number[] = [];
          for (let index = 0; index < settings.pointCount; index++) {
            const amplitude = 9n * (distance - BigInt(index)) + 17n * BigInt(index);
            expected.push(
              exactRound(
                BigInt(settings.minimum) * 400n * distance + span * (200n * distance + amplitude),
                400n * distance,
              ),
            );
            other.push(
              exactRound(
                BigInt(settings.minimum) * 200n * distance + span * (100n * distance + amplitude),
                200n * distance,
              ),
            );
          }
          const result = generate(settings);
          const midpoint = exactRound(BigInt(settings.minimum + settings.maximum), 2n);
          assert.deepEqual([...result.pattern1Values], swap ? other : Array(5).fill(midpoint));
          assert.deepEqual([...result.pattern2Values], swap ? Array(5).fill(midpoint) : other);
          assert.deepEqual([...result.absoluteValues], expected);
          assert.deepEqual(
            [...result.values],
            settings.delta ? expected.map((value, i) => (i ? value - expected[i - 1]! : value)) : expected,
          );
          cases++;
        }
  }
  assert.equal(cases, 444);
});

test('muting asymmetric bounds preserves their natural-zero level and noise-expanded bounds', () => {
  const settings = muted('MolarTooth');
  let result = generate(settings);
  assert.deepEqual([...result.pattern1Values], [-78]);
  assert.deepEqual([...result.values], [-34]);
  Object.assign(settings.pattern1, { randomize: true, randomPercent: 100 });
  result = generate(settings);
  assert.deepEqual([...result.pattern1Values], [-39]);
  assert.deepEqual([...result.values], [-15]);
});

test('fully muted shortcuts preserve validation and independent result arrays', () => {
  for (const changes of [
    { phaseShift: Infinity },
    { seed: 2147483648 },
    { randomPercent: NaN },
    { patternId: 'unknown' },
    { endPercent: 101 },
  ]) {
    const settings = muted();
    Object.assign(settings.pattern1, changes);
    assert.throws(() => generate(settings));
  }
  const result = generate(muted('DenseFunction', 5));
  const arrays = [result.values, result.absoluteValues, result.pattern1Values, result.pattern2Values];
  assert.equal(new Set(arrays.map(values => values.buffer)).size, 4);
});
