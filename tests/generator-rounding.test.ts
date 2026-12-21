import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultSettings, generate, type GeneratorSettings, type PatternSettings } from '../src/lib/core';

function square(minimum = 0, maximum = 100, pointCount = 1): GeneratorSettings {
  const settings = defaultSettings();
  Object.assign(settings, { minimum, maximum, pointCount });
  settings.pattern1.patternId = settings.pattern2.patternId = 'Square';
  return settings;
}

function adjacentPositive(value: number, direction: -1 | 1): number {
  const data = new DataView(new ArrayBuffer(8));
  data.setFloat64(0, value);
  data.setBigUint64(0, data.getBigUint64(0) + BigInt(direction));
  return data.getFloat64(0);
}

/** Independent rational rounding: divide magnitudes, then restore the sign. */
function rationalRound(numerator: bigint, denominator: bigint): number {
  const negative = numerator < 0n;
  const magnitude = negative ? -numerator : numerator;
  let quotient = magnitude / denominator;
  const remainder = magnitude % denominator;
  if (2n * remainder > denominator || (2n * remainder === denominator && quotient % 2n !== 0n)) quotient++;
  const result = Number(negative ? -quotient : quotient);
  return result === 0 ? 0 : result;
}

function squareFraction(pattern: PatternSettings, settings: GeneratorSettings, index: number): [bigint, bigint] {
  const count = settings.pointCount;
  const distance = BigInt(Math.max(1, count - 1));
  const position = BigInt(index);
  const amplitude = BigInt(pattern.startPercent) * (distance - position) + BigInt(pattern.endPercent) * position;
  // Compute the square's sign directly in an integer phase coordinate.
  const phaseNumerator = (2 * pattern.phases * index + (pattern.phaseShift === 90 ? count : 0)) % (2 * count);
  const sign = BigInt((phaseNumerator < count ? 1 : -1) * (pattern.invert ? -1 : 1));
  const denominator = 200n * distance;
  return [
    BigInt(settings.minimum) * denominator +
      BigInt(settings.maximum - settings.minimum) * (100n * distance + sign * amplitude),
    denominator,
  ];
}

test('exact percentage half ties are rounded once to even, including decimal percentages', () => {
  for (const [minimum, maximum, phaseShift, percent, expected] of [
    [0, 100, 0, 9, 54],
    [0, 100, 0, 15, 58],
    [0, 255, 90, 80, 26],
    [0, 1000, 0, 0.3, 502],
    [-100, 0, 0, 9, -46],
    [-100, 0, 0, 15, -42],
  ]) {
    const settings = square(minimum, maximum);
    Object.assign(settings.pattern1, { phaseShift, startPercent: percent, endPercent: percent });
    assert.deepEqual([...generate(settings).values], [expected]);
    settings.pattern1.randomize = true;
    settings.pattern1.randomPercent = 0;
    assert.deepEqual([...generate(settings).values], [expected], 'Zero noise preserves exact eligibility.');
  }
  const one = square();
  Object.assign(one.pattern1, { startPercent: 9, endPercent: 15 });
  assert.deepEqual([...generate(one).values], [54], 'A single sample uses only the start amplitude.');
});

test('distinct neighboring percentages are compared exactly instead of snapped to a tie', () => {
  for (const [maximum, phaseShift, percent, expected] of [
    [100, 0, 9, [54, 54, 55]],
    [100, 0, 15, [57, 58, 58]],
    [1000, 0, 0.3, [501, 502, 502]],
    [255, 90, 80, [26, 26, 25]],
  ] as const) {
    const actual = [adjacentPositive(percent, -1), percent, adjacentPositive(percent, 1)].map(value => {
      const settings = square(0, maximum);
      Object.assign(settings.pattern1, { phaseShift, startPercent: value, endPercent: value });
      return generate(settings).values[0];
    });
    assert.deepEqual(actual, expected);
  }
});

test('only proven phases of the ten unit-range patterns use exact scaling', () => {
  const cases: [string, number[], number[], boolean?][] = [
    ['Square', [0, 45, 90, 135], [1, 1, -1, -1]],
    ['SinusLo', [0, 90], [1, -1]],
    ['SinusHi', [0, 90], [-1, 1]],
    ['SinusComplete', [0, 45, 90, 135], [0, 1, 0, -1]],
    ['RisingWaves', [0, 45, 90, 135], [0, -1, 0, 1]],
    ['Whatever', [0, 45, 90, 135], [0, 1, 0, -1]],
    ['SunglassesOrBra', [0, 45, 90, 135], [0, 1, 0, -1]],
    ['IvoryTowerWithMoat', [0, 45, 90, 135], [0, -1, 0, 1], true],
    ['Triangle', [0, 45, 90, 135], [0, 1, 0, -1]],
    ['Sawtooth', [0, 45, 90, 135], [0, -1, 0, -1]],
  ];
  for (const [patternId, phases, signs, invertedByDefault = false] of cases) {
    for (const invert of [false, true])
      for (let index = 0; index < phases.length; index++) {
        const settings = square();
        Object.assign(settings.pattern1, {
          patternId,
          phaseShift: phases[index],
          invert,
          startPercent: 9,
          endPercent: 9,
        });
        const sign = signs[index]! * (invert !== invertedByDefault ? -1 : 1);
        assert.equal(
          generate(settings).values[0],
          rationalRound(BigInt(100 + sign * 9), 2n),
          `${patternId}, ${phases[index]}, invert ${invert}`,
        );
      }
  }
  for (const phaseShift of [adjacentPositive(45, -1), 45, adjacentPositive(45, 1)]) {
    const settings = square(0, 1000);
    Object.assign(settings.pattern1, {
      patternId: 'SinusComplete',
      phaseShift,
      startPercent: 0.3,
      endPercent: 0.3,
    });
    assert.equal(generate(settings).values[0], phaseShift === 45 ? 502 : 501);
  }
  const noisy = square();
  Object.assign(noisy.pattern1, {
    startPercent: 9,
    endPercent: 9,
    randomize: true,
    randomPercent: Number.MIN_VALUE,
  });
  assert.equal(generate(noisy).values[0], 55, 'Even a subnormal nonzero noise setting retains the floating path.');
});

test('mixed output retains exact unrounded fractions and preserves the fallback when one phase is ineligible', () => {
  const settings = square();
  settings.mix = true;
  Object.assign(settings.pattern1, { startPercent: 10, endPercent: 10 });
  Object.assign(settings.pattern2, { phaseShift: 90, startPercent: 72, endPercent: 72 });
  const result = generate(settings);
  assert.deepEqual([...result.pattern1Values], [55]);
  assert.deepEqual([...result.pattern2Values], [14]);
  assert.deepEqual([...result.values], [34]);

  Object.assign(settings.pattern1, { startPercent: 9, endPercent: 9 });
  Object.assign(settings.pattern2, { phaseShift: 0, startPercent: 13, endPercent: 13 });
  const unrounded = generate(settings);
  assert.deepEqual([...unrounded.pattern1Values], [54]);
  assert.deepEqual([...unrounded.pattern2Values], [56]);
  assert.deepEqual(
    [...unrounded.values],
    [56],
    'The exact mean is 55.5; averaging rounded previews would incorrectly produce 55.',
  );

  const envelope = square(-100, 100, 7);
  envelope.mix = true;
  Object.assign(envelope.pattern1, { startPercent: 43, endPercent: 99 });
  Object.assign(envelope.pattern2, { phases: 2, phaseShift: 90, startPercent: 100, endPercent: 0 });
  assert.equal(generate(envelope).values[1], -16);

  for (const [percent, expected] of [
    [adjacentPositive(8.75, -1), 54],
    [8.75, 54],
    [adjacentPositive(8.75, 1), 55],
  ]) {
    const decimalMix = square();
    decimalMix.mix = true;
    Object.assign(decimalMix.pattern1, { startPercent: 9.25, endPercent: 9.25 });
    Object.assign(decimalMix.pattern2, { startPercent: percent, endPercent: percent });
    assert.equal(
      generate(decimalMix).values[0],
      expected,
      'Decimal fractions keep their distinct denominators through mixing.',
    );
  }
  const decimalEnvelope = square(0, 100, 3);
  decimalEnvelope.mix = true;
  Object.assign(decimalEnvelope.pattern1, {
    phases: 0,
    startPercent: adjacentPositive(9, -1),
    endPercent: adjacentPositive(9, 1),
  });
  Object.assign(decimalEnvelope.pattern2, { phases: 0, startPercent: 9, endPercent: 9 });
  assert.deepEqual([...generate(decimalEnvelope).values], [54, 54, 55]);

  const fallback = square(0, 1000);
  fallback.mix = true;
  Object.assign(fallback.pattern1, { startPercent: 0.3, endPercent: 0.3 });
  Object.assign(fallback.pattern2, {
    patternId: 'SinusComplete',
    phaseShift: adjacentPositive(45, -1),
    startPercent: 0.3,
    endPercent: 0.3,
  });
  const unchanged = generate(fallback);
  assert.deepEqual([...unchanged.pattern1Values], [502]);
  assert.deepEqual([...unchanged.pattern2Values], [501]);
  assert.deepEqual([...unchanged.values], [501]);
});

test('decimal envelopes preserve zero, positive and negative slopes, exact crossings, inversion and delta', () => {
  const low = adjacentPositive(9, -1);
  const high = adjacentPositive(9, 1);
  for (const [startPercent, endPercent, expected] of [
    [9, high, [54, 55, 55]],
    [high, 9, [55, 55, 54]],
    [low, high, [54, 54, 55]],
    [high, low, [55, 54, 54]],
    [9, 9, [54, 54, 54]],
  ] as const) {
    const settings = square(0, 100, 3);
    Object.assign(settings.pattern1, { phases: 0, startPercent, endPercent });
    assert.deepEqual([...generate(settings).values], expected);
    settings.delta = true;
    assert.deepEqual(
      [...generate(settings).values],
      expected.map((value, i) => (i ? value - expected[i - 1]! : value)),
    );
  }
  const inverted = square(0, 100, 3);
  Object.assign(inverted.pattern1, { phases: 0, invert: true, startPercent: low, endPercent: high });
  assert.deepEqual([...generate(inverted).values], [46, 46, 45]);
  const subnormal = square(0, 1, 3);
  Object.assign(subnormal.pattern1, {
    phases: 0,
    startPercent: Number.MIN_VALUE,
    endPercent: 2 * Number.MIN_VALUE,
  });
  assert.deepEqual([...generate(subnormal).values], [1, 1, 1]);
});

test('1980 integer-percentage tables match an independent rational envelope and mixing oracle', () => {
  const ranges = [
    [0, 100],
    [0, 255],
    [-100, 100],
    [-999999, 999999],
    [123, 256],
  ];
  const counts = [1, 2, 3, 4, 5, 7, 10, 17, 101];
  const envelopes = [
    [0, 100],
    [100, 0],
    [9, 9],
    [15, 15],
    [80, 80],
    [3, 97],
    [1, 9],
    [9, 1],
    [13, 89],
    [43, 99],
    [99, 43],
  ];
  let tableCount = 0;
  let sampleCount = 0;
  for (const [minimum, maximum] of ranges)
    for (const pointCount of counts) {
      for (let pair = 0; pair < envelopes.length; pair++)
        for (const phaseShift of [0, 90])
          for (const mix of [false, true]) {
            const settings = square(minimum, maximum, pointCount);
            settings.mix = mix;
            const first = envelopes[pair]!;
            const second = envelopes[(pair + 3) % envelopes.length]!;
            Object.assign(settings.pattern1, { phaseShift, startPercent: first[0], endPercent: first[1] });
            Object.assign(settings.pattern2, {
              phases: 2,
              phaseShift: 90 - phaseShift,
              startPercent: second[0],
              endPercent: second[1],
            });
            const expectedA: number[] = [];
            const expectedB: number[] = [];
            const expectedValues: number[] = [];
            for (let index = 0; index < pointCount; index++) {
              const a = squareFraction(settings.pattern1, settings, index);
              const b = squareFraction(settings.pattern2, settings, index);
              expectedA.push(rationalRound(...a));
              expectedB.push(rationalRound(...b));
              expectedValues.push(mix ? rationalRound(a[0] + b[0], 2n * a[1]) : rationalRound(...a));
            }
            const actual = generate(settings);
            assert.deepEqual([...actual.pattern1Values], expectedA);
            assert.deepEqual([...actual.pattern2Values], expectedB);
            assert.deepEqual([...actual.absoluteValues], expectedValues);
            assert.deepEqual([...actual.values], expectedValues);
            tableCount++;
            sampleCount += pointCount;
          }
    }
  assert.equal(tableCount, 1980);
  assert.equal(sampleCount, 33000);
});
