import type { GenerationResult } from './core';
import type { ExportResult } from './export';
import {
  generationFields,
  type WorkerSuccess,
  type EngineSnapshot,
  type EngineTransportSnapshot,
  type GenerationPatch,
} from './engine-protocol';

export interface GenerationTransferState {
  generation: GenerationResult;
  generationId: number;
}

function reuseBuffer(
  key: (typeof generationFields)[number],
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

function copyGeneration(
  next: GenerationResult,
  transfer: ArrayBuffer[],
  previous?: GenerationTransferState,
): GenerationResult | GenerationPatch {
  let patch: GenerationPatch | undefined;
  // EngineSession never mutates a published array. Identity is sufficient to
  // reuse it on the receiving side, even after an intervening failed export.
  const changes: Partial<GenerationResult> = { startValue: next.startValue };
  const copies = new Map<Int32Array, Int32Array>();
  // On a partial update an unchanged preview may already contain the new output.
  if (previous && generationFields.some(key => next[key] === previous.generation[key])) {
    patch = { baseId: previous.generationId, changes };
  }
  for (const key of generationFields) {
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
  // Without a patch the loop has copied every field.
  return patch ?? (changes as GenerationResult);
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
  response: WorkerSuccess;
  transfer: ArrayBuffer[];
  state: GenerationTransferState;
} {
  const changed = !previous || previous.generation !== snapshot.generation;
  const generationId = (previous?.generationId ?? 0) + Number(changed);
  const transfer: ArrayBuffer[] = [];
  const delivery = changed ? copyGeneration(snapshot.generation, transfer, previous) : undefined;
  // exportData creates an independent ArrayBuffer, never a shared buffer.
  transfer.push(snapshot.exported.bytes.buffer as ArrayBuffer);
  // The transferred bytes already contain the complete text export. Only the
  // bounded preview belongs in the message as a string.
  const response: WorkerSuccess =
    delivery && 'values' in delivery
      ? { id, ok: true, generationId, snapshot: packSnapshot(snapshot, delivery) }
      : { id, ok: true, generationId, patch: delivery, snapshot: packSnapshot(snapshot, null) };
  return {
    response,
    transfer,
    state: { generation: snapshot.generation, generationId },
  };
}

/** Neither worker messages nor the file cache should read or retain a lazy source string. */
export function packSnapshot<T extends GenerationResult | null>(
  snapshot: EngineSnapshot,
  generation: T,
): EngineTransportSnapshot<T> {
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
