import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { Session } from 'node:inspector/promises';
import { prepareEngineResponse } from '../src/lib/engine-transport.ts';
import { median } from './browser-helpers.mjs';
import { signedFixtures } from './signed-fixtures.mjs';

// Profile the worker computation and reply preparation in Node. Browser
// scheduling, main-thread validation, file reads and hashing stay outside.
const expected = JSON.parse(await readFile(new URL('./export-digests-2.0.98.json', import.meta.url), 'utf8'));
const profiler = new Session();

function warm(fixture) {
  const { session, settings, options, key } = fixture;
  const preview = session.run(settings, options, true);
  assert.ok(preview.deferred);
  const state = prepareEngineResponse(1, preview).state;
  const full = session.run(settings, options);
  assert.equal(createHash('sha256').update(full.exported.bytes).digest('hex'), expected[key], key);
  return { ...fixture, state, times: [] };
}

function selfSamples(profile) {
  const counts = new Map();
  for (const { callFrame, hitCount } of profile.nodes) {
    if (!hitCount) continue;
    const name = callFrame.functionName || '(anonymous)';
    counts.set(name, (counts.get(name) ?? 0) + hitCount);
  }
  return [...counts]
    .sort((a, b) => b[1] - a[1])
    .map(([name, samples]) => ({
      name,
      samples,
      percent: Math.round((1000 * samples) / profile.samples.length) / 10,
    }));
}

async function measure(base) {
  const batch = [...signedFixtures()].filter(f => f.options.numberBase === base).map(warm);
  assert.equal(batch.length, 25);
  await profiler.post('Profiler.start');
  for (let round = 0; round < 5; round++) {
    for (const { session, settings, options, state, times } of batch) {
      session.run(settings, options, true);
      const start = performance.now();
      const full = session.run(settings, options);
      const { response } = prepareEngineResponse(round + 2, full, state);
      times.push(performance.now() - start);
      assert.equal(response.snapshot.generation, null);
    }
  }
  const { profile } = await profiler.post('Profiler.stop');
  const files = Object.fromEntries(
    batch.map(({ key, times }) => [key, { medianMs: median(times), samplesMs: times }]),
  );
  const functions = selfSamples(profile);
  console.log(base, functions.slice(0, 5));
  return { files, functions };
}

profiler.connect();
try {
  await profiler.post('Profiler.enable');
  await profiler.post('Profiler.setSamplingInterval', { interval: 250 });
  const result = { node: process.version, decimal: await measure('decimal'), hex: await measure('hex') };
  await mkdir('coverage', { recursive: true });
  await writeFile('coverage/worker-profile.json', JSON.stringify(result, null, 2) + '\n');
} finally {
  profiler.disconnect();
}
