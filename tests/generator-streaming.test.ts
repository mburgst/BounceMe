import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { generate, type GenerationResult, type GeneratorSettings } from '../src/lib/core';

interface GoldenCase {
  name: string;
  settings: GeneratorSettings;
  sha256: string;
}
const fixture = JSON.parse(
  readFileSync(new URL('./reference/generator-streaming-reference.json', import.meta.url), 'utf8'),
) as { sourceVersion: string; sourceCommit: string; cases: GoldenCase[] };

function digest(result: GenerationResult): string {
  const hash = createHash('sha256');
  const buffer = Buffer.allocUnsafe(4096);
  for (const values of [result.values, result.absoluteValues, result.pattern1Values, result.pattern2Values]) {
    for (let start = 0; start < values.length; start += 1024) {
      const count = Math.min(1024, values.length - start);
      for (let offset = 0; offset < count; offset++) buffer.writeInt32LE(values[start + offset]!, offset * 4);
      hash.update(buffer.subarray(0, count * 4));
    }
  }
  return hash.digest('hex');
}

test('streaming generation matches every pre-refactor output across 181 deterministic scenarios', () => {
  assert.equal(fixture.sourceVersion, '2.0.2');
  assert.equal(fixture.cases.length, 181);
  for (const item of fixture.cases) {
    const result = generate(item.settings);
    assert.equal(digest(result), item.sha256, item.name);
    assert.equal(result.startValue, result.absoluteValues[0], item.name);
    assert.equal(result.values.length, item.settings.pointCount, item.name);
  }
});
