import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultSettings, generate, type GeneratorSettings } from '../src/lib/core';
import { mixModes } from '../src/lib/core/mixer';
import { EngineSession } from '../src/lib/engine-task';
import { generationIdentity } from '../src/lib/generation-identity';
import { prepareEngineResponse, type GenerationTransferState } from '../src/lib/engine-transport';
import { readDelivery, type Delivery } from '../src/lib/engine-validation';
import { createRequest } from '../src/components/result-state';

const format = { format: 'binary', numberBase: 'decimal', elementType: 'auto' } as const;

function sequence() {
  const session = new EngineSession();
  let state: GenerationTransferState | undefined;
  let previous: Delivery | undefined;
  let id = 0;
  return (input: GeneratorSettings) => {
    const { settings } = createRequest(input, format);
    const result = session.run(settings, format, true);
    const packet = prepareEngineResponse(++id, result, state);
    const size = packet.transfer.slice(0, -1).reduce((sum, array) => sum + array.byteLength, 0);
    const response = structuredClone(packet.response, { transfer: packet.transfer });
    const { delivery } = readDelivery(
      response,
      { settings, identity: generationIdentity(settings), format, previewOnly: true },
      previous,
    );
    assert.deepEqual(delivery.generation, generate(input));
    previous = delivery;
    state = packet.state;
    return { size, ...delivery.generation };
  };
}

test('changing a silent channel transfers only its preview, then restoring gain uses its latest samples', () => {
  for (const mixMode of Object.keys(mixModes) as (keyof typeof mixModes)[]) {
    for (const delta of [false, true])
      for (const channel of ['pattern1', 'pattern2'] as const) {
        const gain = channel === 'pattern1' ? 'gainA' : 'gainB';
        const settings = {
          ...defaultSettings(),
          mix: true,
          mixMode,
          delta,
          pointCount: 521,
          minimum: -94,
          maximum: 101,
          gainA: 72.4,
          gainB: 32.7,
          crossfade: 36.4,
          [gain]: 0,
        };
        const change = sequence();
        const before = change(settings);
        const edited = {
          ...settings,
          [channel]: { ...settings[channel], randomize: true, seed: 42, randomPercent: 67, phaseShift: 45 },
        };
        const next = change(edited);
        assert.equal(next.size, settings.pointCount * 4, mixMode);
        assert.equal(next.absoluteValues, before.absoluteValues);
        assert.equal(next.values, before.values);
        change({ ...edited, [gain]: 72.9 });
      }
  }
});

test('both previews may change together at zero output, but changes to range and length still invalidate it', () => {
  const send = sequence();
  const settings = { ...defaultSettings(), mix: true, gainA: 0, gainB: 0, delta: true };
  const start = send(settings);
  settings.pattern1.phaseShift = 83;
  settings.pattern2.invert = true;
  const edited = send(settings);
  assert.equal(edited.values, start.values);
  assert.equal(edited.size, 2 * settings.pointCount * 4);
  settings.maximum = 128;
  assert.equal(send(settings).values[0], 64);
  settings.pointCount = 514;
  assert.equal(send(settings).values.length, 514);
  settings.gainB = 79;
  send(settings);
});

test('a reduced-level crossfade stop keeps its output when only the unused input changes', () => {
  for (const crossfade of [0, 100]) {
    const send = sequence();
    const settings = {
      ...defaultSettings(),
      mix: true,
      mixMode: 'crossfade' as const,
      crossfade,
      gainA: 30,
      gainB: 53,
      delta: true,
    };
    const initial = send(settings);
    settings[crossfade ? 'pattern1' : 'pattern2'].phaseShift = 30;
    assert.equal(send(settings).values, initial.values);
    send({ ...settings, crossfade: 75 });
  }
});
