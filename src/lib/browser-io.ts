import type { ExportResult } from './export';

function byteBlob(bytes: Uint8Array, mimeType: string) {
  // A local ArrayBuffer view needs no preliminary byte copy: Blob snapshots the
  // exact subrange. Retain a defensive copy for shared or foreign backing stores.
  const part =
    bytes.buffer instanceof ArrayBuffer
      ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      : new Uint8Array(bytes);
  return new Blob([part], { type: mimeType });
}

/** Trigger a user-requested download using Blob's immutable byte snapshot. */
export function saveDownload(bytes: Uint8Array, fileName: string, mimeType: string): void {
  const blob = byteBlob(bytes, mimeType);
  const url = URL.createObjectURL(blob);
  let link: HTMLAnchorElement | undefined;
  try {
    link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.style.display = 'none';
    document.body.append(link);
    link.click();
  } finally {
    try {
      link?.remove();
    } finally {
      // Keep the URL alive long enough for the browser to consume the click.
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }
}

/** The UI can show the original browser rejection, including permission errors. */
export async function copyText(
  source: string | (() => Promise<Pick<ExportResult, 'bytes' | 'text'>>),
): Promise<void> {
  const clipboard = globalThis.navigator?.clipboard;
  if (globalThis.isSecureContext && clipboard) {
    // WebKit requires starting the write in the original click handler.
    if (
      typeof source !== 'string' &&
      typeof clipboard.write === 'function' &&
      typeof ClipboardItem === 'function'
    ) {
      const contents = source().then(file => byteBlob(file.bytes, 'text/plain'));
      // If the browser rejects access first, still observe a later cancellation.
      void contents.catch(() => undefined);
      return clipboard.write([new ClipboardItem({ 'text/plain': contents })]);
    }
    if (typeof clipboard.writeText === 'function') {
      return clipboard.writeText(typeof source === 'string' ? source : (await source()).text);
    }
  }
  throw new Error(
    'Copying requires HTTPS or localhost and an available Clipboard API. ' +
      'You can also save the generated text as a file.',
  );
}
