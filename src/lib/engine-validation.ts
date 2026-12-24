import { previewKey, previewPlan } from './export/preview';
import { binaryPreview, encodeBinary } from './export/binary';
import { type ExportSettings, validateExport, exportMetadata } from './export/settings';
import { matchesSource } from './export';
import { restoreEngineSnapshot } from './engine-transport';
import type { WorkerSuccess, EngineTransportSnapshot } from './engine-protocol';
import { readGeneration, type Delivery, type Expectation } from './engine-generation';
import { ExtremaBatch } from './sample-extrema';
import { validateBinary } from './engine-samples';

export type { Delivery, Expectation } from './engine-generation';

// Only an export-only reply can reuse the same Delivery. Cache one bounded
// string per live delivery, without retaining its snapshot or download bytes.
const previews = new WeakMap<Delivery, { key: string; text: string }>();

function alreadyChecked(delivery: Delivery, key: string, text: string) {
  const prior = previews.get(delivery);
  return prior?.key === key && prior.text === text;
}

function validateMetadata(
  snapshot: EngineTransportSnapshot,
  { generation: { values }, min, max }: Delivery,
  format: ExportSettings,
) {
  if (
    min !== snapshot.min ||
    max !== snapshot.max ||
    !Number.isFinite(snapshot.computeMs) ||
    snapshot.computeMs < 0
  )
    throw new Error('Invalid result statistics.');
  const { actualElementType } = validateExport(values, format, { min, max });
  const meta = exportMetadata(format.format);
  const file = snapshot.exported;
  if (
    !file ||
    file.actualElementType !== actualElementType ||
    file.fileExtension !== meta.fileExtension ||
    file.mimeType !== meta.mimeType ||
    file.isBinary !== meta.isBinary
  )
    throw new Error('Unexpected export type.');
  return { actualElementType, meta };
}

function validatePreview(
  snapshot: EngineTransportSnapshot,
  shown: number,
  limited: boolean,
  deferred: boolean,
  fileBytes: number,
) {
  const {
    previewText: text,
    exported: { bytes },
  } = snapshot;
  if (
    snapshot.deferred !== deferred ||
    snapshot.previewSampleCount !== shown ||
    snapshot.previewLimited !== limited ||
    typeof text !== 'string' ||
    text.length < shown * 2 ||
    !text.endsWith('\n') ||
    text.length > shown * 32 + 4096
  )
    throw new Error('Invalid export preview.');
  if (
    !(bytes instanceof Uint8Array) ||
    !(bytes.buffer instanceof ArrayBuffer) ||
    snapshot.fileBytes !== fileBytes ||
    bytes.byteLength !== bytes.buffer.byteLength ||
    deferred !== (bytes.length === 0)
  )
    throw new Error('Invalid export payload.');
}

function* validateFile(
  snapshot: EngineTransportSnapshot,
  delivery: Delivery,
  { format, previewOnly }: Expectation,
) {
  const { values } = delivery.generation;
  const { actualElementType, meta } = validateMetadata(snapshot, delivery, format);
  const { bytes } = snapshot.exported;
  const { width, shown, limited, binaryBytes } = previewPlan(values.length, actualElementType, meta.isBinary);
  const deferred = previewOnly && limited;
  const text = snapshot.previewText;
  validatePreview(snapshot, shown, limited, deferred, meta.isBinary ? binaryBytes : bytes.byteLength);
  if (meta.isBinary) {
    if (!deferred) yield* validateBinary(bytes, values, width);
    // Complete bytes have already been checked. A deferred preview has no payload.
    const prefix = deferred ? encodeBinary(values, width, shown * width) : bytes;
    if (text !== binaryPreview(prefix, actualElementType, values.length))
      throw new Error('Invalid binary preview.');
    return;
  }
  // A limited source is a standalone program. Its closing syntax and even
  // its Java array length can differ from the beginning of the full file.
  const key = previewKey(format, actualElementType);
  const verified = limited && !deferred && alreadyChecked(delivery, key, text);
  if (!verified && !(yield* matchesSource(values.subarray(0, shown), format, actualElementType, text)))
    throw new Error('Source preview does not match the waveform.');
  if (deferred) return { key, text };
  const valid = limited
    ? yield* matchesSource(values, format, actualElementType, bytes)
    : bytes.length === text.length && new TextDecoder().decode(bytes) === text;
  if (!valid) throw new Error('Source download does not match the waveform.');
}

/** Commit the next generation only after both waveform and export have passed validation. */
export function* checkDelivery(data: WorkerSuccess, current: Expectation, previous?: Delivery) {
  const batch = new ExtremaBatch();
  const delivery = yield* readGeneration(data, current, batch, previous);
  const preview = yield* validateFile(data.snapshot, delivery, current);
  const snapshot = restoreEngineSnapshot(data.snapshot, delivery.generation);
  batch.commit();
  if (preview) previews.set(delivery, preview);
  else previews.delete(delivery);
  return { delivery, snapshot };
}

/** Synchronous adapter for offline checks. The browser schedules the same checks in slices. */
export function readDelivery(data: WorkerSuccess, current: Expectation, previous?: Delivery) {
  const checks = checkDelivery(data, current, previous);
  for (;;) {
    const step = checks.next();
    if (step.done) return step.value;
  }
}
