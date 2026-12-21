import assert from 'node:assert/strict';
import test from 'node:test';
import { render } from 'svelte/server';
import { createForm } from '../src/components/form-state';
import { mixModes, type MixerSettings } from '../src/lib/core/mixer';
import { serverComponent } from './svelte-harness';

const Mixer = await serverComponent(new URL('../src/components/Mixer.svelte', import.meta.url));
const OutputPanel = await serverComponent(new URL('../src/components/OutputPanel.svelte', import.meta.url));

test('the mixer initially exposes just its collapsed toggle', () => {
  const { body } = render(Mixer, { props: { form: createForm(), pending: false } });
  assert.match(body, /aria-pressed="false"/);
  assert.match(body, /aria-expanded="false"/);
  assert.doesNotMatch(body, /<select|type="range"|<canvas/);
});

for (const [mode, name] of Object.entries(mixModes)) {
  test(`the ${name} mixer labels its controls and delta chart`, () => {
    const form = {
      ...createForm(),
      mix: true,
      delta: true,
      mixMode: mode as MixerSettings['mixMode'],
      gainA: 73.5,
      gainB: 90,
      crossfade: 35.5,
    };
    const { body } = render(Mixer, { props: { form, pending: false, output: new Int32Array([0, 5, -2]) } });
    assert.match(body, /aria-pressed="true"/);
    assert.match(body, /aria-expanded="true"/);
    const text = body
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    assert.ok(text.startsWith(`Mixer ${name} `), text);
    assert.match(body, /aria-valuetext="73.5%"/);
    assert.match(body, /aria-valuetext="90%"/);
    assert.equal(body.includes('id="mix-crossfade"'), mode === 'crossfade');
    if (mode === 'crossfade') assert.match(body, /aria-valuetext="A 64.5% · B 35.5%"/);
    assert.match(body, /Mixer output, 3 values/);
    assert.match(body, /Delta output/);
  });
}

test('the pending mixed output clears the old sample count', () => {
  const { body } = render(Mixer, { props: { form: { ...createForm(), mix: true }, pending: true } });
  assert.match(body, /plot-pending/);
  assert.match(body, /Mixer output: no valid data yet/);
  assert.match(body, /Mixed output/);
});

test('the empty waveform explains which errors can be retried', () => {
  for (const canRetry of [false, true]) {
    const props = {
      result: null,
      delta: false,
      outputName: 'A',
      waveformPending: false,
      errorMessage: 'Failed',
      canRetry,
    };
    const { body } = render(OutputPanel, { props });
    assert.match(body, canRetry ? /Retry the calculation/ : /Enter valid settings/);
    assert.match(body, /aria-busy="false"/);
    assert.match(body, /Output waveform: no valid data yet/);
  }
});
