import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';

const root = path.resolve(process.argv[2] || 'dist');
async function files(directory) {
  const result = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const name = path.join(directory, entry.name);
    if (entry.isDirectory()) result.push(...await files(name));
    else result.push(name);
  }
  return result;
}
const entries = await files(root);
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
assert.ok(scripts.some(name => /engine\.worker-/.test(path.basename(name))), 'Missing bundled calculation worker');
for (const script of scripts) {
  const source = await readFile(script, 'utf8');
  for (const match of source.matchAll(/new URL\(\s*["'`]([^"'`]+)["'`]\s*,\s*import\.meta\.url\s*\)/g)) {
    const reference = match[1];
    if (/^(?:https?:|data:)/.test(reference)) continue;
    const target = path.resolve(path.dirname(script), reference);
    assert.ok(target.startsWith(root + path.sep), `Worker reference escapes bundle: ${reference}`);
    assert.ok((await stat(target)).isFile(), `Missing JS asset ${reference}`);
    checkedReferences++;
  }
}
assert.equal(entries.filter(name => /\.(?:wasm|dll|pdb)$/i.test(name)).length, 0,
  'This is a pure JavaScript build: .NET and WASM runtime files must not be included.');
let bytes = 0;
for (const name of entries) bytes += (await stat(name)).size;
console.log(JSON.stringify({ status: 'passed', assets: entries.length, scripts: scripts.length,
  checkedReferences, bytes, externalRuntimeDependencies: 0, dotnetOrWasmFiles: 0 }, null, 2));
