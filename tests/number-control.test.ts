import assert from 'node:assert/strict';
import test from 'node:test';
import { clientScript, effect_root, flush, serverComponent } from './svelte-harness';
import { render } from 'svelte/server';
import { normalizePhase } from '../src/lib/core/phase';

interface ControlScript {
  testRead(): { value: string; sliderValue: number };
  testKey(key: string, shiftKey?: boolean, slider?: boolean): boolean;
}

const componentUrl = new URL('../src/components/NumberControl.svelte', import.meta.url);
const ControlLogic = await clientScript<ControlScript>(
  componentUrl,
  `
  export function testRead() { return { value, sliderValue }; }
  export function testKey(key: string, shiftKey = false, slider = true) {
    let prevented = false;
    const event = { key, shiftKey, preventDefault() { prevented = true; } } as KeyboardEvent;
    if (slider) stepSlider(event);
    else stepValue(event);
    return prevented;
  }
`,
);

function phaseControl(value: string) {
  let component!: ControlScript;
  const stop = effect_root(() => {
    component = ControlLogic(undefined, {
      id: 'phase',
      label: 'Phase shift',
      value,
      slider: true,
      sliderMin: 0,
      sliderMax: 180,
      wrapPhase: true,
      step: 0.5,
      integer: false,
    });
  });
  flush();
  return {
    read: () => component.testRead(),
    key(key: string, shift = false, slider = true) {
      const prevented = component.testKey(key, shift, slider);
      flush();
      return prevented;
    },
    destroy: stop,
  };
}

test('phase slider keyboard wrapping keeps canonical decimal steps on either side of a cycle', () => {
  for (const [raw, key, expected] of [
    ['179.9', 'ArrowRight', '0.4'],
    ['180.1', 'ArrowRight', '0.6'],
    ['359.9', 'ArrowRight', '0.4'],
    ['-0.1', 'ArrowRight', '0.4'],
    ['0.1', 'ArrowLeft', '179.6'],
    ['-180.1', 'ArrowLeft', '179.4'],
  ]) {
    const control = phaseControl(raw!);
    try {
      assert.equal(control.read().value, raw, 'projection must not rewrite typed text');
      assert.equal(control.key(key!), true);
      assert.equal(control.read().value, expected, `${raw} / ${key}`);
      assert.equal(control.read().sliderValue, Number(expected));
    } finally {
      control.destroy();
    }
  }
});

test('phase projection preserves typed precision, subnormals and the core boundary side until interaction', () => {
  for (const raw of ['5e-324', '-5e-324', '-1e-320', '-1e-16', '179.99999999999997']) {
    const control = phaseControl(raw);
    try {
      assert.equal(control.read().value, raw);
      assert.equal(control.read().sliderValue, normalizePhase(Number(raw)), raw);
    } finally {
      control.destroy();
    }
  }
  for (const [raw, projected, stepped] of [
    ['45.123456789', 45.123456789, '45.623456789'],
    ['405.123456789', 45.123456789, '45.623456789'],
    ['000405.2500', 45.25, '45.75'],
  ] as const) {
    const control = phaseControl(raw);
    try {
      assert.equal(control.read().value, raw);
      assert.equal(control.read().sliderValue, projected);
      control.key('ArrowRight');
      assert.equal(control.read().value, stepped);
    } finally {
      control.destroy();
    }
  }
  const adjacent = phaseControl('180.00000000000003');
  try {
    assert.equal(adjacent.read().value, '180.00000000000003');
    assert.ok(adjacent.read().sliderValue > 0 && adjacent.read().sliderValue < 180);
  } finally {
    adjacent.destroy();
  }
});

test('phase keyboard modifiers, endpoint wrapping and unwrapped text-field editing remain consistent', () => {
  const control = phaseControl('179.9');
  try {
    control.key('ArrowRight', true);
    assert.equal(control.read().value, '4.9');
    control.key('PageDown');
    assert.equal(control.read().value, '179.9');
    control.key('Home');
    assert.equal(control.read().value, '0');
    control.key('ArrowLeft');
    assert.equal(control.read().value, '179.5');
    control.key('End');
    assert.equal(control.read().value, '0');
  } finally {
    control.destroy();
  }
  const field = phaseControl('359.9');
  try {
    field.key('ArrowUp', false, false);
    assert.equal(field.read().value, '360.4', 'the number field retains unwrapped phase units');
    assert.equal(field.read().sliderValue, 0.4);
  } finally {
    field.destroy();
  }
});

test('percentage controls describe the unit for both inputs without replacing their labels', async () => {
  const Control = await serverComponent(componentUrl);
  for (const [id, label] of [
    ['start', 'Start amplitude'],
    ['end', 'End amplitude'],
    ['noise', 'Noise amount'],
  ]) {
    const html = render(Control, {
      props: {
        id,
        label,
        value: '50',
        slider: true,
        integer: false,
        unit: '%',
        help: 'Existing help.',
        error: 'Existing error.',
      },
    }).body;
    const inputs = html.match(/<input\b[^>]*>/g)!;
    assert.equal(inputs.length, 2);
    for (const input of inputs) {
      const descriptionIds = input.match(/aria-describedby="([^"]+)"/)?.[1];
      assert.ok(descriptionIds);
      const descriptions = descriptionIds.split(' ');
      assert.deepEqual(descriptions, [`${id}-help`, `${id}-unit`, `${id}-error`]);
      for (const description of descriptions) assert.ok(html.includes(`id="${description}"`));
    }
    assert.ok(html.includes(`<label for="${id}" class="field-label" title="Existing help.">${label}</label>`));
    assert.ok(inputs[0]!.includes(`aria-label="${label} · slider"`));
    assert.ok(html.includes(`<span class="sr-only" id="${id}-unit">Unit: percent.</span>`));
    assert.ok(html.includes('<span class="number-unit" aria-hidden="true">%</span>'));
  }
  const plain = render(Control, { props: { id: 'count', label: 'Number of values', value: '256' } }).body;
  assert.equal(plain.includes('count-unit'), false, 'unitless controls need no dangling description');
});
