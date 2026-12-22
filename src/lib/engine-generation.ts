import { generationChanges, type GenerationIdentity as Identity } from './generation-identity';
import type { GenerationResult, GeneratorSettings } from './core';
import type { ExportSettings } from './export';
import { generationFields, type GenerationPatch, type WorkerSuccess } from './engine-protocol';
import type { ExtremaBatch } from './sample-extrema';
import { validateSamples, type CheckedSamples } from './engine-samples';

export interface Delivery extends CheckedSamples {
  generationId: number;
}
export interface Expectation {
  identity: Identity;
  settings: GeneratorSettings;
  format: ExportSettings;
  previewOnly: boolean;
}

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
    for (const field of generationFields) {
      if (required[field] && !Object.hasOwn(changes, field))
        throw new Error('Incomplete generation update: ' + field);
    }
    if (!Object.hasOwn(changes, 'startValue')) throw new Error('Missing generation anchor.');
    generation = { ...received.generation, ...changes };
  }

  return generation;
}

export function* readGeneration(
  data: WorkerSuccess,
  current: Expectation,
  batch: ExtremaBatch,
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
    !generationFields.every(
      key => generation[key] instanceof Int32Array && generation[key].length === pointCount,
    ) ||
    generation.startValue !== generation.absoluteValues[0] ||
    generation.startValue !== generation.values[0]
  )
    throw new Error('The worker returned invalid generation data.');
  const { min, max, ranges } = yield* validateSamples(generation, identity, current.settings, batch, received);
  return { identity, generation, generationId: data.generationId, min, max, ranges };
}
