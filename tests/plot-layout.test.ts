import assert from 'node:assert/strict';
import test from 'node:test';
import { plotBounds, plotScale } from '../src/components/plot-layout';

test('main and compact charts preserve margins, endpoints and extreme signed values', () => {
  for (const compact of [false, true]) {
    const bounds = plotBounds(719, 223, compact);
    const { left, top, plotWidth, plotHeight } = bounds;
    assert.deepEqual([left, top, plotWidth, plotHeight], compact ? [5, 7, 709, 209] : [76, 15, 626, 179]);
    const limit = 1_999_998;
    const scale = plotScale(bounds, { bucketCount: 3, min: -limit, max: limit });
    assert.deepEqual([scale.x(0), scale.x(1), scale.x(2)], [left, left + plotWidth / 2, left + plotWidth]);
    assert.equal(scale.y(0), top + plotHeight / 2);
    assert.equal(scale.y(scale.yMax), top);
    assert.equal(scale.y(scale.yMin), top + plotHeight);
    assert.ok(scale.y(limit) > top && scale.y(limit) < scale.y(0));
    assert.ok(scale.y(-limit) < top + plotHeight && scale.y(-limit) > scale.y(0));
    assert.equal(scale.yMax, limit + 2 * limit * (compact ? 0.04 : 0.07));
  }
});

test('collapsed charts, a single value and flat negative signals retain finite scales', () => {
  for (const compact of [false, true]) {
    const bounds = plotBounds(0, 0, compact);
    const { left, top, plotWidth, plotHeight } = bounds;
    assert.deepEqual([plotWidth, plotHeight], [1, 1]);
    const empty = plotScale(bounds);
    assert.deepEqual([empty.originalMin, empty.originalMax], [0, 1]);
    assert.equal(empty.x(0), left + 0.5);
    for (const value of [-100, 0, 100]) {
      const scale = plotScale(bounds, { bucketCount: 1, min: value, max: value });
      const pad = value === 0 ? 1 : 8;
      assert.deepEqual([scale.originalMin, scale.originalMax], [value - pad, value + pad]);
      assert.equal(scale.x(0), left + 0.5);
      assert.equal(scale.y(value), top + 0.5);
    }
  }
});
