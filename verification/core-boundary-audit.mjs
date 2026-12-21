import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { defaultSettings, generate, patterns } from '../src/lib/core/index.ts';

// Run from the project directory with:
// node --import tsx verification/core-boundary-audit.mjs
let state = 0x4d595df4;
const random = () => {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
  return state / 4294967296;
};
const extremeShifts = [
  Number.MAX_VALUE, -Number.MAX_VALUE, Number.MIN_VALUE, -Number.MIN_VALUE,
  1e300, -1e300, 179.99999999999997, -179.99999999999997, 45, 90, 135,
];
let scenarioCount = 0;
for (const pattern of patterns) {
  for (let scenario = 0; scenario < 24; scenario++) {
    const settings = defaultSettings();
    Object.assign(settings, {
      pointCount: 1 + Math.floor(random() * 83), minimum: -999999, maximum: 999999,
      mix: scenario % 2 === 0, delta: scenario % 3 === 0, activePattern: scenario % 2,
    });
    Object.assign(settings.pattern1, {
      patternId: pattern.id,
      phases: scenario % 4 === 0 ? 0 : Math.floor(random() * 1e6),
      phaseShift: extremeShifts[scenario % extremeShifts.length],
      startPercent: random() * 100, endPercent: random() * 100,
      randomize: true, randomPercent: random() * 100,
      seed: (random() * 4294967296) | 0, invert: scenario % 2 === 0,
    });
    settings.pattern2 = {
      ...settings.pattern1,
      patternId: patterns[(scenario + 1) % patterns.length].id,
      seed: -2147483648,
    };
    const result = generate(settings);
    let reconstructed = 0;
    for (let i = 0; i < result.values.length; i++) {
      reconstructed = settings.delta ? reconstructed + result.values[i] : result.values[i];
      assert.equal(reconstructed, result.absoluteValues[i]);
      assert.ok(Number.isInteger(reconstructed));
      assert.ok(reconstructed >= settings.minimum && reconstructed <= settings.maximum);
    }
    scenarioCount++;
  }
}
const report = {
  date: '2026-11-12',
  release: '2.0.8',
  scope: 'Retained mathematical boundary scenarios after cache and export changes; the numerical generator is unchanged',
  seed: '0x4d595df4',
  patternCount: patterns.length,
  scenarioCount,
  failures: 0,
  checks: [
    'Finite extreme and subnormal phase shifts',
    'Zero and randomized valid cycle counts',
    'Variable amplitude envelopes, seeded noise and inversion',
    'Mixing and selected-pattern output',
    'Exact delta reconstruction of integer absolute samples within the output range',
  ],
  limits: 'A deterministic supplemental audit, not a proof of all possible parameter combinations. The regular core suite separately covers exact maximum counts and fixed reference vectors.',
};
writeFileSync(new URL('./core-boundary-audit.json', import.meta.url), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 2));
