import { previewPlan } from './export/preview';
import { binaryPreview, encodeBinary } from './export/binary';
import { generationChanges, type GenerationIdentity as Identity } from './generation-identity';
import type { GenerationResult, GeneratorSettings } from './core';
import type { EngineResponse, EngineTransportSnapshot, GenerationPatch } from './engine-task';
import { type ExportSettings, validateExport, exportMetadata, valueRange } from './export/settings';
import { restoreEngineSnapshot } from './engine-transport';
import { matchesSource } from './export';

type WorkerSuccess = Extract<EngineResponse, { ok: true }>;
export interface Delivery {
  identity: Identity;
  generation: GenerationResult;
  generationId: number;
  ranges: Map<Int32Array, ReturnType<typeof valueRange>>;
  min: number;
  max: number;
}
export interface Expectation {
  identity: Identity;
  settings: GeneratorSettings;
  format: ExportSettings;
  previewOnly: boolean;
}

const fields = ['pattern1Values', 'pattern2Values', 'absoluteValues', 'values'] as const;

function sharedPreview(source: string, before: Delivery, identity: Identity, changes: Partial<GenerationResult>) {
  const a = source === 'pattern1Values';
  if (
    (!a && source !== 'pattern2Values') ||
    identity.keyA !== identity.keyB ||
    identity.keyA !== (a ? before.identity.keyA : before.identity.keyB) ||
    Object.hasOwn(changes, 'pattern1Values') ||
    Object.hasOwn(changes, 'pattern2Values')
  ) {
    throw new Error('Invalid shared preview.');
  }
  changes[a ? 'pattern2Values' : 'pattern1Values'] = before.generation[a ? 'pattern1Values' : 'pattern2Values'];
}

function resolveOutput(
  patch: GenerationPatch,
  identity: Identity,
  received: Delivery,
  changes: Partial<GenerationResult>,
) {
  const { absoluteFrom, valuesFromAbsolute } = patch;
  if (absoluteFrom !== undefined) {
    const expected = identity.output === 'a' ? 'pattern1Values' : 'pattern2Values';
    // Transport names A first when both previews use the very same array.
    const shared = absoluteFrom === 'pattern1Values' && identity.keyA === identity.keyB;
    if (
      identity.output === 'mix' ||
      (absoluteFrom !== expected && !shared) ||
      Object.hasOwn(changes, 'absoluteValues')
    )
      throw new Error('Invalid pattern reference.');
    changes.absoluteValues = changes[absoluteFrom] ?? received.generation[absoluteFrom];
  }
  if (valuesFromAbsolute !== undefined) {
    if (valuesFromAbsolute !== true || identity.delta || Object.hasOwn(changes, 'values'))
      throw new Error('Invalid output reference.');
    changes.values = changes.absoluteValues ?? received.generation.absoluteValues;
  }
}

/** Expand references only after checking the base generation and required fields. */
function resolveGeneration(data: WorkerSuccess, identity: Identity, received?: Delivery) {
  let generation = data.snapshot.generation;
  if (data.patch !== undefined) {
    const patch = data.patch;
    if (!patch || !received || generation !== null || patch.baseId !== received.generationId || !patch.changes) {
      throw new Error('The worker update references a stale generation.');
    }
    const changes = { ...patch.changes };
    if (patch.sharedPreview !== undefined) sharedPreview(patch.sharedPreview, received, identity, changes);
    resolveOutput(patch, identity, received, changes);
    const required = generationChanges(received.identity, identity);
    for (const field of fields) {
      if (required[field] && !Object.hasOwn(changes, field))
        throw new Error('Incomplete generation update: ' + field);
    }
    if (!Object.hasOwn(changes, 'startValue')) throw new Error('Missing generation anchor.');
    generation = { ...received.generation, ...changes };
  }

  return generation;
}

function* readGeneration(
  data: WorkerSuccess,
  current: Expectation,
  received?: Delivery,
): Generator<void, Delivery> {
  const {
    identity,
    settings: { pointCount },
  } = current;
  if (!Number.isSafeInteger(data.generationId) || data.generationId < 1 || !data.snapshot) {
    throw new Error('Invalid worker generation identifier.');
  }
  const generation = resolveGeneration(data, identity, received);
  if (generation === null) {
    if (
      !received ||
      received.generationId !== data.generationId ||
      received.identity.generationKey !== identity.generationKey
    )
      throw new Error('The worker referenced a missing or mismatched generation.');
    return received;
  }
  if (
    data.generationId !== (received?.generationId ?? 0) + 1 ||
    !generation ||
    !fields.every(key => generation[key] instanceof Int32Array && generation[key].length === pointCount) ||
    generation.startValue !== generation.absoluteValues[0] ||
    generation.startValue !== generation.values[0]
  )
    throw new Error('The worker returned invalid generation data.');
  const { min, max, ranges } = yield* validateSamples(generation, current, received);
  return { identity, generation, generationId: data.generationId, min, max, ranges };
}

// The engine checks its time budget between blocks. Keep the hot loops synchronous.
const blockSize = 16_384;
function* scan(count: number, check: (start: number, end: number) => void) {
  for (let start = 0; start < count; start += blockSize) {
    check(start, Math.min(start + blockSize, count));
    if (count >= blockSize) yield;
  }
}

function* sampleRange(values: Int32Array) {
  if (values.length < blockSize) return valueRange(values);
  let min = Infinity,
    max = -Infinity;
  yield* scan(values.length, (start, end) => {
    const part = valueRange(values.subarray(start, end));
    min = Math.min(min, part.min);
    max = Math.max(max, part.max);
  });
  return { min, max };
}

function* validateSelection(
  identity: Identity,
  { pattern1Values: a, pattern2Values: b, absoluteValues }: GenerationResult,
) {
  const selected = identity.output === 'mix' ? null : identity.output === 'a' ? a : b;
  if (selected && selected !== absoluteValues) {
    yield* scan(absoluteValues.length, (start, end) => {
      for (let i = start; i < end; i++) {
        if (selected[i] !== absoluteValues[i]) throw new Error('Inconsistent generation values.');
      }
    });
  }
}

function* validateSamples(
  generation: GenerationResult,
  { identity, settings: { minimum, maximum } }: Expectation,
  received?: Delivery,
) {
  const { values, absoluteValues, pattern1Values: a, pattern2Values: b } = generation;
  yield* validateSelection(identity, generation);
  // Only immutable arrays from the immediately preceding delivery can be reused.
  // A new buffer is always scanned even if all of its settings look familiar.
  const ranges: Delivery['ranges'] = new Map();
  for (const samples of new Set([a, b, absoluteValues])) {
    const range = received?.ranges.get(samples) ?? (yield* sampleRange(samples));
    if (range.min < minimum || range.max > maximum) throw new Error('Inconsistent generation values.');
    ranges.set(samples, range);
  }
  if (
    received &&
    values === received.generation.values &&
    absoluteValues === received.generation.absoluteValues &&
    identity.delta === received.identity.delta
  ) {
    return { min: received.min, max: received.max, ranges };
  }
  if (values === absoluteValues && !identity.delta) return { ...ranges.get(absoluteValues)!, ranges };
  return { ...(yield* validateDifferences(values, absoluteValues, identity.delta)), ranges };
}

function* validateDifferences(values: Int32Array, absolute: Int32Array, delta: boolean) {
  let min = values[0]!,
    max = min;
  yield* scan(values.length, (start, end) => {
    for (let i = Math.max(start, 1); i < end; i++) {
      const v = values[i]!;
      if (v !== absolute[i]! - (delta ? absolute[i - 1]! : 0)) throw new Error('Inconsistent generation values.');
      if (v < min) min = v;
      if (v > max) max = v;
    }
  });
  return { min, max };
}

function* validateBinary(bytes: Uint8Array, values: Int32Array, width: number) {
  const count = values.length;
  if (bytes.length !== count * width) throw new Error('Invalid binary size.');
  const data = new DataView(bytes.buffer);
  yield* scan(count, (start, end) => {
    for (let i = start; i < end; i++) {
      const n = values[i]!;
      if (
        width === 1
          ? bytes[i] !== (n & 255)
          : width === 2
            ? data.getUint16(i * 2, true) !== (n & 65535)
            : data.getInt32(i * 4, true) !== n
      )
        throw new Error('Binary data does not match the waveform.');
    }
  });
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
  if (!(yield* matchesSource(values.subarray(0, shown), format, actualElementType, text)))
    throw new Error('Source preview does not match the waveform.');
  if (deferred) return;
  const valid = limited
    ? yield* matchesSource(values, format, actualElementType, bytes)
    : bytes.length === text.length && new TextDecoder().decode(bytes) === text;
  if (!valid) throw new Error('Source download does not match the waveform.');
}

/** Commit the next generation only after both waveform and export have passed validation. */
export function* checkDelivery(data: WorkerSuccess, current: Expectation, previous?: Delivery) {
  const delivery = yield* readGeneration(data, current, previous);
  yield* validateFile(data.snapshot, delivery, current);
  return { delivery, snapshot: restoreEngineSnapshot(data.snapshot, delivery.generation) };
}

/** Synchronous adapter for offline checks. The browser schedules the same checks in slices. */
export function readDelivery(data: WorkerSuccess, current: Expectation, previous?: Delivery) {
  const checks = checkDelivery(data, current, previous);
  for (;;) {
    const step = checks.next();
    if (step.done) return step.value;
  }
}
