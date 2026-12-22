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
const integerFormat = new Intl.NumberFormat('en-US');
export function createExportActions(
  feedback: Feedback,
  materialize: (current: () => boolean) => Promise<ExportResult>,
) {
  const tracker = createActionTracker();

  function begin(deferred: boolean, copying = false) {
    feedback.copying = copying;
    feedback.preparing = deferred;
    feedback.message = deferred ? 'Preparing full export ...' : '';
    feedback.failed = false;
    return tracker.begin();
  }

  function invalidate() {
    tracker.invalidate();
    feedback.copying = false;
    feedback.preparing = false;
    feedback.message = '';
    feedback.failed = false;
  }

  async function copy(snapshot: EngineSnapshot) {
    if (snapshot.exported.isBinary || feedback.copying) return;
    const current = begin(snapshot.deferred, true);
    try {
      const outcome = await observeCurrentAction(
        () =>
          copyText(
            snapshot.previewLimited
              ? () => (snapshot.deferred ? materialize(current) : Promise.resolve(snapshot.exported))
              : snapshot.exported.text,
          ),
        current,
      );
      if (outcome?.ok) {
        const count = snapshot.generation.values.length;
        feedback.message =
          integerFormat.format(count) + (count === 1 ? ' value' : ' values') + ' copied to the clipboard.';
      } else if (outcome) {
        feedback.failed = true;
        feedback.message =
          'Copy failed: ' + (outcome.error instanceof Error ? outcome.error.message : String(outcome.error));
      }
    } finally {
      if (current()) {
        feedback.preparing = false;
        feedback.copying = false;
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
