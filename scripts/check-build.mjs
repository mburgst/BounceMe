import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';

const root = path.resolve(process.argv[2] || 'dist');
async function files(directory) {
  const result = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const name = path.join(directory, entry.name);
    if (entry.isDirectory()) result.push(...(await files(name)));
    else result.push(name);
  }
  return result;
}
const entries = await files(root);
const expectedFiles = {
  'THIRD_PARTY_NOTICES.txt': 'THIRD_PARTY_NOTICES.md',
  'licenses/svelte-LICENSE.md': 'node_modules/svelte/LICENSE.md',
  'licenses/esm-env-LICENSE': 'node_modules/esm-env/LICENSE',
};
for (const [asset, source] of Object.entries(expectedFiles)) {
  const expected = await readFile(new URL('../' + source, import.meta.url), 'utf8');
  const actual = await readFile(path.join(root, asset), 'utf8');
  assert.equal(
    actual.replaceAll('\r\n', '\n').trim(),
    expected.replaceAll('\r\n', '\n').trim(),
    `Update the attribution file for ${source}`,
  );
}
const html = await readFile(path.join(root, 'index.html'), 'utf8');
const references = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map(match => match[1]);
let checkedReferences = 0;
for (const reference of references) {
  if (reference.startsWith('#') || reference.startsWith('data:')) continue;
  assert.ok(!/^(?:https?:)?\/\//.test(reference), `External runtime dependency: ${reference}`);
  assert.ok(!reference.startsWith('/'), `Root-relative path prevents subdirectory hosting: ${reference}`);
  const target = path.resolve(root, reference.split('?')[0]);
  assert.ok(target.startsWith(root + path.sep), `Reference escapes the bundle: ${reference}`);
  assert.ok((await stat(target)).isFile(), `Missing ${reference}`);
  checkedReferences++;
}
const scripts = entries.filter(name => name.endsWith('.js'));
assert.ok(
  scripts.some(name => /engine\.worker-/.test(path.basename(name))),
  'Missing bundled calculation worker',
);
for (const script of scripts) {
  const source = await readFile(script, 'utf8');
  for (const match of source.matchAll(/new URL\(\s*["'`]([^"'`]+)["'`]\s*,\s*import\.meta\.url\s*\)/g)) {
    const reference = match[1];
    assert.ok(!/^(?:[a-z]+:|\/)/i.test(reference), `Non-local asset URL: ${reference}`);
    const target = path.resolve(path.dirname(script), reference);
    assert.ok(target.startsWith(root + path.sep), `Worker reference escapes bundle: ${reference}`);
    assert.ok((await stat(target)).isFile(), `Missing JS asset ${reference}`);
    checkedReferences++;
  }
}
assert.equal(
  entries.filter(name => /\.(?:wasm|dll|pdb)$/i.test(name)).length,
  0,
  'This is a pure JavaScript build: .NET and WASM runtime files must not be included.',
);
let bytes = 0;
let scriptBytes = 0;
for (const name of entries) {
  const { size } = await stat(name);
  bytes += size;
  if (name.endsWith('.js')) scriptBytes += size;
}
// Budget the uncompressed files so the result is independent of the ZIP implementation.
const limits = { bytes: 320 * 1024, scriptBytes: 144 * 1024 };
assert.ok(bytes <= limits.bytes, `Site exceeds 320 KiB (${bytes} bytes)`);
assert.ok(scriptBytes <= limits.scriptBytes, `JavaScript exceeds 144 KiB (${scriptBytes} bytes)`);
console.log(
  JSON.stringify(
    {
      status: 'passed',
      assets: entries.length,
      scripts: scripts.length,
      checkedReferences,
      bytes,
      scriptBytes,
      limits,
      externalRuntimeDependencies: 0,
      dotnetOrWasmFiles: 0,
    },
    null,
    2,
  ),
);
