import assert from 'node:assert/strict';
import test from 'node:test';
import { Blob } from 'node:buffer';
import { runInNewContext } from 'node:vm';
import { copyText, saveDownload } from '../src/lib/browser-io.ts';

// Only in-memory browser API mocks. Node's real Blob checks the produced bytes.
async function withGlobals(replacements: Record<string, unknown>, action: () => Promise<void>): Promise<void> {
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

function mockDownloadEnvironment(failure?: 'create' | 'append' | 'click' | 'remove') {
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

for (const fixture of [
  {
    name: 'binary bytes',
    data: new Uint8Array([0, 1, 127, 128, 254, 255]),
    expected: [0, 1, 127, 128, 254, 255],
    fileName: 'sine.bin',
    mimeType: 'application/octet-stream',
  },
  {
    name: 'a Uint8Array subview',
    data: new Uint8Array([91, 0, 255, 128, 92]).subarray(1, 4),
    expected: [0, 255, 128],
    fileName: 'sine-∿.bin',
    mimeType: 'application/octet-stream',
  },
  {
    name: 'UTF-8 text',
    data: new TextEncoder().encode('Hello ∿\n0,255\n'),
    expected: [72, 101, 108, 108, 111, 32, 226, 136, 191, 10, 48, 44, 50, 53, 53, 10],
    fileName: 'sine.csv',
    mimeType: 'text/csv;charset=utf-8',
  },
]) {
  test(`download preserves filename, MIME, exact bytes and lifecycle for ${fixture.name}`, async () => {
    const mock = mockDownloadEnvironment();
    await withGlobals(mock.globals, async () => {
      const input = fixture.data.slice();
      // Retain a nonzero byteOffset for the subview case.
      const data = fixture.name.includes('subview') ? fixture.data : input;
      saveDownload(data, fixture.fileName, fixture.mimeType);
      assert.equal(mock.blobs.length, 1);
      const blob = mock.blobs[0]!;
      assert.ok(blob instanceof Blob);
      assert.equal(blob.type, fixture.mimeType);
      assert.equal(blob.size, fixture.expected.length);
      assert.deepEqual([...new Uint8Array(await blob.arrayBuffer())], fixture.expected);
      data.fill(17);
      assert.deepEqual(
        [...new Uint8Array(await blob.arrayBuffer())],
        fixture.expected,
        'download is an immutable snapshot',
      );
      assert.equal(mock.link.download, fixture.fileName);
      assert.equal(mock.link.href, mock.objectUrl);
      assert.equal(mock.link.style.display, 'none');
      assert.deepEqual(mock.events, ['create', 'append', 'click', 'remove']);
      assert.deepEqual(mock.revokedUrls, [], 'object URL remains live during click');
      assert.equal(mock.timers.length, 1);
      assert.ok(mock.timers[0]!.delay > 0);
      mock.timers[0]!.callback();
      assert.deepEqual(mock.revokedUrls, [mock.objectUrl]);
      assert.deepEqual(mock.events, ['create', 'append', 'click', 'remove', 'revoke']);
    });
  });
}

test(
  'download snapshots a shared-buffer subview without passing shared storage to Blob',
  {
    skip: typeof SharedArrayBuffer === 'undefined',
  },
  async () => {
    const mock = mockDownloadEnvironment();
    const source = new Uint8Array(new SharedArrayBuffer(5));
    source.set([91, 0, 255, 128, 92]);
    const view = source.subarray(1, 4);
    await withGlobals(mock.globals, async () => {
      saveDownload(view, 'shared.bin', 'application/octet-stream');
      source.fill(17);
      assert.equal(mock.blobs[0]!.size, 3);
      assert.deepEqual([...new Uint8Array(await mock.blobs[0]!.arrayBuffer())], [0, 255, 128]);
    });
  },
);

test('download snapshots a foreign-realm subview with the same byte boundaries', async () => {
  const mock = mockDownloadEnvironment();
  const view = runInNewContext('new Uint8Array([91, 0, 255, 128, 92]).subarray(1, 4)') as Uint8Array;
  assert.equal(view.buffer instanceof ArrayBuffer, false);
  await withGlobals(mock.globals, async () => {
    saveDownload(view, 'foreign.bin', 'application/octet-stream');
    view.fill(17);
    assert.equal(mock.blobs[0]!.size, 3);
    assert.deepEqual([...new Uint8Array(await mock.blobs[0]!.arrayBuffer())], [0, 255, 128]);
  });
});

for (const failure of ['create', 'append', 'click', 'remove'] as const) {
  test(`download schedules object-URL cleanup after a ${failure} failure`, async () => {
    const mock = mockDownloadEnvironment(failure);
    await withGlobals(mock.globals, async () => {
      assert.throws(
        () => saveDownload(new Uint8Array([0, 255]), 'sine.bin', 'application/octet-stream'),
        error => error === mock.error,
      );
      if (failure !== 'create') assert.ok(mock.events.includes('remove'));
      assert.equal(mock.timers.length, 1);
      mock.timers[0]!.callback();
      assert.deepEqual(mock.revokedUrls, [mock.objectUrl]);
    });
  });
}

test('a clipboard item starts during the click and consumes only the exact byte view', async () => {
  let release!: () => void;
  const ready = new Promise<void>(resolve => {
    release = resolve;
  });
  const bytes = new TextEncoder().encode('!A∿\n!');
  let writing = false;
  class Item {
    constructor(readonly data: Record<string, Promise<Blob>>) {}
  }
  const clipboard = {
    async write(items: Item[]) {
      writing = true;
      const blob = await items[0]!.data['text/plain']!;
      assert.equal(blob.type, 'text/plain');
      assert.equal(await blob.text(), 'A∿\n');
    },
  };
  await withGlobals({ isSecureContext: true, ClipboardItem: Item, navigator: { clipboard } }, async () => {
    const operation = copyText(async () => {
      await ready;
      return {
        bytes: bytes.subarray(1, -1),
        get text(): string {
          throw new Error('Unnecessary decoding');
        },
      };
    });
    assert.ok(writing);
    release();
    await operation;
  });
});

test('a text-only clipboard decodes the completed file once and unsupported contexts skip preparation', async () => {
  let calls = 0;
  const load = async () => {
    calls++;
    return { bytes: new Uint8Array(), text: 'All rows\n' };
  };
  const writes: string[] = [];
  const clipboard = {
    async writeText(text: string) {
      writes.push(text);
    },
  };
  await withGlobals({ isSecureContext: false, navigator: { clipboard } }, async () => {
    await assert.rejects(copyText(load), explainedClipboardFailure);
    assert.equal(calls, 0);
  });
  await withGlobals({ isSecureContext: true, navigator: { clipboard } }, async () => {
    await copyText(load);
    assert.deepEqual(writes, ['All rows\n']);
    assert.equal(calls, 1);
  });
});

test('clipboard receives exact text and its promise is awaited', async () => {
  const text = '; Hello ∿\n!byte $00,$FF\n';
  const writes: string[] = [];
  let finishWrite!: () => void;
  const pendingWrite = new Promise<void>(resolve => {
    finishWrite = resolve;
  });
  const clipboard = {
    writeText(value: string) {
      assert.equal(this, clipboard);
      writes.push(value);
      return pendingWrite;
    },
  };
  await withGlobals({ isSecureContext: true, navigator: { clipboard } }, async () => {
    let finished = false;
    const copy = copyText(text).then(() => {
      finished = true;
    });
    await Promise.resolve();
    assert.deepEqual(writes, [text]);
    assert.equal(finished, false);
    finishWrite();
    await copy;
    assert.equal(finished, true);
  });
});

function explainedClipboardFailure(error: unknown): boolean {
  assert.ok(error instanceof Error);
  assert.match(error.message, /HTTPS or localhost/);
  assert.match(error.message, /Clipboard API/);
  assert.match(error.message, /save the generated text as a file/);
  return true;
}

test('insecure context rejects with an explanation and does not call clipboard', async () => {
  let writes = 0;
  await withGlobals(
    {
      isSecureContext: false,
      navigator: {
        clipboard: {
          writeText() {
            writes++;
          },
        },
      },
    },
    async () => {
      await assert.rejects(copyText('sine'), explainedClipboardFailure);
      assert.equal(writes, 0);
    },
  );
});

for (const fixture of [
  { name: 'navigator', navigator: undefined },
  { name: 'clipboard', navigator: {} },
  { name: 'writeText', navigator: { clipboard: {} } },
]) {
  test(`missing ${fixture.name} returns an actionable clipboard error`, async () => {
    await withGlobals({ isSecureContext: true, navigator: fixture.navigator }, async () => {
      await assert.rejects(copyText('sine'), explainedClipboardFailure);
    });
  });
}

test('clipboard promise rejection propagates the original browser error', async () => {
  const denied = new DOMException('Clipboard permission denied', 'NotAllowedError');
  await withGlobals(
    {
      isSecureContext: true,
      navigator: {
        clipboard: {
          writeText() {
            return Promise.reject(denied);
          },
        },
      },
    },
    async () => {
      await assert.rejects(copyText('sine'), error => error === denied);
    },
  );
});
