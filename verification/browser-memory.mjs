import assert from 'node:assert/strict';

// Use a second DevTools session on the dedicated worker. Its V8 heap is separate from the page.
async function workerSession(page, cdp) {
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

async function memory(send) {
  await send('HeapProfiler.collectGarbage');
  const { usedSize, backingStorageSize } = await send('Runtime.getHeapUsage');
  assert.ok(usedSize > 0 && backingStorageSize >= 0);
  return { usedSize, backingStorageSize, total: usedSize + backingStorageSize };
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
