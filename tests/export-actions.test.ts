import assert from 'node:assert/strict';
import test from 'node:test';
import { createExportActions } from '../src/components/export-actions';
import { defaultSettings } from '../src/lib/core';
import { EngineSession } from '../src/lib/engine-task';
import { defaultExportSettings, type ExportResult } from '../src/lib/export';
import { withGlobals, mockDownloadEnvironment } from './browser-mocks';

const session = new EngineSession();
const settings = { ...defaultSettings(), pointCount: 9000, delta: true };
const csv = { ...defaultExportSettings(), format: 'csv' as const };
const single = session.run({ ...settings, pointCount: 1 }, csv);
const preview = session.run(settings, csv, true);
const full = session.run(settings, csv);
const binary = session.run(settings, { ...csv, format: 'binary' });

function setup(
  materialize: Parameters<typeof createExportActions>[1] = async () => {
    throw new Error('Unexpected export');
  },
) {
  const feedback = { copying: false, preparing: false, failed: false, message: '' };
  return { feedback, ...createExportActions(feedback, materialize) };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((success, failure) => {
    resolve = success;
    reject = failure;
  });
  return { resolve, reject, promise };
}

test('download uses the entire file and the matching name for deferred and ready output', async () => {
  const mock = mockDownloadEnvironment();
  await withGlobals(mock.globals, async () => {
    let prepared = 0;
    const a = setup(async current => {
      assert.ok(current());
      prepared++;
      return full.exported;
    });
    for (const input of [preview, full]) {
      await a.download(input, '  A + B! ', true);
      assert.equal(mock.link.download, 'bounceme-a-b-9000-delta.csv');
      assert.equal(await mock.blobs.at(-1)!.text(), full.exported.text);
      assert.equal(a.feedback.message, 'Download started: ' + mock.link.download);
      assert.equal(a.feedback.preparing, false);
    }
    await a.download(single, 'Sinus', false);
    assert.equal(mock.link.download, 'bounceme-sinus-1.csv');
    assert.equal(prepared, 1);
    assert.equal(mock.timers.length, 3);
  });
});

for (const failure of ['create', 'append', 'click', 'remove'] as const) {
  test('download recovers after ' + failure + ' fails', async () => {
    const mock = mockDownloadEnvironment(failure);
    const a = setup();
    await withGlobals(mock.globals, () => a.download(single, 'test', false));
    assert.equal(a.feedback.message, 'Download failed: ' + mock.error.message);
    assert.ok(a.feedback.failed && !a.feedback.preparing);
    const retry = mockDownloadEnvironment();
    await withGlobals(retry.globals, () => a.download(single, 'test', false));
    assert.ok(!a.feedback.failed);
    assert.deepEqual(retry.events, ['create', 'append', 'click', 'remove']);
  });
}

test('a late file or error after reset cannot trigger a download or overwrite a later action', async () => {
  for (const fail of [false, true]) {
    const mock = mockDownloadEnvironment();
    await withGlobals(mock.globals, async () => {
      const file = deferred<ExportResult>();
      const a = setup(() => file.promise);
      const pending = a.download(preview, 'old', true);
      assert.ok(a.feedback.preparing);
      a.invalidate();
      await a.download(single, 'new', false);
      if (fail) file.reject(new Error('Cancelled'));
      else file.resolve(full.exported);
      await pending;
      assert.equal(mock.blobs.length, 1);
      assert.equal(a.feedback.message, 'Download started: bounceme-new-1.csv');
      assert.ok(!a.feedback.failed && !a.feedback.preparing);
    });
  }
});

test('clipboard item uses both new and cached file bytes, without decoding the cached source', async () => {
  const writes: string[] = [];
  class Item {
    constructor(readonly data: Record<string, Promise<Blob>>) {}
  }
  const clipboard = {
    async write(items: Item[]) {
      writes.push(await (await items[0]!.data['text/plain']!).text());
    },
  };
  await withGlobals({ navigator: { clipboard }, isSecureContext: true, ClipboardItem: Item }, async () => {
    let prepared = 0;
    const a = setup(async () => {
      prepared++;
      return full.exported;
    });
    await a.copy(binary);
    assert.deepEqual(writes, []);
    await a.copy(preview);
    const exported = {
      ...full.exported,
      get text(): string {
        throw new Error('Decoded cached text');
      },
    };
    await a.copy({ ...full, exported });
    assert.deepEqual(writes, [full.exported.text, full.exported.text]);
    assert.equal(a.feedback.message, '9,000 values copied to the clipboard.');
    assert.equal(prepared, 1);
  });
});

for (const path of ['item', 'text'] as const) {
  test(path + ' clipboard permission allows a prepared download but prevents a second write', async () => {
    const mock = mockDownloadEnvironment();
    const file = deferred<ExportResult>();
    const ready = deferred<string>();
    const permission = deferred<void>();
    let writes = 0;
    class Item {
      constructor(readonly data: Record<string, Promise<Blob>>) {}
    }
    const clipboard =
      path === 'item'
        ? {
            async write(items: Item[]) {
              writes++;
              ready.resolve(await (await items[0]!.data['text/plain']!).text());
              return permission.promise;
            },
          }
        : {
            writeText(text: string) {
              writes++;
              ready.resolve(text);
              return permission.promise;
            },
          };
    const a = setup(() => file.promise);
    await withGlobals(
      { ...mock.globals, navigator: { clipboard }, isSecureContext: true, ClipboardItem: Item },
      async () => {
        const copying = a.copy(preview);
        assert.equal(a.feedback.preparing, true);
        file.resolve(full.exported);
        assert.equal(await ready.promise, full.exported.text);
        assert.equal(a.feedback.preparing, false);
        assert.equal(a.feedback.message, '');
        await a.download(full, 'Test', true);
        assert.equal(await mock.blobs[0]!.text(), full.exported.text);
        assert.equal(a.feedback.copying, true);
        const duplicate = a.copy(full);
        if (path === 'text') permission.reject(new Error('Denied'));
        else permission.resolve();
        await Promise.all([copying, duplicate]);
        assert.equal(writes, 1);
        assert.equal(a.feedback.copying, false);
        assert.equal(a.feedback.failed, false);
        assert.equal(a.feedback.message, 'Download started: bounceme-test-9000-delta.csv');
      },
    );
  });
}

test('a late successful file after an immediate denial cannot clear the error', async () => {
  const file = deferred<ExportResult>();
  const a = setup(() => file.promise);
  const clipboard = {
    async write() {
      throw new Error('Denied');
    },
  };
  await withGlobals({ navigator: { clipboard }, isSecureContext: true, ClipboardItem: class {} }, async () => {
    await a.copy(preview);
    file.resolve(full.exported);
    await new Promise(done => setImmediate(done));
    assert.deepEqual(a.feedback, {
      message: 'Copy failed: Denied',
      failed: true,
      preparing: false,
      copying: false,
    });
  });
});

test('late preparation cannot write stale text after switching to another table', async () => {
  const file = deferred<ExportResult>();
  const a = setup(() => file.promise);
  const writes: string[] = [];
  const clipboard = {
    async writeText(text: string) {
      writes.push(text);
    },
  };
  await withGlobals({ navigator: { clipboard }, isSecureContext: true }, async () => {
    const copying = a.copy(preview);
    a.invalidate();
    await a.copy(single);
    file.resolve(full.exported);
    await copying;
    assert.deepEqual(writes, [single.exported.text]);
    assert.equal(a.feedback.message, '1 value copied to the clipboard.');
  });
});

test('a pending permission prompt cannot block a new table or clear a newer copy indicator', async () => {
  const first = deferred<void>(),
    second = deferred<void>();
  let writes = 0;
  const clipboard = {
    writeText() {
      return ++writes === 1 ? first.promise : second.promise;
    },
  };
  await withGlobals({ navigator: { clipboard }, isSecureContext: true }, async () => {
    const a = setup();
    const old = a.copy(single);
    await a.copy(single);
    assert.equal(writes, 1);
    a.invalidate();
    assert.equal(a.feedback.copying, false);
    const next = a.copy(single);
    assert.equal(writes, 2);
    first.reject(new Error('Old denial'));
    await old;
    assert.ok(a.feedback.copying && !a.feedback.failed);
    second.resolve();
    await next;
    assert.equal(a.feedback.message, '1 value copied to the clipboard.');
    assert.ok(!a.feedback.copying);
  });
});

test('worker failures and clipboard denials end preparation with actionable feedback', async () => {
  const clipboard = {
    async writeText() {
      throw new Error('Denied');
    },
  };
  await withGlobals({ navigator: { clipboard }, isSecureContext: true }, async () => {
    const a = setup(async () => {
      throw new Error('Worker stopped');
    });
    await a.copy(preview);
    assert.equal(a.feedback.message, 'Copy failed: Worker stopped');
    await a.download(preview, 'test', false);
    assert.equal(a.feedback.message, 'Download failed: Worker stopped');
    await a.copy(single);
    assert.equal(a.feedback.message, 'Copy failed: Denied');
    assert.ok(a.feedback.failed && !a.feedback.preparing && !a.feedback.copying);
    a.invalidate();
    assert.equal(a.feedback.message, '');
    assert.equal(a.feedback.failed, false);
  });
});

test('immediate clipboard rejection still observes a later cancelled export', async () => {
  const file = deferred<ExportResult>();
  const a = setup(() => file.promise);
  const clipboard = {
    async write() {
      throw new Error('Denied');
    },
  };
  await withGlobals({ navigator: { clipboard }, isSecureContext: true, ClipboardItem: class {} }, async () => {
    await a.copy(preview);
    assert.equal(a.feedback.message, 'Copy failed: Denied');
    file.reject(new Error('Cancelled'));
    await new Promise(done => setImmediate(done));
    assert.equal(a.feedback.message, 'Copy failed: Denied');
  });
});
