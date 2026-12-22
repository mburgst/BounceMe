import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultSettings, generate } from '../src/lib/core';
import { EngineSession } from '../src/lib/engine-task';
import { generationIdentity } from '../src/lib/generation-identity';
import { prepareEngineResponse, type GenerationTransferState } from '../src/lib/engine-transport';
import { readDelivery, type Delivery } from '../src/lib/engine-validation';
import { createRequest } from '../src/components/result-state';
import { ExportHistory } from '../src/components/export-history';

const format = { format: 'binary', elementType: 'auto', numberBase: 'decimal' } as const;

test('identical unblended channels share one preview and one transfer at maximum size', () => {
  const settings = { ...defaultSettings(), pointCount: 999999 };
  settings.pattern2 = { ...settings.pattern1 };
  const snapshot = new EngineSession().run(settings, format, true);
  const wave = snapshot.generation;
  assert.equal(wave.pattern1Values, wave.pattern2Values);
  assert.equal(wave.values, wave.pattern2Values);
  const packet = prepareEngineResponse(1, snapshot);
  assert.equal(
    packet.transfer.reduce((sum, b) => sum + b.byteLength, 0),
    3999996,
  );
  const result = generate(settings);
  assert.notEqual(result.pattern1Values, result.pattern2Values);
  assert.deepEqual(result, wave);
});

test('joining an existing channel reuses its received preview and rejects a mismatched reference', () => {
  for (const activePattern of [0, 1])
    for (const delta of [false, true]) {
      const session = new EngineSession();
      const settings = { ...defaultSettings(), activePattern, delta, pointCount: 403 };
      const original = { ...settings.pattern1, randomize: true, randomPercent: 24, seed: -18 };
      const different = { ...original, phaseShift: 45 };
      const left = activePattern === 0 ? 'pattern1' : 'pattern2';
      const right = activePattern === 0 ? 'pattern2' : 'pattern1';
      settings[left] = original;
      let previous: Delivery | undefined;
      let worker: GenerationTransferState | undefined;
      for (const [index, other] of [different, original, different, original].entries()) {
        settings[right] = { ...other, phases: other.phases + settings.pointCount };
        const snapshot = session.run(settings, format, true);
        const packet = prepareEngineResponse(index + 1, snapshot, worker);
        const reply = structuredClone(packet.response, { transfer: packet.transfer });
        const expected = { settings, identity: generationIdentity(settings), format, previewOnly: true };
        if (other === original) {
          assert.equal(packet.transfer.length, 1);
          assert.equal(reply.snapshot.exported.bytes.length, 0);
          const invalid = structuredClone(reply);
          invalid.patch!.sharedPreview = activePattern === 0 ? 'pattern2Values' : 'pattern1Values';
          assert.throws(() => readDelivery(invalid, expected, previous), /shared preview/);
        }
        const { delivery } = readDelivery(reply, expected, previous);
        assert.deepEqual(delivery.generation, generate(settings));
        assert.equal(
          delivery.generation.pattern1Values === delivery.generation.pattern2Values,
          other === original,
        );
        previous = delivery;
        worker = packet.state;
      }
    }
});

test('binary history ignores the text base without losing the selected base or conflating widths', () => {
  const settings = { ...defaultSettings(), pointCount: 257 };
  const history = new ExportHistory();
  const first = createRequest(settings, format);
  const hex = createRequest(settings, { ...format, numberBase: 'hex' });
  assert.equal(first.requestKey, hex.requestKey);
  assert.equal(hex.format.numberBase, 'hex');
  assert.notEqual(first.requestKey, createRequest(settings, { ...format, elementType: 'int32' }).requestKey);
  assert.notEqual(
    createRequest(settings, { ...format, format: 'csv' }).requestKey,
    createRequest(settings, { ...hex.format, format: 'csv' }).requestKey,
  );
  const full = new EngineSession().run(settings, format);
  history.select(first.generationKey, first.requestKey);
  history.remember(first.requestKey, full);
  assert.equal(history.select(hex.generationKey, hex.requestKey)?.exported.bytes, full.exported.bytes);
});
