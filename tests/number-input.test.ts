import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isWholeDecimalInput,
  parseDecimalInput,
  sliderInputValue,
  sliderPosition,
  stepDecimalInput,
} from '../src/components/number-input';

test('typing, keyboard stepping and slider input reject the same nondecimal syntax', () => {
  for (const raw of ['', ' ', '+', '-', '.', '1e', '1e+', '1e-', '0x10', '0b10', '0o10', '1,000', '1,5', '12px']) {
    assert.equal(parseDecimalInput(raw), undefined, raw);
    assert.equal(stepDecimalInput(raw, 0.5), undefined, raw);
    assert.equal(sliderInputValue(raw, 0, 180, 0.5, true), undefined, raw);
    assert.equal(sliderPosition(raw, 0, 180, true), 0, raw);
  }
});

test('decimal inputs support signs, whitespace and exponents without accepting nonfinite steps', () => {
  assert.equal(parseDecimalInput(' -137.25 '), -137.25);
  assert.equal(parseDecimalInput('+1.25e2'), 125);
  assert.equal(parseDecimalInput('.125'), 0.125);
  assert.equal(parseDecimalInput('1e309'), Infinity);
  for (const raw of ['1e309', '-1e309', 'Infinity', 'NaN']) {
    assert.equal(stepDecimalInput(raw, 0.5), undefined);
    assert.equal(sliderInputValue(raw, 0, 180, 0.5, true), undefined);
  }
});

test('keyboard steps preserve decimal precision and respect field bounds', () => {
  assert.equal(stepDecimalInput('0.33', 0.5), '0.83');
  assert.equal(stepDecimalInput('45.123456789', 0.5), '45.623456789');
  assert.equal(stepDecimalInput('1.25e2', -0.5), '124.5');
  assert.equal(stepDecimalInput('0.1', 0.2), '0.3');
  assert.equal(stepDecimalInput('10', 5), '15');
  assert.equal(stepDecimalInput('100', 1, 0, 100), '100');
  assert.equal(stepDecimalInput('0', -1, 0, 100), '0');
  assert.equal(stepDecimalInput('1.7976931348623157e308', 1.7976931348623157e308), undefined);
});

test('phase projection wraps equivalent values while keeping precise field text untouched', () => {
  for (const [raw, expected] of [
    ['-45', 135],
    ['225', 45],
    ['180', 0],
    ['-360', 0],
    ['405.25', 45.25],
    ['45.123456789', 45.123456789],
    ['180.1', 0.1],
    ['359.9', 179.9],
    ['-0.1', 179.9],
  ] as const) {
    assert.equal(sliderPosition(raw, 0, 180, true), expected, raw);
  }
  assert.equal(sliderPosition('-45', 0, 100), 0);
  assert.equal(sliderPosition('225', 0, 100), 100);
  assert.equal(sliderPosition('45.25', 0, 100), 45.25);
});

test('actual slider interaction snaps to the configured resolution and wraps at a full period', () => {
  assert.equal(sliderInputValue('45.25', 0, 180, 0.5, true), '45.5');
  assert.equal(sliderInputValue('179.9', 0, 180, 0.5, true), '0');
  assert.equal(sliderInputValue('180', 0, 180, 0.5, true), '0');
  assert.equal(sliderInputValue('34.49', 0, 100, 1), '34');
  assert.equal(sliderInputValue('34.5', 0, 100, 1), '35');
  assert.equal(sliderInputValue('100', 0, 100, 1), '100');
});

test('whole-number fields reject decimal fractions hidden by floating-point rounding', () => {
  for (const raw of [
    '1.0000000000000001',
    '999999.00000000001',
    '2147483647.00000001',
    '-2147483648.00000001',
    '1.5',
    '1e-400',
  ]) {
    assert.equal(isWholeDecimalInput(raw), false, raw);
    assert.equal(stepDecimalInput(raw, 1, -2147483648, 2147483647, true), undefined, raw);
  }
  for (const raw of ['256.0', '2.56e2', '+0256.000', '25600e-2', '100.e-2', '.001000e3']) {
    assert.equal(isWholeDecimalInput(raw), true, raw);
    assert.equal(stepDecimalInput(raw, 1, -2147483648, 2147483647, true), String(Number(raw) + 1), raw);
  }
  assert.equal(stepDecimalInput('45.25', 0.5), '45.75', 'Fractional phase steps remain supported.');
});

test('nonzero decimal underflow is rejected while genuine zero and representable subnormals remain valid', () => {
  for (const raw of ['1e-400', '-1e-400', '2e-324', '1e-999999999999999999999999999999']) {
    assert.equal(parseDecimalInput(raw), undefined, raw);
    assert.equal(stepDecimalInput(raw, 1), undefined, raw);
    assert.equal(sliderInputValue(raw, 0, 180, 0.5, true), undefined, raw);
  }
  for (const raw of ['0e-400', '+0.000e999999999999999999999999', '-0e-999999999999999999999999']) {
    assert.ok(parseDecimalInput(raw) === 0, raw);
    assert.equal(isWholeDecimalInput(raw), true, raw);
  }
  assert.equal(parseDecimalInput('5e-324'), Number.MIN_VALUE);
  assert.equal(parseDecimalInput('-5e-324'), -Number.MIN_VALUE);
});
