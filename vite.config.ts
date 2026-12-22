import { resolve } from 'node:path';
import { defineConfig, normalizePath, type Plugin } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

/** Emit both entries together so the browser can cache their common code once.
 * The generated URL stays relative to the importing module for ZIP and Pages hosting. */
function calculationWorker(): Plugin {
  const urlModule = normalizePath(resolve('src/lib/worker-url.ts'));
  const worker = resolve('src/lib/engine.worker.ts');
  return {
    name: 'calculation-worker-entry',
    enforce: 'pre',
    apply: 'build',
    load(id) {
      if (id !== urlModule) return;
      const ref = this.emitFile({ type: 'chunk', id: worker, name: 'engine.worker' });
      return `export default import.meta.ROLLUP_FILE_URL_${ref};`;
    },
  };
}

export default defineConfig({
  plugins: [svelte(), calculationWorker()],
  base: './',
  // Both entry points use native ES module imports.
  build: { target: 'es2022', modulePreload: false },
});
