import { ready } from './browser-helpers.mjs';
import { preview } from 'vite';
import { resolve, join } from 'node:path';
import { readdir, stat } from 'node:fs/promises';
import assert from 'node:assert/strict';

/** Include workers, shared chunks and any scripts that a particular page state did not load. */
export async function scriptBytes(directory) {
  const names = (await readdir(directory, { recursive: true })).filter(name => name.endsWith('.js'));
  const sizes = await Promise.all(names.map(name => stat(join(directory, name))));
  const bytes = sizes.reduce((total, file) => total + file.size, 0);
  assert.ok(bytes > 0, 'Missing JavaScript');
  return bytes;
}

export async function withSite(directory, check) {
  const outDir = resolve(directory);
  const server = await preview({
    configFile: false,
    publicDir: false,
    build: { outDir },
    base: '/BounceMe/',
    preview: { host: '127.0.0.1', port: 0, open: false },
  });

  try {
    const url = server.resolvedUrls?.local[0];
    assert.ok(url, 'Missing preview URL');
    return await check(url, outDir);
  } finally {
    await server.close();
  }
}

export async function preparePage(page, url) {
  await page.addInitScript(() => {
    // Keep metadata only, except for a requested one-shot hash of a mixed waveform.
    window.samples = [];
    window.workerRequests = 0;
    window.workerReleases = 0;
    window.workerStarts = 0;
    window.workerStops = 0;
    // Measure active work, excluding time spent waiting for the browser to resume.
    // A reply owns its timer even if another edit cancels it while it is suspended.
    let active;
    function finishSlice(timer) {
      if (active !== timer) return;
      const { sample, start } = timer;
      const duration = performance.now() - start;
      sample.validationMs = Math.max(sample.validationMs, duration);
      sample.totalValidationMs += duration;
      sample.longestMs = sample.validationMs;
      sample.slices++;
      active = undefined;
    }
    // Account for both task-boundary mechanisms used by the engine. A browser
    // without scheduler.yield uses setTimeout(0), including on the reference site.
    function resumeSlice(timer, resume) {
      timer.start = performance.now();
      active = timer;
      resume();
      queueMicrotask(() => finishSlice(timer));
    }
    const suspend = window.scheduler?.yield?.bind(window.scheduler);
    if (suspend) {
      window.scheduler.yield = () => {
        const timer = active;
        if (!timer) return suspend();
        finishSlice(timer);
        return new Promise((resume, reject) => suspend().then(() => resumeSlice(timer, resume), reject));
      };
    } else {
      /** @type {Window} */
      const clock = window;
      const later = clock.setTimeout.bind(clock);
      clock.setTimeout = (callback, delay, ...args) => {
        const timer = active;
        if (!timer || delay !== 0 || typeof callback !== 'function') return later(callback, delay, ...args);
        finishSlice(timer);
        return later(() => resumeSlice(timer, () => callback.apply(window, args)), delay);
      };
    }
    const realWorker = window.Worker;
    window.Worker = class extends realWorker {
      get onmessage() {
        return super.onmessage;
      }
      set onmessage(handler) {
        super.onmessage =
          handler &&
          (event => {
            const sample = event.data?.snapshot && window.samples.at(-1);
            if (!sample) return handler.call(this, event);
            sample.longestMs = 0;
            sample.validationMs = 0;
            sample.totalValidationMs = 0;
            sample.slices = 0;
            const start = performance.now();
            const timer = { sample, start };
            active = timer;
            const task = handler.call(this, event);
            sample.initialMs = performance.now() - start;
            if (active === timer) finishSlice(timer);
            return Promise.resolve(task).finally(() => {
              // Also record the final continuation including queued UI updates.
              sample.longestMs = Math.max(sample.longestMs, performance.now() - timer.start);
              if (window.measureFrames) {
                // Include all slices and scheduler waits from receipt through a paint
                // opportunity. The second frame is a proxy for display, not GPU timing.
                requestAnimationFrame(() =>
                  requestAnimationFrame(() => {
                    sample.frameMs = performance.now() - start;
                  }),
                );
              }
            });
          });
      }

      postMessage(message, ...args) {
        if (message === 'releaseMixer') window.workerReleases++;
        else window.workerRequests++;
        return super.postMessage(message, ...args);
      }

      terminate() {
        window.workerStops++;
        super.terminate();
      }
      constructor(url, options) {
        super(url, options);
        window.workerStarts++;
        this.addEventListener('message', event => {
          const { data } = event;
          const s = data.snapshot;
          if (!s) return;
          // A single real response may be held by the busy-slider test.
          // Resuming invokes the normal delivery path with its original data.
          if (window.holdPreview) {
            window.holdPreview = false;
            event.stopImmediatePropagation();
            window.resumePreview = () => {
              delete window.resumePreview;
              if (!this.onmessage) throw Error('Missing suspended worker handler');
              this.onmessage(event);
            };
          }
          if (window.hashNextMix) {
            window.hashNextMix = false;
            const changed = data.patch?.changes ?? s.generation;
            window.mixToHash = changed?.values ?? changed?.absoluteValues;
          }
          const arrays = [
            ...new Set(Object.values(s.generation || data.patch?.changes || {}).filter(ArrayBuffer.isView)),
          ];
          window.samples.push({
            calculation: s.computeMs,
            elementType: s.exported.actualElementType,
            minimum: s.min,
            maximum: s.max,
            deferred: !!s.deferred,
            previewCount: s.previewSampleCount,
            fileBytes: s.exported.bytes.byteLength,
            arrays: arrays.length,
            transferred: arrays.reduce((n, a) => n + a.byteLength, 0),
          });
        });
      }
    };
  });
  await page.goto(url);
  await ready(page);
}

export async function benchmark(page) {
  return await page.evaluate(async () => {
    const status = document.querySelector('.live-status');
    if (!status) throw Error('Missing live status');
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
            resolve(undefined);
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
    if (!(delta instanceof HTMLInputElement)) throw Error('delta input');
    delta.dataset.test = 'delta';
    await run('warmup', '[data-test=delta]', null);
    delete stats.warmup;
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
          arrayCount: Math.max(...rows.map(s => s.arrays)),
          arraysBytes: Math.max(...rows.map(s => s.transferred)),
          fileBytes: Math.max(...rows.map(s => s.fileBytes)),
          deferred: rows.every(s => s.deferred),
        },
      ]),
    );
  });
}
