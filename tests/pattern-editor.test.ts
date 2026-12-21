import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { clientScript, effect_root, flush, proxy, serverComponent } from './svelte-harness';
import { render } from 'svelte/server';
import { createForm, parseForm, type PatternDraft } from '../src/components/form-state';

interface EditorScript {
  testRead(): { showNoiseSettings: boolean; focused: boolean };
  testFocus(event: FocusEvent): void;
}

const componentUrl = new URL('../src/components/PatternEditor.svelte', import.meta.url);
const EditorLogic = await clientScript<EditorScript>(
  componentUrl,
  `
  export function testRead() { return { showNoiseSettings, focused: noiseFocused }; }
  export function testFocus(event: FocusEvent) { trackNoiseFocus(event); }
`,
);

function mount(context: TestContext, changes: Partial<PatternDraft> = {}) {
  const form = proxy(createForm());
  Object.assign(form.pattern1, changes);
  const props = proxy({ draft: form.pattern1, prefix: 'pattern1', errors: parseForm(form).errors });
  let editor!: EditorScript;
  const stop = effect_root(() => {
    editor = EditorLogic(undefined, props);
  });
  flush();
  context.after(() => {
    stop();
    flush();
  });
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
      editor.testFocus({
        type,
        currentTarget: {
          contains(node: Node | null) {
            return node === child;
          },
        },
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
    assert.equal(
      view.read().showNoiseSettings,
      true,
      `${field}: the first valid character must not remove the input`,
    );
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
  assert.equal(
    view.read().showNoiseSettings,
    true,
    'leaving an invalid field must not hide its correction controls',
  );
  view.edit({ seed: '42' });
  assert.equal(view.read().showNoiseSettings, false);
});

test('rendered pattern controls retain the enabled and validation-based visibility rules', async () => {
  const Editor = await serverComponent(componentUrl);
  for (const [changes, visible] of [
    [{}, false],
    [{ randomize: true }, true],
    [{ seed: 'invalid' }, true],
    [{ randomPercent: '101' }, true],
    [{ seed: '42', randomPercent: '75' }, false],
  ] as const) {
    const form = createForm();
    Object.assign(form.pattern1, changes);
    const html = render(Editor, {
      props: {
        draft: form.pattern1,
        prefix: 'pattern1',
        errors: parseForm(form).errors,
      },
    }).body;
    assert.equal(html.includes('id="pattern1-seed"'), visible);
    assert.equal(html.includes('id="pattern1-noise"'), visible);
  }
});
