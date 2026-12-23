import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultSettings } from '../src/lib/core';
import { EngineSession } from '../src/lib/engine-task';
import { prepareEngineResponse } from '../src/lib/engine-transport';
import { checkDelivery, readDelivery } from '../src/lib/engine-validation';
import { generationIdentity } from '../src/lib/generation-identity';
import { indexedBlocks, plotIndex } from '../src/lib/sample-extrema';
import { summarize } from '../src/components/plot-data';

const settings = { ...defaultSettings(), pointCount: 32_769, delta: true, mix: true, mixMode: 'add' as const };
const format = { format: 'binary', numberBase: 'decimal', elementType: 'int32' } as const;
const expected = { settings, format, identity: generationIdentity(settings), previewOnly: true };

test('range and delta checks reject corruption across block boundaries, including the final sample', () => {
  const { response } = prepareEngineResponse(1, new EngineSession().run(settings, format, true));
  const checks = checkDelivery(response, expected);
  assert.equal(checks.next().done, false);
  for (const key of ['pattern1Values', 'pattern2Values', 'absoluteValues', 'values'] as const) {
    for (const i of [127, 128, 129, 16383, 16384, 16385, 32768]) {
      const copy = structuredClone(response);
      copy.snapshot.generation![key][i] = 0x7fffffff;
      assert.throws(() => readDelivery(copy, expected), /Inconsistent generation/);
    }
  }
  readDelivery(response, expected);
});

test('only accepted deliveries expose complete, reusable plot indexes', () => {
  const session = new EngineSession();
  const first = prepareEngineResponse(1, session.run(settings, format, true));
  const { response } = first;
  const { pattern1Values, pattern2Values, values, absoluteValues } = response.snapshot.generation!;
  const visible = [pattern1Values, pattern2Values, values, absoluteValues];
  const checks = checkDelivery(response, expected);
  for (let i = 0; i < 4; i++) assert.equal(checks.next().done, false);
  for (const view of visible) assert.equal(indexedBlocks(view), undefined);
  assert.throws(() => checks.throw(new Error('Cancelled')), /Cancelled/);
  const preview = response.snapshot.previewText;
  response.snapshot.previewText = '';
  assert.throws(() => readDelivery(response, expected), /Invalid export preview/);
  for (const view of visible) assert.equal(indexedBlocks(view), undefined);
  response.snapshot.previewText = preview;
  const { delivery } = readDelivery(response, expected);
  for (const view of visible) {
    const blocks = indexedBlocks(view);
    assert.ok(blocks);
    assert.equal(blocks, plotIndex(view, 100));
    assert.equal(blocks.length, 512);
    for (let i = 0; i < blocks.length; i += 2) {
      const group = view.subarray(i * 64, i * 64 + 128);
      assert.equal(blocks[i], Math.min(...group));
      assert.equal(blocks[i + 1], Math.max(...group));
    }
  }
  const before = visible.map(indexedBlocks);
  const full = prepareEngineResponse(2, session.run(settings, format), first.state);
  readDelivery(full.response, { ...expected, previewOnly: false }, delivery);
  visible.forEach((v, i) => assert.equal(indexedBlocks(v), before[i]));
});

test('a fresh delta mix retains its validated absolute index through the first switch and back', () => {
  const session = new EngineSession();
  const first = prepareEngineResponse(1, session.run(settings, format, true));
  const { delivery } = readDelivery(first.response, expected);
  const absolute = delivery.generation.absoluteValues;
  const blocks = indexedBlocks(absolute);
  assert.ok(blocks);
  assert.notEqual(absolute, delivery.generation.values);
  const input = { ...settings, delta: false };
  const second = prepareEngineResponse(2, session.run(input, format, true), first.state);
  assert.equal(second.response.patch?.valuesFromAbsolute, true);
  assert.ok(second.transfer.every(buffer => !buffer.byteLength));
  const next = readDelivery(
    second.response,
    { ...expected, settings: input, identity: generationIdentity(input) },
    delivery,
  ).delivery;
  assert.equal(next.generation.values, absolute);
  assert.equal(plotIndex(next.generation.values, 122), blocks);
  const third = prepareEngineResponse(3, session.run(settings, format, true), second.state);
  const again = readDelivery(third.response, expected, next).delivery;
  assert.equal(indexedBlocks(again.generation.absoluteValues), blocks);
  assert.deepEqual(again.generation.values, delivery.generation.values);
});

test('a maximum delta mix has a bounded absolute index before its first draw at any width', () => {
  const session = new EngineSession();
  const input = { ...settings, pointCount: 999999 };
  const expectedFor = (s: typeof input) => ({ ...expected, settings: s, identity: generationIdentity(s) });
  const first = prepareEngineResponse(1, session.run(input, format, true));
  const { delivery } = readDelivery(
    structuredClone(first.response, { transfer: first.transfer }),
    expectedFor(input),
  );
  const { pattern1Values, pattern2Values, absoluteValues, values } = delivery.generation;
  const distinct = new Set([pattern1Values, pattern2Values, absoluteValues, values]);
  assert.equal(distinct.size, 4);
  for (const view of distinct) assert.equal(indexedBlocks(view)?.byteLength, 62496);
  const index = indexedBlocks(absoluteValues);
  const absolute = { ...input, delta: false };
  const second = prepareEngineResponse(2, session.run(absolute, format, true), first.state);
  const result = readDelivery(
    structuredClone(second.response, { transfer: second.transfer }),
    expectedFor(absolute),
    delivery,
  );
  const source = result.delivery.generation.values;
  assert.equal(source, absoluteValues);
  for (const width of [626, 122, 264, 1920]) {
    const data = summarize(source, width);
    assert.equal(indexedBlocks(source), index);
    assert.equal(data.min, result.delivery.min);
    assert.equal(data.max, result.delivery.max);
  }
});

test('a late selection mismatch in a separate buffer fails even for an in-range sample', () => {
  const input = { ...settings, mix: false };
  const { response } = prepareEngineResponse(1, new EngineSession().run(input, format, true));
  const generation = response.snapshot.generation!;
  const selected = generation.pattern1Values.slice();
  generation.pattern1Values = selected;
  const request = { ...expected, settings: input, identity: generationIdentity(input) };
  readDelivery(response, request);
  selected[32768] = selected[32768] === 0 ? 1 : 0;
  assert.throws(() => readDelivery(response, request), /Inconsistent generation/);
});

test('binary checks pause even with a cached waveform and cover the last byte for every width', () => {
  const input = { ...settings, mix: false, delta: false };
  for (const [elementType, width] of [
    ['uint8', 1],
    ['uint16', 2],
    ['int32', 4],
  ] as const) {
    const options = { ...format, elementType };
    const request = { settings: input, format: options, identity: generationIdentity(input), previewOnly: true };
    const session = new EngineSession();
    const initial = prepareEngineResponse(1, session.run(input, options, true));
    const { delivery } = readDelivery(initial.response, request);
    const { response } = prepareEngineResponse(2, session.run(input, options), initial.state);
    assert.equal(response.snapshot.generation, null);
    const full = { ...request, previewOnly: false };
    assert.equal(checkDelivery(response, full, delivery).next().done, false);
    const bytes = response.snapshot.exported.bytes;
    for (const i of [16384 * width - 1, 16384 * width, bytes.length - 1]) {
      const old = bytes[i]!;
      bytes[i] = old ^ 1;
      assert.throws(() => readDelivery(response, full, delivery), /Binary data/);
      bytes[i] = old;
    }
    assert.equal(readDelivery(response, full, delivery).delivery, delivery);
  }
});
