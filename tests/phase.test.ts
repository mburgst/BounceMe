import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultSettings, generate, getPattern } from '../src/lib/core';
import { createPhaseSampler, normalizePhase } from '../src/lib/core/phase';

function neighbor(value: number, direction: -1 | 1): number {
  if (value === 0) return direction * Number.MIN_VALUE;
  const data = new DataView(new ArrayBuffer(8));
  data.setFloat64(0, value);
  data.setBigUint64(0, data.getBigUint64(0) + BigInt(value < 0 ? -direction : direction));
  return data.getFloat64(0);
}

/** Independent binary input oracle, decoded from the high/low IEEE words. */
function ratio(value: number): [bigint, bigint] {
  const data = new DataView(new ArrayBuffer(8));
  data.setFloat64(0, value);
  const high = data.getUint32(0);
  const low = data.getUint32(4);
  const exponent = (high >>> 20) & 2047;
  let significand = BigInt(high & 0xfffff) * 4294967296n + BigInt(low);
  if (exponent) significand += 4503599627370496n;
  if (high >>> 31) significand = -significand;
  const shift = exponent ? exponent - 1075 : -1074;
  return shift < 0 ? [significand, 2n ** BigInt(-shift)] : [significand * 2n ** BigInt(shift), 1n];
}

function exactPhase(shift: number, count: number, residue: number): [bigint, bigint] {
  const [numerator, denominator] = ratio(shift);
  const divisor = denominator * BigInt(count);
  const period = 180n * divisor;
  let position = (numerator * BigInt(count) + 180n * BigInt(residue) * denominator) % period;
  if (position < 0n) position += period;
  return [position, divisor];
}

function axisPosition([numerator, denominator]: [bigint, bigint]): [bigint, boolean] {
  return [(8n * numerator) / (45n * denominator), (8n * numerator) % (45n * denominator) === 0n];
}

function square(phaseShift: number, pointCount: number, phases = 1) {
  const settings = defaultSettings();
  settings.pointCount = pointCount;
  Object.assign(settings.pattern1, { patternId: 'Square', phaseShift, phases });
  return settings;
}

test('normalization preserves a nonzero negative wrap side and exact signed-zero multiples', () => {
  const beforeWrap = neighbor(180, -1);
  for (const value of [-Number.MIN_VALUE, -1e-320, -1e-16, -1e-14]) {
    assert.equal(normalizePhase(value), beforeWrap);
    assert.equal(getPattern('Square').evaluate(value), -1);
  }
  for (const value of [-0, 0, -360, -180, 180, 360]) {
    assert.equal(normalizePhase(value), 0);
    assert.ok(!Object.is(normalizePhase(value), -0));
  }
  assert.equal(normalizePhase(Number.MIN_VALUE), Number.MIN_VALUE);
  for (let index = 0; index < 32; index++) {
    const boundary = (index * 45) / 8 - 180;
    for (const shift of [neighbor(boundary, -1), boundary, neighbor(boundary, 1)]) {
      assert.deepEqual(axisPosition(ratio(normalizePhase(shift))), axisPosition(exactPhase(shift, 1, 0)));
    }
  }
  assert.equal(normalizePhase(-45.00000000000001), neighbor(135, -1));
  assert.ok(getPattern('Sawtooth').evaluate(-45.00000000000001) > 0.999);
});

test('sampled Square and Sawtooth preserve the side of wrap and branch boundaries', () => {
  assert.deepEqual([...generate(square(-1e-14, 1)).values], [0]);
  assert.deepEqual([...generate(square(-1e-14, 4)).values], [0, 255, 255, 0]);
  assert.deepEqual([...generate(square(-Number.MIN_VALUE, 4)).values], [0, 255, 255, 0]);
  assert.deepEqual([...generate(square(Number.MIN_VALUE, 4)).values], [255, 255, 0, 0]);
  assert.deepEqual([...generate(square(neighbor(90, -1), 2)).values], [255, 0]);
  const saw = square(neighbor(45, -1), 4);
  saw.pattern1.patternId = 'Sawtooth';
  assert.deepEqual([...generate(saw).values], [255, 127, 255, 127]);
  saw.delta = true;
  assert.deepEqual([...generate(saw).values], [255, -128, 128, -128]);

  // Phase uses the stored binary Number plus the exact cycle fraction. The
  // stored -0.1 is slightly below -1/10, so adding the sample offset 180/1800
  // stays just below the wrap. This does not recover arbitrary decimal text.
  const decimalShift = square(-0.1, 1800);
  assert.equal(generate(decimalShift).values[1], 0);
  const [numerator, denominator] = exactPhase(-0.1, 1800, 1);
  assert.ok(numerator > 179n * denominator && numerator < 180n * denominator);

  // When cancellation hides a small positive residual, recover its magnitude
  // instead of substituting the smallest positive Number.
  assert.equal(createPhaseSampler(neighbor(120, 1), 3)(1), 2 ** -46);
});

test('both neighbors and exact positions of all 32 harmonic axes retain their binary-rational provenance', () => {
  let checked = 0;
  for (let axis = 0; axis < 32; axis++) {
    const position = (axis * 45) / 8;
    for (const shift of [neighbor(position, -1), position, neighbor(position, 1)]) {
      for (const count of [1, 2, 3, 4, 7, 32, 257]) {
        const phaseAt = createPhaseSampler(shift, count);
        for (let residue = 0; residue < count; residue++) {
          const actual = phaseAt(residue);
          assert.ok(actual >= 0 && actual < 180);
          assert.deepEqual(
            axisPosition(ratio(actual)),
            axisPosition(exactPhase(shift, count, residue)),
            `phase ${shift}, count ${count}, residue ${residue}`,
          );
          assert.equal(phaseAt(residue), actual, 'Cached phase classification is stable.');
          checked++;
        }
      }
    }
  }
  assert.equal(checked, 29376);
});

test('signed subnormal and extreme finite shifts retain their exact cycle placement', () => {
  for (const shift of [
    Number.MIN_VALUE,
    -Number.MIN_VALUE,
    1e-320,
    -1e-320,
    1e-14,
    -1e-14,
    Number.MAX_VALUE,
    -Number.MAX_VALUE,
  ]) {
    for (const count of [1, 4, 7, 257]) {
      const phaseAt = createPhaseSampler(shift, count);
      for (let residue = 0; residue < count; residue++) {
        const actual = phaseAt(residue);
        assert.deepEqual(axisPosition(ratio(actual)), axisPosition(exactPhase(shift, count, residue)));
      }
      const settings = square(shift, count);
      const expected = Array.from({ length: count }, (_, index) => {
        const [numerator, denominator] = exactPhase(shift, count, index);
        return numerator < 90n * denominator ? 255 : 0;
      });
      assert.deepEqual([...generate(settings).values], expected);
      settings.pattern1.phases = count;
      assert.ok(generate(settings).values.every(value => value === expected[0]));
    }
  }
});

test('ordinary off-axis phases retain the existing floating evaluation', () => {
  for (const shift of [-137.25, 17.125, 45.123456789, 120.125]) {
    for (const count of [7, 17, 257]) {
      const phaseAt = createPhaseSampler(shift, count);
      for (let residue = 0; residue < count; residue++) {
        const existing = normalizePhase(normalizePhase(shift) + (180 * residue) / count);
        assert.equal(phaseAt(residue), existing);
      }
    }
  }
});

test('maximum repeated-axis aliasing preserves both plateau sides with bounded phase state', () => {
  const settings = square(-1e-14, 999998, 499999);
  Object.assign(settings.pattern2, { patternId: 'Square', phaseShift: Number.MIN_VALUE, phases: 499999 });
  const result = generate(settings);
  for (let index = 0; index < settings.pointCount; index++) {
    assert.equal(result.values[index], index % 2 ? 255 : 0);
    assert.equal(result.pattern2Values[index], index % 2 ? 0 : 255);
  }
});
