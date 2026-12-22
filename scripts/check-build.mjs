import { appendFile, readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { parseSync } from 'vite';
import { releaseProfile } from './release-profile.mjs';

const root = path.resolve(process.argv[2] || 'dist');
const profile = releaseProfile(process.argv[3]);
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
const pageScripts = new Set();
for (const reference of references) {
  if (reference.startsWith('#') || reference.startsWith('data:')) continue;
  assert.ok(!/^(?:https?:)?\/\//.test(reference), `External runtime dependency: ${reference}`);
  assert.ok(!reference.startsWith('/'), `Root-relative path prevents subdirectory hosting: ${reference}`);
  const target = path.resolve(root, reference.split('?')[0]);
  assert.ok(target.startsWith(root + path.sep), `Reference escapes the bundle: ${reference}`);
  assert.ok((await stat(target)).isFile(), `Missing ${reference}`);
  if (target.endsWith('.js')) pageScripts.add(target);
  checkedReferences++;
}
const scripts = entries.filter(name => name.endsWith('.js'));
const worker = scripts.find(name => path.basename(name).startsWith('engine.worker-'));
assert.ok(worker, 'Missing bundled calculation worker');
const imports = new Map();
let workerLinked = false;
for (const script of scripts) {
  const source = await readFile(script, 'utf8');
  const parsed = parseSync(script, source);
  assert.deepEqual(parsed.errors, [], `Invalid module: ${script}`);
  const { staticImports, staticExports, dynamicImports } = parsed.module;
  assert.equal(dynamicImports.length, 0, 'Unexpected lazy dependency');
  const requests = [...staticImports, ...staticExports.flatMap(item => item.entries)];
  const dependencies = new Set();
  for (const { moduleRequest } of requests) {
    if (!moduleRequest) continue;
    const ref = moduleRequest.value;
    assert.ok(ref.startsWith('./') || ref.startsWith('../'), `Non-local module: ${ref}`);
    const target = path.resolve(path.dirname(script), ref);
    assert.ok(scripts.includes(target), `Missing module ${ref} in ${path.basename(script)}`);
    dependencies.add(target);
    checkedReferences++;
  }
  imports.set(script, dependencies);
  for (const match of source.matchAll(/new URL\(\s*["'`]([^"'`]+)["'`]\s*,\s*import\.meta\.url\s*\)/g)) {
    const reference = match[1];
    assert.ok(!/^(?:[a-z]+:|\/)/i.test(reference), `Non-local asset URL: ${reference}`);
    const target = path.resolve(path.dirname(script), reference);
    assert.ok(target.startsWith(root + path.sep), `Worker reference escapes bundle: ${reference}`);
    assert.ok((await stat(target)).isFile(), `Missing JS asset ${reference}`);
    if (target === worker && pageScripts.has(script)) workerLinked = true;
    checkedReferences++;
  }
}
assert.ok(workerLinked, 'Page does not reference the calculation worker');
const shared = [...imports.get(worker)].filter(file => [...pageScripts].some(page => imports.get(page).has(file)));
if (profile.shared) assert.ok(shared.length, 'Page and worker no longer share a module');
else {
  assert.equal(scripts.length, 2, 'Expected one page entry and one standalone worker');
  for (const dependencies of imports.values())
    assert.equal(dependencies.size, 0, 'Unexpected import in a standalone entry');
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
const limits = { bytes: 320 * 1024, scriptBytes: profile.scriptKiB * 1024 };
const remainingScriptBytes = limits.scriptBytes - scriptBytes;
if (process.env.GITHUB_STEP_SUMMARY) {
  await appendFile(
    process.env.GITHUB_STEP_SUMMARY,
    `### JavaScript size\n\n${scriptBytes} of ${limits.scriptBytes} bytes before compression, including the worker. Remaining budget in bytes is ${remainingScriptBytes}.\n\n`,
  );
}
assert.ok(bytes <= limits.bytes, `Site exceeds 320 KiB (${bytes} bytes)`);
assert.ok(scriptBytes <= limits.scriptBytes, `JavaScript exceeds ${profile.scriptKiB} KiB (${scriptBytes} bytes)`);
console.log(
  JSON.stringify(
    {
      status: 'passed',
      assets: entries.length,
      scripts: scripts.length,
      sharedModules: shared.length,
      checkedReferences,
      bytes,
      scriptBytes,
      remainingScriptBytes,
      limits,
      externalRuntimeDependencies: 0,
      dotnetOrWasmFiles: 0,
    },
    null,
    2,
  ),
);
