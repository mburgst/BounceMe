import assert from 'node:assert/strict';
import type { Blob } from 'node:buffer';

// Only in-memory browser API mocks. Node's real Blob checks the produced bytes.
export async function withGlobals(
  replacements: Record<string, unknown>,
  action: () => Promise<void>,
): Promise<void> {
  const originals = new Map<string, PropertyDescriptor | undefined>();
  for (const [name, value] of Object.entries(replacements)) {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  try {
    await action();
  } finally {
    for (const [name, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
}

export function mockDownloadEnvironment(failure?: 'create' | 'append' | 'click' | 'remove') {
  const events: string[] = [];
  const blobs: Blob[] = [];
  const timers: { callback: () => void; delay: number }[] = [];
  const revokedUrls: string[] = [];
  const error = new Error(`simulated ${failure} failure`);
  const objectUrl = 'blob:unit-test/bounceme-export';
  const link = {
    style: {} as { display?: string },
    href: '',
    download: '',
    click() {
      events.push('click');
      if (failure === 'click') throw error;
    },
    remove() {
      events.push('remove');
      if (failure === 'remove') throw error;
    },
  };
  const globals = {
    document: {
      createElement(tag: string) {
        assert.equal(tag, 'a');
        events.push('create');
        if (failure === 'create') throw error;
        return link;
      },
      body: {
        append(element: unknown) {
          assert.equal(element, link);
          events.push('append');
          if (failure === 'append') throw error;
        },
      },
    },
    URL: {
      createObjectURL(blob: Blob) {
        blobs.push(blob);
        return objectUrl;
      },
      revokeObjectURL(url: string) {
        events.push('revoke');
        revokedUrls.push(url);
      },
    },
    setTimeout(callback: () => void, delay: number) {
      timers.push({ callback, delay });
      return timers.length;
    },
  };
  return { globals, events, blobs, timers, revokedUrls, objectUrl, link, error };
}
