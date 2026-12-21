import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

export default defineConfig({
  plugins: [svelte()],
  base: './',
  // One static entry and a dedicated worker. There are no modulepreload links.
  build: { target: 'es2022', modulePreload: false },
  worker: { format: 'es' },
});
