// Run with Node and tsx. The archived fingerprints include every Int32 array
// (little endian), the delta anchor and the complete binary export, in order.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { brotliCompressSync, brotliDecompressSync, constants } from 'node:zlib';
import { checkSamples } from './mixer-samples.mjs';
import { endianness } from 'node:os';
import { defaultSettings, patterns } from '../src/lib/core/index.ts';
import { EngineSession } from '../src/lib/engine-task.ts';

/** @satisfies {import('../src/lib/core').GeneratorSettings['mixMode'][]} */
const modes = ['minimum', 'maximum', 'average', 'add', 'subtract', 'multiply', 'crossfade'];
/** @satisfies {import('../src/lib/export').ExportSettings} */
const format = { format: 'binary', elementType: 'int32', numberBase: 'decimal' };
const littleEndian = endianness() === 'LE';
const size = 315;

function samples(hash, values) {
  assert.equal(values.length, size);
  const bytes = Buffer.from(values.buffer, values.byteOffset, values.byteLength);
  hash.update(littleEndian ? bytes : Buffer.from(bytes).swap32());
}

function* scenarios(i) {
  for (const delta of [false, true]) {
    for (const swap of [false, true]) {
      const base = { ...defaultSettings(), pointCount: size, minimum: -92, maximum: 111, mix: true, delta };
      const short = {
        ...base.pattern1,
        patternId: patterns[i].id,
        phaseShift: i % 2 ? 45 : 0,
        phases: 105,
        startPercent: 70.1,
        endPercent: 70.1,
      };
      const opposite = patterns.at(-1 - i);
      assert.ok(opposite);
      const long = {
        ...base.pattern2,
        patternId: opposite.id,
        endPercent: 23.5,
        randomize: i % 2 === 0,
        randomPercent: 25,
        seed: -12,
      };
      const pattern1 = swap ? long : short;
      const pattern2 = swap ? short : long;
      const updates = [
        { gainA: 100, gainB: 100, pattern1: short, pattern2: { ...short, phases: 420 } },
        { gainA: 23.125, gainB: 23.125, pattern1: short, pattern2: short },
        { gainA: 0, gainB: 0 },
        { gainA: 47.25, gainB: 0 },
        { gainA: 0, gainB: 82.125 },
        { gainA: 100, gainB: 0 },
        { gainA: 0, gainB: 100 },
        { gainA: 47.25, gainB: 82.125, crossfade: 0 },
        { gainA: 47.25, gainB: 82.125, crossfade: 100 },
        { gainA: 47.25, gainB: 82.125, crossfade: 31.2 },
        { gainA: 100, gainB: 100 },
      ];
      for (const mixMode of modes) {
        for (const step of updates) yield { ...base, mixMode, pattern1, pattern2, ...step };
      }
    }
  }
}

const print = process.argv.includes('--print');
const capture = process.argv.includes('--capture');
const cases = 13860;
const length = cases * 3 * size;
const archive = new URL('./mixer-samples-2.0.83.br', import.meta.url);
async function loadSamples() {
  const data = brotliDecompressSync(await readFile(archive), { maxOutputLength: length });
  assert.equal(data.byteLength, length);
  return new Int8Array(data.buffer, data.byteOffset, data.byteLength);
}
const captured = capture ? new Int8Array(length) : null;
const rows = captured ?? (print ? null : await loadSamples());
const session = new EngineSession();
const fingerprints = {};
let checked = 0;
const anchor = Buffer.alloc(4);
for (const [i, pattern] of patterns.entries()) {
  const hash = createHash('sha256');
  for (const input of scenarios(i)) {
    const { generation, exported } = session.run(input, format);
    if (captured) {
      const start = checked * 3 * size;
      captured.set(generation.pattern1Values, start);
      captured.set(generation.pattern2Values, start + size);
      captured.set(generation.absoluteValues, start + 2 * size);
    }
    if (!print) checkSamples(rows, checked, input, generation, exported.bytes);
    anchor.writeInt32LE(generation.startValue);
    hash.update(anchor);
    samples(hash, generation.pattern1Values);
    samples(hash, generation.pattern2Values);
    samples(hash, generation.absoluteValues);
    samples(hash, generation.values);
    assert.equal(exported.bytes.byteLength, size * 4);
    hash.update(exported.bytes);
    checked++;
  }
  fingerprints[pattern.id] = hash.digest('hex');
}
assert.equal(checked, cases);
assert.equal(Object.keys(fingerprints).length, 45);
if (print) {
  console.log(JSON.stringify(fingerprints, null, 2));
} else {
  const file = new URL('./mixer-reference-2.0.83.json', import.meta.url);
  const reference = JSON.parse(await readFile(file, 'utf8'));
  assert.deepEqual(Object.keys(fingerprints), Object.keys(reference));
  for (const id of Object.keys(reference)) {
    assert.equal(fingerprints[id], reference[id], 'Mixer output differs from v2.0.83 for ' + id);
  }
  if (captured) {
    // Never refresh the archive unless all original SHA-256 fingerprints agree.
    const data = brotliCompressSync(captured, { params: { [constants.BROTLI_PARAM_QUALITY]: 6 } });
    await writeFile(archive, data, { flag: 'wx' });
  }
  console.log('Matched ' + checked + ' cached calculations and complete Int32 exports against v2.0.83.');
}
