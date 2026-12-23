import test from 'node:test';
import assert from 'node:assert/strict';
import { staticOptions } from '../src/components/static-options';
import { patterns } from '../src/lib/core';
import { exportFormats, elementTypes } from '../src/lib/export';
import { mixModes } from '../src/lib/core/mixer';

test('fixed catalogues populate native choices in order without duplicating them on reattachment', context => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'Option');
  context.after(() => {
    if (original) Object.defineProperty(globalThis, 'Option', original);
    else Reflect.deleteProperty(globalThis, 'Option');
  });
  class Choice {
    text: string;
    value: string;
    constructor(text: string, value: string) {
      this.text = text;
      this.value = value;
    }
  }
  Object.defineProperty(globalThis, 'Option', { configurable: true, value: Choice });
  let options: Choice[] = [];
  const select = {
    replaceChildren(...nodes: Choice[]) {
      options = nodes;
    },
  } as unknown as HTMLSelectElement;
  const modes = Object.entries(mixModes).map(([id, name]) => ({ id, name }));
  for (const list of [patterns, exportFormats, elementTypes, modes]) {
    const attach = staticOptions(list);
    attach(select);
    attach(select);
    assert.deepEqual(
      options.map(x => [x.value, x.text]),
      list.map(x => [x.id, 'label' in x ? x.label : x.name]),
    );
  }
});
