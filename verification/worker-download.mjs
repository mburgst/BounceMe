// Run the actual application worker in a dedicated thread. Only the Web Worker
// message interface is adapted to Node. The source bytes cross a transfer boundary.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { tsImport } from 'tsx/esm/api';
import { defaultSettings } from '../src/lib/core/types.ts';
import { exportData, TableEncoder } from '../src/lib/export/index.ts';

if (!isMainThread) {
  const port = parentPort;
  assert.ok(port);
  const scope = {
    postMessage: (data, buffers) => port.postMessage(data, buffers),
    /** @type {((event: {data: import('../src/lib/engine-protocol').WorkerInput}) => void) | undefined} */
    onmessage: undefined,
  };
  Object.defineProperty(globalThis, 'self', { value: scope, configurable: true });
  await tsImport('../src/lib/engine.worker.ts', import.meta.url);
  assert.ok(scope.onmessage);
  scope.onmessage({ data: workerData });
}

export const workerCount = 8209;
export const workerValues = Array.from({ length: workerCount }, (_, i) =>
  i < Math.ceil(workerCount / 2) ? 999999 : -999999,
);

async function squareDownload(exportSettings) {
  const settings = { ...defaultSettings(), pointCount: workerCount, minimum: -999999, maximum: 999999 };
  settings.pattern1.patternId = 'Square';
  const thread = new Worker(new URL(import.meta.url), { workerData: { id: 1, settings, exportSettings } });
  try {
    const [reply] = await once(thread, 'message', { signal: AbortSignal.timeout(60000) });
    assert.equal(reply.ok, true, reply.error);
    assert.equal(reply.snapshot.deferred, false);
    assert.deepEqual(Array.from(reply.snapshot.generation.values), workerValues);
    return reply.snapshot.exported.bytes;
  } finally {
    await thread.terminate();
  }
}

// Boundary fixtures include signed Int32 extremes beyond the UI's input range.
// Use the worker's encoder for those and an actual message for the square wave.
export async function compilerSource(values, options) {
  const bytes =
    values === workerValues
      ? await squareDownload(options)
      : new TableEncoder().encode(Int32Array.from(values), options).exported.bytes;
  const direct = exportData(values, options);
  assert.ok(Buffer.from(bytes).equals(direct.bytes), 'Worker and API output differ for ' + options.format);
  return { bytes, text: new TextDecoder('utf-8', { fatal: true }).decode(bytes) };
}
