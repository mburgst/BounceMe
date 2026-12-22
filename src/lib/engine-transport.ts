import type { GenerationResult } from './core';
import type { ExportResult } from './export';
import type { EngineResponse, EngineSnapshot, EngineTransportSnapshot, GenerationPatch } from './engine-task';

export interface GenerationTransferState {
  generation: GenerationResult;
  generationId: number;
}

function reuseBuffer(
  key: keyof GenerationResult,
  patch: GenerationPatch,
  next: GenerationResult,
  previous?: GenerationResult,
) {
  if (key === 'pattern1Values' || key === 'pattern2Values') {
    const other = key === 'pattern1Values' ? 'pattern2Values' : 'pattern1Values';
    if (next[key] === next[other] && next[key] === previous?.[other]) {
      patch.sharedPreview = other;
      return true;
    }
  }
  if (key === 'absoluteValues') {
    if (next[key] === next.pattern1Values) {
      patch.absoluteFrom = 'pattern1Values';
      return true;
    }
    if (next[key] === next.pattern2Values) {
      patch.absoluteFrom = 'pattern2Values';
      return true;
    }
  }
  if (key === 'values' && next[key] === next.absoluteValues) {
    patch.valuesFromAbsolute = true;
    return true;
  }
  return false;
}

/**
 * Prepare a worker reply without detaching its cached generation. Commit the
 * returned state only after postMessage succeeds. Export-only replies contain
 * no generation arrays, preserving the main thread's plot caches.
 */
export function prepareEngineResponse(
  id: number,
  snapshot: EngineSnapshot,
  previous?: GenerationTransferState,
): {
  response: Extract<EngineResponse, { ok: true }>;
  transfer: ArrayBuffer[];
  state: GenerationTransferState;
} {
  const changed = !previous || previous.generation !== snapshot.generation;
  const generationId = (previous?.generationId ?? 0) + Number(changed);
  const transfer: ArrayBuffer[] = [];
  let generation: GenerationResult | null = null;
  let patch: GenerationPatch | undefined;
  if (changed) {
    // EngineSession never mutates a published array. Identity is sufficient to
    // reuse it on the receiving side, even after an intervening failed export.
    const next = snapshot.generation;
    const changes: Partial<GenerationResult> = { startValue: next.startValue };
    const fields = ['pattern1Values', 'pattern2Values', 'absoluteValues', 'values'] as const;
    const copies = new Map<Int32Array, Int32Array>();
    // On a partial update an unchanged preview may already contain the new output.
    if (previous && fields.some(key => next[key] === previous.generation[key])) {
      patch = { baseId: previous.generationId, changes };
    }
    for (const key of fields) {
      if (next[key] === previous?.generation[key]) continue;
      if (patch && reuseBuffer(key, patch, next, previous?.generation)) continue;
      let copy = copies.get(next[key]);
      if (!copy) {
        copy = next[key].slice();
        copies.set(next[key], copy);
        transfer.push(copy.buffer as ArrayBuffer);
      }
      changes[key] = copy;
    }
    if (!patch) generation = changes as GenerationResult;
  }
  // exportData creates an independent ArrayBuffer, never a shared buffer.
  transfer.push(snapshot.exported.bytes.buffer as ArrayBuffer);
  // The transferred bytes already contain the complete text export. Only the
  // bounded preview belongs in the message as a string.
  return {
    response: { id, ok: true, generationId, patch, snapshot: packSnapshot(snapshot, generation) },
    transfer,
    state: { generation: snapshot.generation, generationId },
  };
}

/** Neither worker messages nor the file cache should read or retain a lazy source string. */
export function packSnapshot(
  snapshot: EngineSnapshot,
  generation: GenerationResult | null,
): EngineTransportSnapshot {
  const { bytes, fileExtension, mimeType, actualElementType, isBinary } = snapshot.exported;
  return { ...snapshot, generation, exported: { bytes, fileExtension, mimeType, actualElementType, isBinary } };
}

function restoreExportResult(
  exported: EngineTransportSnapshot['exported'],
  previewText: string,
  previewLimited: boolean,
): ExportResult {
  const bytes = exported.bytes;
  // Binary text is a bounded hex dump. Complete text previews also need no
  // decoding. A long source is decoded only if a caller requests its full text.
  let text = exported.isBinary || !previewLimited ? previewText : undefined;
  return {
    ...exported,
    get text() {
      return (text ??= new TextDecoder().decode(bytes));
    },
    set text(value: string) {
      text = value;
    },
  };
}

/** Preserve the public snapshot API without eagerly duplicating a long source. */
export function restoreEngineSnapshot(
  snapshot: EngineTransportSnapshot,
  generation: GenerationResult,
): EngineSnapshot {
  return {
    ...snapshot,
    generation,
    exported: restoreExportResult(
      snapshot.exported,
      snapshot.previewText,
      snapshot.previewLimited && !snapshot.deferred,
    ),
  };
}
