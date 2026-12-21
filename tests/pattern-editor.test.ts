import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test, { type TestContext } from 'node:test';
import { compile } from 'svelte/compiler';
import { render } from 'svelte/server';
import { createForm, parseForm, type PatternDraft } from '../src/components/form-state';

const editorUrl = new URL('../src/components/PatternEditor.svelte', import.meta.url);
const source = readFileSync(editorUrl, 'utf8');

function rewriteImports(code: string, componentUrl: URL, children: Record<string, string> = {}): string {
  const resolveImport = (specifier: string): string => {
    if (specifier.startsWith('svelte/')) return import.meta.resolve(specifier);
    if (specifier.endsWith('.svelte')) {
      assert.ok(children[specifier], `Missing compiled component: ${specifier}`);
      return children[specifier]!;
    }
    const base = fileURLToPath(new URL(specifier, componentUrl));
    return pathToFileURL(existsSync(`${base}.ts`) ? `${base}.ts` : `${base}/index.ts`).href;
  };
  return code
    .replace(/from (['"])([^'"]+)\1/g, (_match, _quote, specifier: string) =>
      `from ${JSON.stringify(resolveImport(specifier))}`)
    .replace(/import (['"])(svelte\/[^'"]+)\1/g, (_match, _quote, specifier: string) =>
      `import ${JSON.stringify(resolveImport(specifier))}`);
}

function moduleUrl(code: string): string {
  return `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
}

interface EditorScript {
  testRead(): { showNoiseSettings: boolean; focused: boolean };
  testFocus(event: FocusEvent): void;
}

/** Exercise the actual focus handler and visibility state with reactive validated props. */
async function compileEditorScript() {
  const match = source.match(/<script lang="ts">([\s\S]*?)<\/script>/);
  assert.ok(match);
  const script = match[1]!.replace(/^\s*import .* from ['"].*\.svelte['"];\s*$/gm, '') + `
    export function testRead() { return { showNoiseSettings, focused: noiseFocused }; }
    export function testFocus(event: FocusEvent) { trackNoiseFocus(event); }
  `;
  const compiled = compile(`<script lang="ts">${script}</script>`, {
    filename: fileURLToPath(editorUrl), generate: 'client', dev: false,
  }).js.code;
  const module = await import(moduleUrl(rewriteImports(compiled, editorUrl)));
  return module.default as (anchor: unknown, props: object) => EditorScript;
}

// Use the client runtime emitted by the pinned compiler, without a DOM replacement.
const { effect_root, flush, proxy } = await import(import.meta.resolve('svelte/internal/client')) as {
  effect_root(callback: () => void): () => void;
  flush(): void;
  proxy<T extends object>(value: T): T;
};
const EditorLogic = await compileEditorScript();

function mount(context: TestContext, changes: Partial<PatternDraft> = {}) {
  const form = proxy(createForm());
  Object.assign(form.pattern1, changes);
  const props = proxy({ draft: form.pattern1, prefix: 'pattern1', errors: parseForm(form).errors });
  let editor!: EditorScript;
  const stop = effect_root(() => { editor = EditorLogic(undefined, props); });
  flush();
  context.after(() => { stop(); flush(); });
  const child = {} as Node;
  const outside = {} as Node;
  return {
    read: () => editor.testRead(),
    draft: form.pattern1,
    edit(next: Partial<PatternDraft>) {
      Object.assign(form.pattern1, next);
      props.errors = parseForm(form).errors;
      flush();
    },
    focus(type: 'focusin' | 'focusout', target: 'child' | 'outside' | 'none' = 'none') {
      editor.testFocus({ type,
        currentTarget: { contains(node: Node | null) { return node === child; } },
        relatedTarget: target === 'child' ? child : target === 'outside' ? outside : null,
      } as unknown as FocusEvent);
      flush();
    },
  };
}

test('correcting a disabled noise field keeps it available until its focused group is left', context => {
  for (const [field, invalid, first, complete] of [
    ['seed', '1.0000000000000001', '4', '42'],
    ['randomPercent', '101', '7', '75'],
  ] as const) {
    const view = mount(context, { [field]: invalid });
    assert.equal(view.read().showNoiseSettings, true);
    view.focus('focusin');
    view.edit({ [field]: '' });
    view.edit({ [field]: first });
    assert.equal(view.read().showNoiseSettings, true, `${field}: the first valid character must not remove the input`);
    view.edit({ [field]: complete });
    assert.equal(view.read().showNoiseSettings, true);
    assert.equal(view.draft.randomize, false, 'correction does not enable noise');
    view.focus('focusout', 'outside');
    assert.equal(view.read().showNoiseSettings, false);
    assert.equal(view.draft[field], complete);
  }
});

test('focus transitions between noise controls retain the group until focus actually leaves', context => {
  const view = mount(context, { seed: 'invalid' });
  view.focus('focusin');
  view.edit({ seed: '42' });
  view.focus('focusout', 'child');
  assert.equal(view.read().focused, true);
  assert.equal(view.read().showNoiseSettings, true, 'a child-to-child focusout must not remove either control');
  view.focus('focusin');
  view.edit({ randomPercent: '75' });
  view.focus('focusout', 'child');
  assert.equal(view.read().showNoiseSettings, true);
  view.focus('focusout', 'none');
  assert.equal(view.read().focused, false);
  assert.equal(view.read().showNoiseSettings, false);
});

test('leaving for the noise checkbox preserves normal enabled and invalid-field visibility', context => {
  const view = mount(context, { randomize: true });
  view.focus('focusin');
  view.focus('focusout', 'outside');
  assert.equal(view.read().showNoiseSettings, true, 'enabled noise stays visible after keyboard focus leaves');
  view.edit({ randomize: false });
  assert.equal(view.read().showNoiseSettings, false, 'a valid disabled group still starts collapsed');
  view.edit({ seed: 'invalid' });
  assert.equal(view.read().showNoiseSettings, true, 'an error remains reachable even without focus');
  view.focus('focusin');
  view.focus('focusout', 'outside');
  assert.equal(view.read().showNoiseSettings, true, 'leaving an invalid field must not hide its correction controls');
  view.edit({ seed: '42' });
  assert.equal(view.read().showNoiseSettings, false);
});

test('rendered pattern controls retain the enabled and validation-based visibility rules', async () => {
  const controlUrl = new URL('./NumberControl.svelte', editorUrl);
  const control = moduleUrl(rewriteImports(compile(readFileSync(controlUrl, 'utf8'), {
    filename: fileURLToPath(controlUrl), generate: 'server', dev: false,
  }).js.code, controlUrl));
  const markup = rewriteImports(compile(source, {
    filename: fileURLToPath(editorUrl), generate: 'server', dev: false,
  }).js.code, editorUrl, { './NumberControl.svelte': control });
  const { default: Editor } = await import(moduleUrl(markup));
  for (const [changes, visible] of [
    [{}, false],
    [{ randomize: true }, true],
    [{ seed: 'invalid' }, true],
    [{ randomPercent: '101' }, true],
    [{ seed: '42', randomPercent: '75' }, false],
  ] as const) {
    const form = createForm();
    Object.assign(form.pattern1, changes);
    const html = render(Editor, { props: {
      draft: form.pattern1, prefix: 'pattern1', errors: parseForm(form).errors,
    } }).body;
    assert.equal(html.includes('id="pattern1-seed"'), visible);
    assert.equal(html.includes('id="pattern1-noise"'), visible);
  }
});
