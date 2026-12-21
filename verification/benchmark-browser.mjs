import { chromium } from 'playwright';
import { preview } from 'vite';
import { resolve } from 'node:path';
// Compare the local build or an extracted release. Keep timing thresholds out of CI.
const outDir = resolve(process.argv[2] ?? 'dist');
const server = await preview({
  configFile: false,
  publicDir: false,
  build: { outDir },
  base: '/BounceMe/',
  preview: { host: '127.0.0.1', port: 0, open: false },
});
let browser;
try {
  browser = await chromium.launch({ channel: process.env.BOUNCEME_BROWSER_CHANNEL });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  await page.addInitScript(() => {
    // Only measure metadata. Never retain a worker message or sample buffer.
    window.samples = [];
    const realWorker = window.Worker;
    window.Worker = class extends realWorker {
      constructor(...args) {
        super(...args);
        this.addEventListener('message', ({ data }) => {
          const s = data.snapshot;
          if (!s) return;
          const arrays = Object.values(s.generation || data.patch?.changes || {}).filter(ArrayBuffer.isView);
          window.samples.push({
            calculation: s.computeMs,
            arrays: arrays.length,
            transferred: arrays.reduce((n, a) => n + a.byteLength, 0),
          });
        });
      }
    };
  });
  await page.goto('http://127.0.0.1:' + server.httpServer.address().port + '/BounceMe/');
  await page.locator('.live-status', { hasText: 'Ready' }).waitFor();
  console.log(browser.version(), await page.locator('.version-label').innerText());
  console.log(
    await page.evaluate(async () => {
      const status = document.querySelector('.live-status');
      const stats = {};
      const run = async (name, selector, value) => {
        const element = document.querySelector(selector);
        // Measure from input dispatch until the status returns to Ready, including any debounce.
        const begin = performance.now();
        if (value === null) element.click();
        else {
          element.value = value;
          element.dispatchEvent(new Event(element.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
        }
        await new Promise((resolve, reject) => {
          let busy = false;
          const timer = setTimeout(() => reject(new Error(name + ' timed out ' + status.textContent)), 18000);
          const observer = new MutationObserver(() => {
            if (!status.textContent.includes('Ready')) busy = true;
            else if (busy) {
              observer.disconnect();
              clearTimeout(timer);
              resolve();
            }
          });
          observer.observe(status, { childList: true, characterData: true, subtree: true, attributes: true });
        });
        const time = performance.now() - begin;
        const s = window.samples.at(-1);
        (stats[name] ??= []).push({ ...s, time });
      };
      const delta = Array.from(document.querySelectorAll('input[type=checkbox]')).find(el =>
        el.closest('label')?.textContent.includes('Delta values'),
      );
      if (!delta) throw Error('delta input');
      delta.dataset.test = 'delta';
      for (let i = 0; i < 5; i++) await run('delta 256', '[data-test=delta]', null);
      await run('999999 initial', '#point-count', '999999');
      for (let i = 0; i < 5; i++) {
        await run('binary switch', '#export-format', 'binary');
        await run('binary delta', '[data-test=delta]', null);
        await run('csv switch', '#export-format', 'csv');
        await run('csv delta', '[data-test=delta]', null);
        await run('kick switch', '#export-format', 'kick');
        await run('kick delta', '[data-test=delta]', null);
      }
      const median = (rows, key) =>
        Math.round(rows.map(s => s[key]).sort((a, b) => a - b)[Math.floor(rows.length / 2)] * 10) / 10;
      return Object.fromEntries(
        Object.entries(stats).map(([name, rows]) => [
          name,
          {
            runs: rows.length,
            toReady: median(rows, 'time'),
            worker: median(rows, 'calculation'),
            arrayCount: rows[0].arrays,
            arraysBytes: rows[0].transferred,
          },
        ]),
      );
    }),
  );
} finally {
  await browser?.close();
  await server.close();
}
