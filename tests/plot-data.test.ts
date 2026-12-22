import assert from 'node:assert/strict';
import test from 'node:test';
import { summarize } from '../src/components/plot-data';
import { plotIndex } from '../src/lib/sample-extrema';

test('indexed plots match a full scan including block boundaries, spikes and incomplete tails', () => {
  for (const length of [127, 128, 129, 16383, 16384, 16385, 65537, 999999]) {
    const source = Int32Array.from({ length }, (_, i) => Math.imul(i, 2654435761) >> 3);
    for (const i of [0, 127, 128, 255, 16383, 16384, length - 1]) {
      if (i < length) source[i] = i % 2 ? -2147483648 : 2147483647;
    }
    for (const width of [1, 122, 127, 128, 129, 264, 626, 1920, 8192]) {
      const count = Math.min(length, width);
      const data = summarize(source, count);
      let low = Infinity,
        high = -Infinity;
      const expected = [];
      for (let k = 0; k < count; k++) {
        const start = Math.floor((k * length) / count),
          end = Math.floor(((k + 1) * length) / count);
        let min = Infinity,
          max = -Infinity;
        for (let i = start; i < end; i++) {
          min = Math.min(min, source[i]!);
          max = Math.max(max, source[i]!);
        }
        low = Math.min(low, min);
        high = Math.max(high, max);
        expected.push({ first: source[start], last: source[end - 1], min, max });
      }
      assert.equal(data.min, low);
      assert.equal(data.max, high);
      assert.deepEqual(data.buckets, expected, `${length} samples at ${count} columns`);
    }
  }
});

test('one bounded index per immutable view is shared across resolutions', () => {
  const samples = new Int32Array(999999);
  const a = samples.subarray(0, 16384),
    b = samples.subarray(1, 16385);
  a[0] = -12;
  assert.equal(plotIndex(a.subarray(1), 1), undefined);
  assert.equal(plotIndex(a, 129), undefined);
  assert.equal(plotIndex(samples, 626)?.byteLength, 62496);
  const index = plotIndex(a, 128);
  assert.ok(index);
  assert.equal(index, plotIndex(a, 37));
  assert.notEqual(index, plotIndex(b, 37));
  assert.equal(summarize(a, 37).min, -12);
  assert.equal(summarize(b, 37).min, 0);
});
