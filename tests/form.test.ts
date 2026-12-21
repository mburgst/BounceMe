import test from 'node:test';
import assert from 'node:assert/strict';
import { createForm, parseForm, type FormDraft } from '../src/components/form-state';
import { defaultSettings, generate, validateSettings, type GeneratorSettings } from '../src/lib/core';

function valid(form: FormDraft): GeneratorSettings {
  const result = parseForm(form);
  assert.equal(result.firstError, null);
  assert.deepEqual(result.errors, {});
  assert.ok(result.settings, 'A valid draft must produce new generator settings.');
  validateSettings(result.settings);
  return result.settings;
}

function invalid(form: FormDraft, key: string): void {
  const result = parseForm(form);
  assert.equal(result.settings, null, 'Invalid draft input must not reuse previous/default settings.');
  assert.ok(result.errors[key], `Expected an error attached to ${key}.`);
  assert.ok(result.firstError, 'The UI must have an actionable error to display.');
}

test('form defaults round-trip to core settings and editing a draft preserves the source settings', () => {
  const settings = defaultSettings();
  const form = createForm(settings);
  assert.deepEqual(valid(form), settings);
  form.pointCount = '128';
  form.pattern1.seed = '-37';
  const changed = valid(form);
  assert.equal(changed.pointCount, 128);
  assert.equal(changed.pattern1.seed, -37);
  assert.equal(settings.pointCount, 256);
  assert.equal(settings.pattern1.seed, 1);
  assert.equal(form.pattern2.seed, '1');
});

test('empty and incomplete text blocks generation, stays visible, and becomes valid after repair', () => {
  const form = createForm();
  assert.equal(valid(form).pointCount, 256);
  for (const text of ['', '   ', '+', '-', '.', ',', '1e', '1e-', '1e+']) {
    form.pointCount = text;
    invalid(form, 'pointCount');
    assert.equal(form.pointCount, text, 'Validation must preserve what the user typed.');
  }
  form.pointCount = '17';
  assert.equal(valid(form).pointCount, 17, 'Repair must use the new value, not the old valid value.');
});

test('decimal points are accepted and commas are rejected without ambiguity', () => {
  const dot = createForm();
  dot.pointCount = '256.0';
  dot.pattern1.phases = '2.0';
  dot.pattern1.phaseShift = ' -137.25 ';
  dot.pattern1.startPercent = '0.125';
  dot.pattern1.endPercent = '99.875';
  dot.pattern1.randomize = true;
  dot.pattern1.randomPercent = '33.33';
  const settings = valid(dot);
  assert.equal(settings.pointCount, 256);
  assert.equal(settings.pattern1.phases, 2);
  assert.equal(settings.pattern1.phaseShift, -137.25);
  assert.equal(settings.pattern1.startPercent, 0.125);
  assert.equal(settings.pattern1.endPercent, 99.875);
  assert.equal(settings.pattern1.randomPercent, 33.33);
  assert.equal(dot.pattern1.phaseShift, ' -137.25 ');
  for (const text of ['1,000', '256,0']) {
    const form = createForm();
    form.pointCount = text;
    invalid(form, 'pointCount');
    assert.equal(form.pointCount, text);
  }
  for (const text of ['-137,25', '0,125']) {
    const form = createForm();
    form.pattern1.phaseShift = text;
    invalid(form, 'pattern1.phaseShift');
    assert.equal(form.pattern1.phaseShift, text);
  }
});

test('mixed separators and numeric-looking junk are rejected instead of partially parsed', () => {
  for (const text of ['1.000,5', '1,000.5', '1,2,3', '12px', '0x10', '--1', '1 2']) {
    const form = createForm();
    form.pattern1.phaseShift = text;
    invalid(form, 'pattern1.phaseShift');
    assert.equal(form.pattern1.phaseShift, text);
  }
});

test('nonfinite numbers and fractional integer fields cannot enter the generator', () => {
  for (const text of ['NaN', 'Infinity', '-Infinity', '1e309', '-1e999']) {
    const form = createForm();
    form.pattern1.phaseShift = text;
    invalid(form, 'pattern1.phaseShift');
  }
  const cases: [string, (form: FormDraft) => void][] = [
    [
      'pointCount',
      form => {
        form.pointCount = '1.5';
      },
    ],
    [
      'minimum',
      form => {
        form.minimum = '-0.5';
      },
    ],
    [
      'maximum',
      form => {
        form.maximum = '255.25';
      },
    ],
    [
      'pattern1.phases',
      form => {
        form.pattern1.phases = '0.5';
      },
    ],
    [
      'pattern1.seed',
      form => {
        form.pattern1.seed = '10.5';
      },
    ],
  ];
  for (const [key, change] of cases) {
    const form = createForm();
    change(form);
    invalid(form, key);
  }
});

test('integer validation uses the typed decimal value before floating-point rounding', () => {
  const cases: [string, (form: FormDraft) => void][] = [
    [
      'pointCount',
      form => {
        form.pointCount = '1.0000000000000001';
      },
    ],
    [
      'pointCount',
      form => {
        form.pointCount = '999999.00000000001';
      },
    ],
    [
      'minimum',
      form => {
        form.minimum = '-0.0000000000000000000000000001';
      },
    ],
    [
      'maximum',
      form => {
        form.maximum = '255.0000000000000001';
      },
    ],
    [
      'pattern1.phases',
      form => {
        form.pattern1.phases = '1.0000000000000001';
      },
    ],
    [
      'pattern1.seed',
      form => {
        form.pattern1.seed = '2147483647.00000001';
      },
    ],
    [
      'pattern2.seed',
      form => {
        form.pattern2.seed = '-2147483648.00000001';
      },
    ],
  ];
  for (const [key, change] of cases) {
    const form = createForm();
    change(form);
    invalid(form, key);
  }
  const form = createForm();
  form.pointCount = '2.56e2';
  form.pattern1.phases = '100.e-2';
  form.pattern1.seed = '0.000e-999999999999999999';
  const parsed = valid(form);
  assert.equal(parsed.pointCount, 256);
  assert.equal(parsed.pattern1.phases, 1);
  assert.equal(parsed.pattern1.seed, 0);
});

test('underflowing nonzero text cannot silently become a zero seed, phase or amplitude', () => {
  const cases: [string, (form: FormDraft) => void][] = [
    [
      'pattern1.seed',
      form => {
        form.pattern1.seed = '1e-400';
      },
    ],
    [
      'pattern1.phaseShift',
      form => {
        form.pattern1.phaseShift = '-1e-400';
      },
    ],
    [
      'pattern1.startPercent',
      form => {
        form.pattern1.startPercent = '1e-400';
      },
    ],
    [
      'pattern2.randomPercent',
      form => {
        form.pattern2.randomPercent = '-1e-400';
      },
    ],
  ];
  for (const [key, change] of cases) {
    const form = createForm();
    change(form);
    invalid(form, key);
  }
  const form = createForm();
  form.pattern1.phaseShift = '5e-324';
  assert.equal(valid(form).pattern1.phaseShift, Number.MIN_VALUE);
});

test('minimum above maximum is invalid, while an explicit zero-to-zero range remains valid', () => {
  const form = createForm();
  form.pointCount = '8';
  form.minimum = '1';
  form.maximum = '0';
  invalid(form, 'maximum');
  form.minimum = '0';
  const zero = valid(form);
  assert.equal(zero.minimum, 0);
  assert.equal(zero.maximum, 0);
  assert.deepEqual(Array.from(generate(zero).values), [0, 0, 0, 0, 0, 0, 0, 0]);
  form.minimum = '-12';
  form.maximum = '-12';
  assert.deepEqual(Array.from(generate(valid(form)).values), Array(8).fill(-12));
});

test('an invalid inactive pattern blocks a new calculation even when mixing is off', () => {
  const form = createForm();
  form.mix = false;
  form.activePattern = 0;
  form.pattern2.seed = '';
  invalid(form, 'pattern2.seed');
  form.pattern2.seed = '1';
  form.pattern2.phases = '-1';
  invalid(form, 'pattern2.phases');
  form.pattern2.phases = '1';
  form.pattern2.patternId = 'unknown-pattern';
  invalid(form, 'pattern2.patternId');
  form.pattern2.patternId = 'SinusHi';
  form.activePattern = 1;
  form.pattern1.startPercent = '101';
  invalid(form, 'pattern1.startPercent');
  form.pattern1.startPercent = '100';
  assert.equal(valid(form).activePattern, 1);
});

test('signed 32-bit seed endpoints and zero are accepted, with overflow rejected', () => {
  const form = createForm();
  for (const [text, expected] of [
    ['-2147483648', -2147483648],
    ['+2147483647', 2147483647],
    ['0', 0],
    ['-1', -1],
  ] as const) {
    form.pattern1.seed = text;
    assert.equal(valid(form).pattern1.seed, expected);
  }
  for (const text of ['-2147483649', '2147483648']) {
    form.pattern1.seed = text;
    invalid(form, 'pattern1.seed');
  }
});

test('amplitude and noise percentages accept zero/full strength but reject excursions past 100 percent', () => {
  const fields = ['startPercent', 'endPercent', 'randomPercent'] as const;
  for (const field of fields) {
    for (const text of ['0', '100', '100.0', '12.5']) {
      const form = createForm();
      form.pattern1.randomize = true;
      form.pattern1[field] = text;
      assert.equal(valid(form).pattern1[field], Number(text));
    }
    for (const text of ['-0.001', '100.001']) {
      const form = createForm();
      form.pattern1[field] = text;
      invalid(form, `pattern1.${field}`);
    }
  }
});

test('sample/phase/output limits match the core, including zero cycles and maximum supported values', () => {
  const form = createForm();
  form.pointCount = '999999';
  form.minimum = '-999999';
  form.maximum = '999999';
  form.pattern1.phases = '0';
  form.pattern2.phases = '999999';
  const settings = valid(form);
  assert.equal(settings.pointCount, 999999);
  assert.equal(settings.minimum, -999999);
  assert.equal(settings.maximum, 999999);
  assert.equal(settings.pattern1.phases, 0);
  assert.equal(settings.pattern2.phases, 999999);
  form.pointCount = '0';
  invalid(form, 'pointCount');
  form.pointCount = '1000000';
  invalid(form, 'pointCount');
  form.pointCount = '1';
  form.pattern2.phases = '1000000';
  invalid(form, 'pattern2.phases');
  form.pattern2.phases = '1';
  form.maximum = '1000000';
  invalid(form, 'maximum');
});
