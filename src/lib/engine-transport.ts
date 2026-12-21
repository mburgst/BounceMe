import type { GenerationResult } from './core';
import type { ExportResult } from './export';
import type { EngineResponse, EngineSnapshot, EngineTransportSnapshot } from './engine-task';

export interface GenerationTransferState {
  generation: GenerationResult;
  generationId: number;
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
  const generationId = changed ? (previous?.generationId ?? 0) + 1 : previous.generationId;
  const generation = changed
    ? {
        ...snapshot.generation,
        values: snapshot.generation.values.slice(),
        absoluteValues: snapshot.generation.absoluteValues.slice(),
        pattern1Values: snapshot.generation.pattern1Values.slice(),
        pattern2Values: snapshot.generation.pattern2Values.slice(),
      }
    : null;
  const transfer: ArrayBuffer[] = generation
    ? [
        generation.values.buffer,
        generation.absoluteValues.buffer,
        generation.pattern1Values.buffer,
        generation.pattern2Values.buffer,
      ]
    : [];
  // exportData creates an independent ArrayBuffer, never a shared buffer.
  transfer.push(snapshot.exported.bytes.buffer as ArrayBuffer);
  // The transferred bytes already contain the complete text export. Only the
  // bounded preview belongs in the message as a string.
  const { bytes, fileExtension, mimeType, actualElementType, isBinary } = snapshot.exported;
  const exported = { bytes, fileExtension, mimeType, actualElementType, isBinary };
  return {
    response: { id, ok: true, generationId, snapshot: { ...snapshot, generation, exported } },
    transfer,
    state: { generation: snapshot.generation, generationId },
  };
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
    exported: restoreExportResult(snapshot.exported, snapshot.previewText, snapshot.previewLimited),
  };
}
