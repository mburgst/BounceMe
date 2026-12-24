import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  defaultSettings,
  generate,
  getPattern,
  patterns,
  roundToEven,
  validateSettings,
  type GeneratorSettings,
  type PatternSettings,
} from '../src/lib/core/index';

function withPattern(
  id: string,
  changes: Partial<GeneratorSettings> = {},
  pattern: Partial<PatternSettings> = {},
): GeneratorSettings {
  const defaults = defaultSettings();
  return { ...defaults, ...changes, pattern1: { ...defaults.pattern1, patternId: id, ...pattern } };
}

const values = (settings: GeneratorSettings): number[] => Array.from(generate(settings).values);
const near = (actual: number, expected: number, tolerance = 3e-12, message = ''): void => {
  assert.ok(
    Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance,
    `${message}: expected ${expected}, actual ${actual}`,
  );
};

test('defaults are independent objects and all result arrays are Int32Array', () => {
  const first = defaultSettings();
  const second = defaultSettings();
  assert.deepEqual(first, second);
  assert.notEqual(first, second);
  assert.notEqual(first.pattern1, first.pattern2);
  assert.notEqual(first.pattern1, second.pattern1);
  first.pattern1.seed = 99;
  assert.equal(second.pattern1.seed, 1);
  assert.equal(second.pattern1.patternId, 'SinusLo');
  assert.equal(second.pattern2.patternId, 'SinusHi');
  const result = generate(second);
  for (const array of [result.values, result.absoluteValues, result.pattern1Values, result.pattern2Values]) {
    assert.ok(array instanceof Int32Array);
    assert.equal(array.length, 256);
  }
  assert.notEqual(result.values, result.absoluteValues);
  assert.deepEqual(result.values, result.absoluteValues);
  assert.deepEqual(result.values, result.pattern1Values);
  assert.equal(result.startValue, 255);
});

test('catalog has 45 unique names/IDs, ordered finite bounds and immutable definitions', () => {
  assert.equal(patterns.length, 45);
  assert.equal(new Set(patterns.map(pattern => pattern.id)).size, 45);
  assert.equal(new Set(patterns.map(pattern => pattern.name)).size, 45);
  assert.ok(Object.isFrozen(patterns));
  for (const pattern of patterns) {
    assert.ok(Object.isFrozen(pattern));
    assert.ok(Number.isFinite(pattern.rawMinimum) && Number.isFinite(pattern.rawMaximum));
    assert.ok(pattern.rawMinimum < pattern.rawMaximum, pattern.id);
    assert.equal(getPattern(pattern.id), pattern);
  }
  assert.equal(getPattern('TwoUpTwoDown').name, 'Two up, two down');
});

test('the 12 corrected formulas match independent exact-angle reference values', () => {
  const golden: [string, number, number][] = [
    ['BigAndLittleVolcano', 11.25, 0.9238795325112867],
    ['Whatever', 11.25, 0],
    ['SunglassesOrBra', 5.625, 0],
    ['DenseFunction', 5.625, 0.9807852804032304],
    ['BattlementsOnHigh', 11.25, 0.6532814824381883],
    ['LowerFangs', 22.5, 0.5],
    ['BigNosedManLyingDown', 11.25, 0.8535533905932737],
    ['KrogerCostCutters', 11.25, 0.2705980500730985],
    ['Splash', 11.25, 0],
    ['IvoryTowerWithMoat', 11.25, 0],
    ['Depression', 11.25, -0.0761204674887133],
    ['MoreWaves', 11.25, -0.6173165676349102],
  ];
  for (const [id, phase, expected] of golden) near(getPattern(id).evaluate(phase), expected, 3e-12, id);
});

test('all 45 formulas retain 7,379 historical reference matches and one explicit wrap correction', () => {
  const fixture = JSON.parse(
    readFileSync(new URL('./reference/pattern-reference.json', import.meta.url), 'utf8'),
  ) as {
    source: { catalogSha256: string };
    normalization: string;
    phases: number[];
    absoluteTolerance: number;
    patterns: { id: string; rawValues: number[] }[];
  };
  assert.equal(fixture.source.catalogSha256, 'c74615a1e43a91b921edfc82709a686d105999d3ca0651fbd7e738fa661932d2');
  assert.match(fixture.normalization, /a rounded-up 180 maps to 0\./);
  const ids = new Set<string>();
  let comparisons = 0;
  let correctedReferences = 0;
  for (const reference of fixture.patterns) {
    assert.ok(!ids.has(reference.id));
    ids.add(reference.id);
    assert.equal(reference.rawValues.length, fixture.phases.length);
    const pattern = getPattern(reference.id);
    for (let i = 0; i < fixture.phases.length; i++) {
      const phase = fixture.phases[i]!;
      if (reference.id === 'Square' && phase === -Number.MIN_VALUE) {
        // Preserve the original capture and its documented normalization. Its
        // +1 came from folding a nonzero negative remainder onto phase zero;
        // the corrected branch is the negative plateau just before the wrap.
        assert.equal(reference.rawValues[i], 1);
        assert.equal(pattern.evaluate(phase), -1);
        correctedReferences++;
      } else {
        near(
          pattern.evaluate(phase),
          reference.rawValues[i]!,
          fixture.absoluteTolerance,
          `${reference.id} at ${phase}`,
        );
        comparisons++;
      }
    }
  }
  assert.deepEqual(ids, new Set(patterns.map(pattern => pattern.id)));
  assert.equal(comparisons, 7379);
  assert.equal(correctedReferences, 1);
});

test('all raw bounds hold at 8,192 samples per pattern (368,640 samples)', () => {
  for (const pattern of patterns) {
    let minimum = Infinity;
    let maximum = -Infinity;
    for (let i = 0; i < 8192; i++) {
      const value = pattern.evaluate((i * 180) / 8192);
      minimum = Math.min(minimum, value);
      maximum = Math.max(maximum, value);
    }
    assert.ok(Number.isFinite(minimum) && Number.isFinite(maximum), pattern.id);
    assert.ok(minimum >= pattern.rawMinimum - 1e-12, `${pattern.id} minimum`);
    assert.ok(maximum <= pattern.rawMaximum + 1e-12, `${pattern.id} maximum`);
  }
});

test('all patterns respect defaults and large, signed, constant and extreme-phase ranges (360 scenarios)', () => {
  const configurations: Partial<GeneratorSettings>[] = [
    {},
    { maximum: 999999 },
    { minimum: -999999, maximum: -1, pointCount: 257 },
    { minimum: -999999, maximum: 999999, pointCount: 257 },
    { minimum: 23, maximum: 23, pointCount: 7 },
    { minimum: 0, maximum: 0, pointCount: 7 },
    { minimum: 17, maximum: 53, pointCount: 1003 },
    { minimum: -500, maximum: 100, pointCount: 257 },
  ];
  let scenarios = 0;
  for (const pattern of patterns) {
    for (const configuration of configurations) {
      const settings = withPattern(pattern.id, configuration);
      if (configuration.pointCount === 1003) {
        Object.assign(settings.pattern1, {
          phases: 999999,
          phaseShift: -173.25,
          startPercent: 13,
          endPercent: 89,
          randomize: true,
          randomPercent: 100,
          invert: true,
          seed: -13,
        });
      }
      settings.pattern2 = { ...settings.pattern1 };
      const result = generate(settings);
      assert.equal(result.values.length, settings.pointCount);
      assert.ok(
        result.values.every(value => value >= settings.minimum && value <= settings.maximum),
        pattern.id,
      );
      assert.deepEqual(result.values, result.absoluteValues);
      assert.deepEqual(result.values, result.pattern1Values);
      assert.deepEqual(result.pattern1Values, result.pattern2Values);
      scenarios++;
    }
  }
  assert.equal(scenarios, 360);
});

test('complete sine has the analytic unsigned and signed samples', () => {
  const settings = withPattern('SinusComplete', { pointCount: 8, maximum: 100 });
  assert.deepEqual(values(settings), [50, 85, 100, 85, 50, 15, 0, 15]);
  assert.deepEqual(values({ ...settings, minimum: -100 }), [0, 71, 100, 71, 0, -71, -100, -71]);
});

test('full sine uses exact quadrant axes and consistent ties-to-even zero crossings', () => {
  const pattern = getPattern('SinusComplete');
  for (const [phase, expected] of [
    [0, 0],
    [45, 1],
    [90, 0],
    [135, -1],
  ] as const) {
    for (const shift of [-360, -180, 0, 180, 360]) {
      assert.equal(pattern.evaluate(phase + shift), expected, `phase ${phase + shift}`);
    }
  }
  assert.deepEqual(values(withPattern('SinusComplete', { pointCount: 4, maximum: 253 })), [126, 253, 126, 0]);
  assert.deepEqual(
    values(withPattern('SinusComplete', { pointCount: 4, minimum: -255, maximum: 0 })),
    [-128, 0, -128, -255],
  );
  assert.deepEqual(values(withPattern('SinusComplete', { pointCount: 4 }, { invert: true })), [128, 0, 128, 255]);
});

test('full sine leaves nearby non-axis phases unsnapped', () => {
  const pattern = getPattern('SinusComplete');
  const belowZeroCrossing = 90 - 2 ** -46;
  const aboveZeroCrossing = 90 + 2 ** -46;
  for (const phase of [
    Number.EPSILON,
    45 - 0.001,
    45 + 0.001,
    belowZeroCrossing,
    aboveZeroCrossing,
    135 - 0.001,
    135 + 0.001,
    180 - 0.001,
  ]) {
    assert.equal(pattern.evaluate(phase), Math.sin((phase * Math.PI) / 90), `phase ${phase}`);
  }
  assert.ok(pattern.evaluate(belowZeroCrossing) > 0);
  assert.ok(pattern.evaluate(aboveZeroCrossing) < 0);
  assert.deepEqual(
    values(withPattern('SinusComplete', { pointCount: 1, maximum: 253 }, { phaseShift: belowZeroCrossing })),
    [127],
  );
  assert.deepEqual(
    values(withPattern('SinusComplete', { pointCount: 1, maximum: 253 }, { phaseShift: 90 })),
    [126],
  );
});

test('Square wraps 180 degrees to zero and phase shifting preserves cycle count', () => {
  const settings = withPattern('Square', { pointCount: 4 }, { phases: 2 });
  assert.deepEqual(values(settings), [255, 0, 255, 0]);
  for (const phaseShift of [180, -360]) {
    assert.deepEqual(values({ ...settings, pattern1: { ...settings.pattern1, phaseShift } }), [255, 0, 255, 0]);
  }
  for (const pattern of patterns) {
    near(pattern.evaluate(13.125), pattern.evaluate(13.125 + 180 * 19), 3e-12, pattern.id);
  }
});

test('Triangle handles phase counts above point count and the maximum phase count', () => {
  assert.deepEqual(values(withPattern('Triangle', { pointCount: 4 }, { phases: 8 })), [128, 128, 128, 128]);
  assert.deepEqual(values(withPattern('Triangle', { pointCount: 4 }, { phases: 999999 })), [128, 0, 128, 255]);
  assert.deepEqual(
    values(withPattern('Triangle', { pointCount: 4, maximum: 999999 }, { phases: 999999 })),
    [500000, 0, 500000, 999999],
  );
});

test('envelope endpoints are inclusive, zero phase is supported, and one sample uses the start', () => {
  const settings = withPattern(
    'SinusComplete',
    { pointCount: 4, maximum: 300 },
    { phases: 0, phaseShift: 45, startPercent: 100, endPercent: 0 },
  );
  assert.deepEqual(values(settings), [300, 250, 200, 150]);
  assert.deepEqual(values({ ...settings, pointCount: 1 }), [300]);
  const rising = { ...settings, pattern1: { ...settings.pattern1, startPercent: 0, endPercent: 100 } };
  assert.deepEqual(values(rising), [150, 200, 250, 300]);
  assert.deepEqual(values({ ...rising, pointCount: 1 }), [150]);
});

test('an asymmetric waveform keeps STYLE raw-zero envelope semantics', () => {
  const settings = withPattern('MolarTooth', { pointCount: 4, maximum: 900 }, { startPercent: 0, endPercent: 0 });
  assert.deepEqual(values(settings), [100, 100, 100, 100]);
  assert.deepEqual(
    values({ ...settings, pattern1: { ...settings.pattern1, invert: true } }),
    [800, 800, 800, 800],
  );
});

test('mixing averages raw doubles before ToEven, with a shared count and range', () => {
  const settings = withPattern('SinusComplete', { pointCount: 1, maximum: 1, mix: true });
  settings.pattern2.patternId = 'Square';
  const result = generate(settings);
  assert.equal(result.pattern1Values[0], 0);
  assert.equal(result.pattern2Values[0], 1);
  assert.equal(result.values[0], 1, 'Raw .5 and 1 average to .75; averaging previews would incorrectly return 0.');
  const large = { ...settings, pointCount: 1003, minimum: 17, maximum: 53 };
  const output = generate(large);
  assert.equal(output.values.length, 1003);
  assert.ok(output.values.every(value => value >= 17 && value <= 53));
  assert.deepEqual(output.pattern2Values, generate({ ...large, mix: false, activePattern: 1 }).values);
});

test('user inversion respects bounds and Ivory keeps its historical default inversion', () => {
  const settings = withPattern('SinusComplete', { pointCount: 17, maximum: 100 });
  const original = generate(settings).values;
  const inverse = generate({ ...settings, pattern1: { ...settings.pattern1, invert: true } }).values;
  assert.deepEqual(
    Array.from(inverse),
    Array.from(original, value => 100 - value),
  );
  assert.ok(getPattern('IvoryTowerWithMoat').invertedByDefault);
  const ivory = withPattern('IvoryTowerWithMoat', { pointCount: 1, maximum: 100 }, { phaseShift: 45 });
  assert.deepEqual(values(ivory), [100]);
  assert.deepEqual(values({ ...ivory, pattern1: { ...ivory.pattern1, invert: true } }), [0]);
});

test('ToEven handles positive/negative halfway values and adjacent values without epsilon shortcuts', () => {
  const pairs: [number, number][] = [
    [-4.5, -4],
    [-3.5, -4],
    [-2.5, -2],
    [-1.5, -2],
    [-0.5, 0],
    [0.5, 0],
    [1.5, 2],
    [2.5, 2],
    [3.5, 4],
    [4.5, 4],
    [0.5 - Number.EPSILON, 0],
    [0.5 + Number.EPSILON, 1],
    [-0.5 - Number.EPSILON, -1],
    [-0.5 + Number.EPSILON, 0],
    [99.49, 99],
    [99.51, 100],
    [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
    [-Number.MIN_VALUE, 0],
    [-0, 0],
  ];
  for (const [input, expected] of pairs) assert.equal(roundToEven(input), expected, String(input));
  for (const input of [NaN, Infinity, -Infinity]) assert.throws(() => roundToEven(input), RangeError);
});

test('seeded noise repeats, differing seeds diverge, and zero/disabled noise changes no samples', () => {
  const settings = withPattern('SinusComplete', {}, { randomize: true, randomPercent: 61, seed: 12345 });
  const first = generate(settings).values;
  assert.deepEqual(first, generate(settings).values);
  assert.notDeepEqual(first, generate({ ...settings, pattern1: { ...settings.pattern1, seed: 12346 } }).values);
  assert.deepEqual(
    generate(withPattern('SinusComplete')).values,
    generate({ ...settings, pattern1: { ...settings.pattern1, randomPercent: 0 } }).values,
  );
  assert.deepEqual(
    generate(withPattern('SinusComplete')).values,
    generate({ ...settings, pattern1: { ...settings.pattern1, randomize: false } }).values,
  );
  assert.deepEqual(first, generate(settings).values, 'No process-global random state.');
});

test('Math.imul PRNG matches independent exact-integer golden vectors for signed/zero seeds', () => {
  // Computed independently with unbounded integer arithmetic, masking at 32 bits,
  // then exact rational ToEven for 100000*(.25+.5*uint32/2^32).
  const golden: [number, number[]][] = [
    [0, [53670, 36883, 30289, 39850, 39155, 67823, 48581, 67224]],
    [1, [54420, 28659, 54516, 48765, 42405, 65117, 73618, 42727]],
    [-1, [35717, 74255, 33121, 45708, 28265, 42466, 39437, 44218]],
    [-2147483648, [61928, 28549, 27398, 62050, 48784, 69094, 40150, 52460]],
    [2147483647, [34891, 27561, 42582, 49968, 67050, 40514, 50720, 60091]],
    [12345, [38978, 34524, 36597, 52909, 72487, 51475, 57548, 73446]],
  ];
  for (const [seed, expected] of golden) {
    const settings = withPattern(
      'SinusComplete',
      { pointCount: 8, maximum: 100000 },
      { phases: 0, phaseShift: 0, randomize: true, randomPercent: 100, seed },
    );
    assert.deepEqual(values(settings), expected, `seed ${seed}`);
    assert.deepEqual(
      values({ ...settings, pattern1: { ...settings.pattern1, patternId: 'IvoryTowerWithMoat' } }),
      expected,
      'Ivory preserves the original reversed-bound noise direction.',
    );
  }
});

test('anchored signed deltas reconstruct every absolute sample and leave previews absolute', () => {
  for (const id of ['Square', 'SinusComplete', 'BattlementsOnHigh']) {
    const result = generate(withPattern(id, { pointCount: 257, minimum: -999999, maximum: 999999, delta: true }));
    assert.equal(result.values[0], result.startValue);
    let accumulator = 0;
    const reconstructed = Array.from(result.values, delta => (accumulator += delta));
    assert.deepEqual(reconstructed, Array.from(result.absoluteValues), id);
    assert.deepEqual(result.pattern1Values, result.absoluteValues);
  }
  assert.deepEqual(
    values(withPattern('Triangle', { pointCount: 4, minimum: 23, maximum: 23, delta: true })),
    [23, 0, 0, 0],
  );
  assert.deepEqual(
    values(withPattern('Square', { pointCount: 1, minimum: -12, maximum: -12, delta: true })),
    [-12],
  );
});

test('validation rejects nonintegers, invalid ranges, nonfinite values, invalid seeds and false-like strings', () => {
  const valid = defaultSettings();
  const invalid = (changes: Record<string, unknown>): void =>
    assert.throws(() => generate({ ...valid, ...changes } as GeneratorSettings));
  for (const pointCount of [-1, 0, 0.5, 1000000, NaN, Infinity, '256']) invalid({ pointCount });
  invalid({ minimum: 256, maximum: 255 });
  for (const minimum of [-1000000, -0.5, NaN]) invalid({ minimum });
  for (const maximum of [1000000, 0.5, Infinity]) invalid({ maximum });
  for (const activePattern of [-1, 2, 0.5, '0']) invalid({ activePattern });
  invalid({ mix: 'false' });
  invalid({ delta: 0 });
  invalid({ pattern1: null });
  invalid({ pattern2: [] });
  const invalidPattern = (changes: Record<string, unknown>): void =>
    invalid({ pattern1: { ...valid.pattern1, ...changes } });
  for (const phases of [-1, 1000000, 0.5, Infinity]) invalidPattern({ phases });
  for (const phaseShift of [NaN, Infinity, -Infinity, '0']) invalidPattern({ phaseShift });
  for (const value of [-1, 101, NaN, Infinity, '50']) {
    invalidPattern({ startPercent: value });
    invalidPattern({ endPercent: value });
    invalidPattern({ randomPercent: value });
  }
  for (const seed of [-2147483649, 2147483648, 0.25, Infinity, NaN, '1']) invalidPattern({ seed });
  invalidPattern({ invert: 'false' });
  invalidPattern({ randomize: 1 });
  invalidPattern({ patternId: 'unknown' });
  invalidPattern({ patternId: '' });
  assert.throws(() => validateSettings(null as unknown as GeneratorSettings));
  assert.throws(() => validateSettings(undefined as unknown as GeneratorSettings));
  assert.throws(() => validateSettings([] as unknown as GeneratorSettings));
});

test('raw evaluation rejects nonfinite phases and IDs are case-sensitive', () => {
  for (const input of [NaN, Infinity, -Infinity]) {
    assert.throws(() => getPattern('SinusLo').evaluate(input), RangeError);
  }
  assert.throws(() => getPattern('sinuslo'), /Unknown pattern/);
  assert.throws(() => getPattern(''), /required/);
});

test('the maximum sample count is supported without phase-product truncation', () => {
  const settings = withPattern('Square', { pointCount: 999999 }, { phases: 999999 });
  const result = generate(settings);
  assert.equal(result.values.length, 999999);
  assert.ok(result.values.every(value => value === 255));
  assert.equal(result.startValue, 255);
});
