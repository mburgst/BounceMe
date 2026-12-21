import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { stripTypeScriptTypes } from 'node:module';
import { compile, compileModule } from 'svelte/compiler';

// Keep the pinned Svelte compiler's private test runtime in one place.
export const { effect_root, flush, proxy } = (await import(import.meta.resolve('svelte/internal/client'))) as {
  effect_root(callback: () => void): () => void;
  flush(): void;
  proxy<T extends object>(value: T): T;
};

function moduleUrl(url: URL, source: string, generate: 'client' | 'server'): string {
  // A data: module has no directory, so rewrite its imports to absolute URLs.
  function resolve(specifier: string): string {
    if (specifier === 'svelte' && generate === 'client') {
      return new URL('./index-client.js', import.meta.resolve('svelte')).href;
    }
    if (!specifier.startsWith('.')) return import.meta.resolve(specifier);
    const child = new URL(specifier, url);
    if (specifier.endsWith('.svelte.ts')) return moduleUrl(child, readFileSync(child, 'utf8'), generate);
    if (specifier.endsWith('.svelte')) return moduleUrl(child, readFileSync(child, 'utf8'), generate);
    const file = new URL(specifier + '.ts', url);
    return existsSync(file) ? file.href : new URL(specifier + '/index.ts', url).href;
  }

  const options = { filename: fileURLToPath(url), generate, dev: false };
  const compiled = url.pathname.endsWith('.svelte.ts')
    ? compileModule(stripTypeScriptTypes(source), options)
    : compile(source, options);
  const code = compiled.js.code.replace(
    /\b(from|import) (['"])([^'"]+)\2/g,
    (_, keyword: string, _quote: string, specifier: string) => keyword + ' ' + JSON.stringify(resolve(specifier)),
  );
  return 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
}

/** Compile the actual client script and its effects with test-only accessors instead of markup. */
export async function clientScript<T>(url: URL, accessors: string) {
  const match = readFileSync(url, 'utf8').match(/<script lang="ts">([\s\S]*?)<\/script>/);
  assert.ok(match, `Missing TypeScript script in ${url}`);
  const script = match[1]!.replace(/^\s*import .* from ['"].*\.svelte['"];\s*$/gm, '');
  const source = `<script lang="ts">${script}\n${accessors}</script>`;
  const component = await import(moduleUrl(url, source, 'client'));
  return component.default as (anchor: unknown, props: Record<string, unknown>) => T;
}

/** Server markup tests include the entire component and its children. */
export async function serverComponent(url: URL) {
  const component = await import(moduleUrl(url, readFileSync(url, 'utf8'), 'server'));
  return component.default;
}
