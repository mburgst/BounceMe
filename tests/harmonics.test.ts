import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultSettings, generate, getPattern } from '../src/lib/core/index';
import { cosHarmonic, sinHarmonic } from '../src/lib/core/harmonics';

const harmonics = [0.5, 1, 2, 4, 8] as const;

function adjacentPositive(value: number, direction: -1 | 1): number {
  if (value === 0) return direction === 1 ? Number.MIN_VALUE : -Number.MIN_VALUE;
  const data = new DataView(new ArrayBuffer(8));
  data.setFloat64(0, value);
  data.setBigUint64(0, data.getBigUint64(0) + BigInt(direction));
  return data.getFloat64(0);
}

test('zero-offset harmonics return analytic sine and cosine values at exact axes', () => {
  const sine = [0, 1, 0, -1];
  const cosine = [1, 0, -1, 0];
  for (const harmonic of harmonics) {
    for (let quadrant = 0; (quadrant * 45) / harmonic < 180; quadrant++) {
      const phase = (quadrant * 45) / harmonic;
      const t = (phase * Math.PI) / 90;
      const radians = harmonic === 0.5 ? t / 2 : harmonic * t;
      assert.equal(sinHarmonic(phase, harmonic, radians), sine[quadrant % 4]);
      assert.equal(cosHarmonic(phase, harmonic, radians), cosine[quadrant % 4]);
    }
  }
});

test('immediately neighboring harmonic phases retain their original trigonometric values', () => {
  for (const harmonic of harmonics) {
    for (let quadrant = 0; (quadrant * 45) / harmonic <= 180; quadrant++) {
      const axis = (quadrant * 45) / harmonic;
      for (const direction of [-1, 1] as const) {
        const phase = adjacentPositive(axis, direction);
        if (phase < 0 || phase >= 180) continue;
        const t = (phase * Math.PI) / 90;
        const radians = harmonic === 0.5 ? t / 2 : harmonic * t;
        assert.equal(sinHarmonic(phase, harmonic, radians), Math.sin(radians));
        assert.equal(cosHarmonic(phase, harmonic, radians), Math.cos(radians));
      }
    }
  }

  const originals: [string, (t: number) => number][] = [
    ['SinusLo', t => 1 - 2 * Math.sin(t / 2)],
    ['RisingWaves', t => Math.sin(t) * Math.cos(2 * t)],
    ['DenseFunction', t => Math.sin(8 * t) * Math.cos(t)],
    ['Splash', t => Math.cos(4 * t) * Math.cos(t) * Math.sin(t)],
    ['FallingWaves', t => Math.sin(4 * t) + Math.sin(2 * t) * Math.cos(t)],
  ];
  for (let index = 1; index <= 32; index++) {
    for (const direction of [-1, 1] as const) {
      const phase = adjacentPositive(index * 5.625, direction);
      if (phase >= 180) continue;
      for (const [id, original] of originals) {
        assert.equal(getPattern(id).evaluate(phase), original((phase * Math.PI) / 90), `${id}, ${phase}`);
      }
    }
  }
});

test('composite harmonic zero crossings round consistently in odd signed and unsigned ranges', () => {
  const cases: [string, number[]][] = [
    ['RisingWaves', [126, 0, 126, 253]],
    ['Whatever', [126, 253, 126, 0]],
    ['SunglassesOrBra', [126, 253, 126, 0]],
    ['DenseFunction', [126, 126, 126, 126]],
    ['Splash', [126, 126, 126, 126]],
    ['TwoUpTwoDown', [126, 126, 126, 126]],
    ['ConstructionWorkerLyingDown', [126, 126, 126, 126]],
    ['TheEndOfFunctions', [126, 126, 126, 126]],
    ['FallingWaves', [126, 126, 126, 126]],
    ['BonusFxElektrokardiogramm', [126, 126, 126, 126]],
  ];
  for (const [id, expected] of cases) {
    const settings = defaultSettings();
    Object.assign(settings, { pointCount: 4, minimum: 0, maximum: 253 });
    settings.pattern1.patternId = id;
    assert.deepEqual([...generate(settings).values], expected, id);
    settings.pattern1.invert = true;
    assert.equal(generate(settings).values[2], 126, `${id}, inverted zero crossing`);
    settings.minimum = -253;
    settings.maximum = 0;
    assert.equal(generate(settings).values[2], -126, `${id}, negative zero crossing`);
  }
});

test('the nonzero-offset Blunted peak formula retains its original evaluation', () => {
  const pattern = getPattern('BonusFxBluntedPeak');
  for (let index = 0; index < 32; index++) {
    const phase = index * 5.625;
    const t = (phase * Math.PI) / 90;
    assert.equal(
      pattern.evaluate(phase),
      -Math.cos(2 * t + 3.8) * Math.cos(t + 1.9) + Math.cos(t + 1.9) + Math.cos(2 * t + 3.8),
    );
  }
});
