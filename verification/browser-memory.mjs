import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { download } from './browser-exports.mjs';

// Use a second DevTools session on the dedicated worker. Its V8 heap is separate from the page.
export async function workerSession(page, cdp) {
  const url = page.workers()[0]?.url();
  const { targetInfos } = await cdp.send('Target.getTargets');
  const target = targetInfos.find(t => t.type === 'worker' && t.url === url);
  assert.ok(target, 'Missing dedicated calculation worker');
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: target.targetId, flatten: false });
  let id = 0;
  return async method => {
    const current = ++id;
    return new Promise((resolve, reject) => {
      function finish(error, result) {
        clearTimeout(timeout);
        cdp.off('Target.receivedMessageFromTarget', receive);
        if (error) reject(error);
        else resolve(result);
      }
      function receive(event) {
        if (event.sessionId !== sessionId) return;
        const reply = JSON.parse(event.message);
        if (reply.id === current) finish(reply.error && new Error(reply.error.message), reply.result);
      }
      const timeout = setTimeout(() => finish(new Error(`Worker measurement timed out: ${method}`)), 15000);
      cdp.on('Target.receivedMessageFromTarget', receive);
      cdp
        .send('Target.sendMessageToTarget', { sessionId, message: JSON.stringify({ id: current, method }) })
        .catch(finish);
    });
  };
}

export async function memory(send, collect = true) {
  if (collect) await send('HeapProfiler.collectGarbage');
  const { usedSize, backingStorageSize } = await send('Runtime.getHeapUsage');
  assert.ok(usedSize > 0 && backingStorageSize >= 0);
  return { usedSize, backingStorageSize, total: usedSize + backingStorageSize };
}

/** Alternate uncached source files with a small binary file and an immediate cache hit.
 * Compare post-GC memory at identical points, after a warm-up cycle. */
export async function measureDownloads(page) {
  const cdp = await page.context().newCDPSession(page);
  try {
    const worker = await workerSession(page, cdp);
    const ready = page.locator('.live-status', { hasText: 'Ready' });
    const format = page.locator('#export-format');
    const requests = () => page.evaluate(() => window.workerRequests);
    const hashes = new Map();
    const samples = [];
    let cacheHits = 0;
    let fullExports = 0;
    await format.selectOption('c');
    await ready.waitFor();
    await page.locator('#number-base').selectOption('hex');
    await ready.waitFor();
    for (let i = 0; i < 5; i++) {
      for (const name of ['c', 'binary']) {
        await format.selectOption(name);
        await ready.waitFor();
        const before = await requests();
        const bytes = await download(page, 'memory ' + name);
        const hash = createHash('sha256').update(bytes).digest('hex');
        if (!hashes.has(name)) hashes.set(name, hash);
        assert.equal(hash, hashes.get(name), 'Repeated download changed');
        if (name === 'c') {
          assert.ok(bytes.length > 4 * 1024 * 1024);
          assert.equal(await requests(), before + 1, 'Expected a complete uncached file');
          fullExports++;
        } else {
          assert.equal(bytes.length, 999999);
          assert.equal(await requests(), before + Number(i === 0), 'Unexpected binary materialization');
          if (i) cacheHits++;
          const again = await download(page, 'repeat binary');
          assert.ok(again.equals(bytes));
          assert.equal(await requests(), before + Number(i === 0), 'Repeated download triggered worker traffic');
          cacheHits++;
        }
      }
      // The application revokes each Blob URL after one second.
      await page.waitForTimeout(1100);
      samples.push({
        worker: (await memory(worker)).total,
        renderer: (await memory(method => cdp.send(method))).total,
      });
    }
    return { fullExports, cacheHits, samples };
  } finally {
    await cdp.detach();
  }
}

export async function measureRetained(page) {
  const cdp = await page.context().newCDPSession(page);
  try {
    const worker = await workerSession(page, cdp);
    const delta = page.getByRole('checkbox', { name: /Delta values/ });
    const samples = [];
    for (let i = 0; i <= 120; i++) {
      if (i) {
        await delta.click();
        await page.locator('.live-status', { hasText: 'Ready' }).waitFor();
      }
      if (i % 20 === 0) {
        const thread = await memory(worker);
        const renderer = await memory(method => cdp.send(method));
        samples.push({ switches: i, ...renderer, worker: thread });
      }
    }
    const last = samples.at(-1),
      first = samples[0];
    return { samples, growth: last.total - first.total, workerGrowth: last.worker.total - first.worker.total };
  } finally {
    await cdp.detach();
  }
}

/** Sample during a separate workload. Do not pause the timed benchmark for GC or profiling. */
export async function measureMixerMemory(page) {
  const cdp = await page.context().newCDPSession(page);
  try {
    const worker = await workerSession(page, cdp);
    const renderer = method => cdp.send(method);
    async function read(collect) {
      const [thread, view] = await Promise.all([memory(worker, collect), memory(renderer, collect)]);
      return { worker: thread.total, renderer: view.total };
    }
    const before = await read(true);
    const peak = { ...before };
    let samples = 0;
    async function observe() {
      const now = await read(false);
      samples++;
      for (const field of ['worker', 'renderer']) peak[field] = Math.max(peak[field], now[field]);
    }
    const toggle = page.locator('#mixer-toggle');
    const ready = page.locator('.live-status', { hasText: 'Ready' });
    async function measure(action) {
      await action();
      await ready.waitFor();
      await observe();
    }
    let running = true;
    async function exercise() {
      try {
        await measure(() => toggle.click());
        await measure(() => page.locator('#mix-mode').selectOption('crossfade'));
        await measure(() => page.locator('#mix-crossfade').press('ArrowRight'));
        await measure(() => page.locator('#pattern1-phase-shift').fill('45'));
      } finally {
        running = false;
      }
    }
    async function monitor() {
      while (running) {
        await observe();
        await new Promise(resolve => setTimeout(resolve, 25));
      }
    }
    await Promise.all([exercise(), monitor()]);
    const enabled = await read(true);
    await measure(() => toggle.click());
    await measure(() => page.locator('#pattern1-phase-shift').fill('0'));
    const after = await read(true);
    return { samples, before, peak, enabled, after };
  } finally {
    await cdp.detach();
  }
}
