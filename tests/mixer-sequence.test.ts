import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultSettings, generate, patterns } from '../src/lib/core';
import { mixModes, type MixerSettings } from '../src/lib/core/mixer';
import { EngineSession } from '../src/lib/engine-task';
import { generationIdentity } from '../src/lib/generation-identity';
import { prepareEngineResponse, type GenerationTransferState } from '../src/lib/engine-transport';
import { readDelivery, type Delivery } from '../src/lib/engine-validation';
import { createRequest } from '../src/components/result-state';
import { defaultExportSettings, exportData } from '../src/lib/export';

test('2,048 successive edits preserve fresh waveforms, previews and complete files after real buffer transfers', () => {
  const session = new EngineSession();
  const modes = Object.keys(mixModes) as MixerSettings['mixMode'][];
  let delivered: Delivery | undefined;
  let previous: GenerationTransferState | undefined;
  let id = 0;
  const settings = {
    ...defaultSettings(),
    pointCount: 97,
    minimum: -91,
    maximum: 112,
    gainA: 100,
    gainB: 100,
    crossfade: 50,
  };
  for (let index = 0; index < 2048; index++) {
    const block = Math.floor(index / 16);
    switch (index % 16) {
      case 0:
        settings.mix = true;
        settings.mixMode = 'crossfade';
        settings.gainA = settings.gainB = 100;
        settings.crossfade = 32.4;
        break;
      case 1:
        settings.crossfade = 0;
        break;
      case 2:
        settings.gainB = 37.2;
        break;
      case 3:
        settings.crossfade = 36.8;
        break;
      case 4:
        settings.gainB = 100;
        settings.crossfade = 100;
        break;
      case 5:
        settings.pattern1 = { ...settings.pattern2 };
        break;
      case 6:
        settings.crossfade = 50;
        break;
      case 7:
        settings.mixMode = modes[block % modes.length]!;
        break;
      case 8:
        settings.delta = !settings.delta;
        break;
      case 9:
        settings.pattern2 = {
          ...settings.pattern2,
          patternId: patterns[block % patterns.length]!.id,
          seed: block,
          randomize: !!(block % 2),
          randomPercent: 37,
          phaseShift: block - 90,
        };
        break;
      case 10:
        settings.mixMode = 'multiply';
        settings.gainA = 0;
        break;
      case 11:
        settings.gainB = 33.3;
        break;
      case 12:
        settings.gainA = 62.1;
        break;
      case 13:
        settings.mix = false;
        settings.activePattern = block % 2;
        break;
      case 14:
        settings.pattern1.phases += settings.pointCount;
        break;
      case 15:
        settings.pointCount = [1, 97, 128, 259][block % 4]!;
        break;
    }
    const format = {
      ...defaultExportSettings(),
      format: block % 3 === 0 ? ('csv' as const) : ('binary' as const),
      elementType: 'int32' as const,
    };
    const task = createRequest(settings, format);
    const reference = generate(settings);
    const file = exportData(reference.values, format);
    for (const previewOnly of [true, false]) {
      const response = prepareEngineResponse(++id, session.run(task.settings, format, previewOnly), previous);
      const data = structuredClone(response.response, { transfer: response.transfer });
      const result = readDelivery(
        data,
        { identity: generationIdentity(task.settings), settings: task.settings, format, previewOnly },
        delivered,
      );
      const label = 'edit ' + index + ' ' + settings.mixMode;
      assert.deepEqual(result.snapshot.generation, reference, label);
      assert.equal(result.snapshot.previewText, file.text, label);
      if (!result.snapshot.deferred) assert.deepEqual(result.snapshot.exported.bytes, file.bytes, label);
      previous = response.state;
      delivered = result.delivery;
    }
  }
});
