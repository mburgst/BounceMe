import { formatInteger } from './number-format';
import { copyText, saveDownload } from '../lib/browser-io';
import type { EngineSnapshot } from '../lib/engine-task';
import type { ExportResult } from '../lib/export';
import { createActionTracker, observeCurrentAction } from './action-state';

interface Feedback {
  preparing: boolean;
  copying: boolean;
  message: string;
  failed: boolean;
}
export function createExportActions(
  feedback: Feedback,
  materialize: (current: () => boolean) => Promise<ExportResult>,
) {
  const tracker = createActionTracker();
  // A download can supersede copy feedback without settling the clipboard write.
  let activeCopy: (() => boolean) | undefined;

  function begin(deferred: boolean) {
    feedback.preparing = deferred;
    feedback.message = deferred ? 'Preparing full export ...' : '';
    feedback.failed = false;
    return tracker.begin();
  }

  function invalidate() {
    tracker.invalidate();
    activeCopy = undefined;
    feedback.copying = false;
    feedback.preparing = false;
    feedback.message = '';
    feedback.failed = false;
  }

  async function copyFile(snapshot: EngineSnapshot, current: () => boolean) {
    if (!snapshot.deferred) return snapshot.exported;
    const file = await materialize(current);
    if (!current()) throw new Error('Export cancelled.');
    // The full file is available for download even if permission to copy it
    // is still pending. Keep Copy disabled until the write settles.
    feedback.preparing = false;
    feedback.message = '';
    return file;
  }

  async function copy(snapshot: EngineSnapshot) {
    if (snapshot.exported.isBinary || feedback.copying) return;
    const current = begin(snapshot.deferred);
    activeCopy = current;
    feedback.copying = true;
    try {
      const outcome = await observeCurrentAction(
        () => copyText(snapshot.previewLimited ? () => copyFile(snapshot, current) : snapshot.exported.text),
        current,
      );
      if (!current() || !outcome) return;
      if (outcome.ok) {
        const count = snapshot.generation.values.length;
        feedback.message =
          formatInteger(count) + (count === 1 ? ' value' : ' values') + ' copied to the clipboard.';
      } else {
        feedback.failed = true;
        feedback.message =
          'Copy failed: ' + (outcome.error instanceof Error ? outcome.error.message : String(outcome.error));
      }
    } finally {
      if (activeCopy === current) {
        activeCopy = undefined;
        feedback.copying = false;
      }
      if (current()) {
        // A permission denial can arrive before the worker reply.
        tracker.invalidate();
        feedback.preparing = false;
      }
    }
  }

  async function download(snapshot: EngineSnapshot, name: string, delta: boolean) {
    const current = begin(snapshot.deferred);
    const slug = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    const fileName =
      'bounceme-' +
      slug +
      '-' +
      snapshot.generation.values.length +
      (delta ? '-delta' : '') +
      snapshot.exported.fileExtension;
    try {
      const file = snapshot.deferred ? await materialize(current) : snapshot.exported;
      if (!current()) return;
      saveDownload(file.bytes, fileName, file.mimeType);
      feedback.message = 'Download started: ' + fileName;
    } catch (reason) {
      if (!current()) return;
      feedback.failed = true;
      feedback.message = 'Download failed: ' + (reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (current()) feedback.preparing = false;
    }
  }
  return { invalidate, copy, download };
}
