/** Trigger a user-requested download using Blob's immutable byte snapshot. */
export function saveDownload(bytes: Uint8Array, fileName: string, mimeType: string): void {
  // A local ArrayBuffer view needs no preliminary byte copy: Blob snapshots the
  // exact subrange. Retain a defensive copy for shared or foreign backing stores.
  const part =
    bytes.buffer instanceof ArrayBuffer
      ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      : new Uint8Array(bytes);
  const blob = new Blob([part], { type: mimeType });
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
export async function copyText(text: string | Promise<string>): Promise<void> {
  const clipboard = globalThis.navigator?.clipboard;
  if (typeof text !== 'string') {
    // WebKit requires starting the write in the original click handler.
    if (
      globalThis.isSecureContext &&
      typeof clipboard?.write === 'function' &&
      typeof ClipboardItem === 'function'
    ) {
      const contents = text.then(value => new Blob([value], { type: 'text/plain' }));
      // If the browser rejects access first, still observe a later cancellation.
      void contents.catch(() => undefined);
      return clipboard.write([new ClipboardItem({ 'text/plain': contents })]);
    }
    text = await text;
  }
  if (!globalThis.isSecureContext || typeof clipboard?.writeText !== 'function') {
    throw new Error(
      'Copying requires HTTPS or localhost and an available Clipboard API. ' +
        'You can also save the generated text as a file.',
    );
  }
  await clipboard.writeText(text);
}
