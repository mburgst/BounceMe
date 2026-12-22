import type { GenerationResult, GeneratorSettings } from './core';
import type { GenerationIdentity as Identity } from './generation-identity';
import { scanSize as blockSize, type ExtremaBatch, type MeasureRange } from './sample-extrema';
import { valueRange } from './export/settings';

export interface CheckedSamples {
  identity: Identity;
  generation: GenerationResult;
  ranges: Map<Int32Array, ReturnType<typeof valueRange>>;
  min: number;
  max: number;
}

// The engine checks its time budget between blocks. Keep the hot loops synchronous.
function* scan(count: number, check: (start: number, end: number) => void) {
  for (let start = 0; start < count; start += blockSize) {
    check(start, Math.min(start + blockSize, count));
    if (count >= blockSize) yield;
  }
}

function* sampleRange(values: Int32Array, batch?: ExtremaBatch, measure?: MeasureRange) {
  const range = batch?.scanner(values, measure) ?? measure;
  if (!range && values.length < blockSize) return valueRange(values);
  let min = Infinity,
    max = -Infinity;
  yield* scan(values.length, (start, end) => {
    const part = range ? range(start, end) : valueRange(values.subarray(start, end));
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

export function* validateSamples(
  generation: GenerationResult,
  identity: Identity,
  { minimum, maximum }: GeneratorSettings,
  batch: ExtremaBatch,
  received?: CheckedSamples,
) {
  const { values, absoluteValues, pattern1Values: a, pattern2Values: b } = generation;
  yield* validateSelection(identity, generation);
  // Only immutable arrays from the immediately preceding delivery can be reused.
  // A new buffer is always scanned even if all of its settings look familiar.
  const ranges: CheckedSamples['ranges'] = new Map();
  for (const samples of new Set([a, b, absoluteValues])) {
    // A separate absolute mix used only to validate deltas is never plotted.
    const plotted = samples === a || samples === b || samples === values;
    const range = received?.ranges.get(samples) ?? (yield* sampleRange(samples, plotted ? batch : undefined));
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
  return { ...(yield* validateDifferences(values, absoluteValues, identity.delta, batch)), ranges };
}

function validateDifferences(values: Int32Array, absolute: Int32Array, delta: boolean, batch: ExtremaBatch) {
  return sampleRange(values, batch, (start, end) => {
    let min = Infinity,
      max = -Infinity;
    for (let i = start; i < end; i++) {
      const v = values[i]!;
      // readGeneration has already checked the first value against the anchor.
      if (i && v !== absolute[i]! - (delta ? absolute[i - 1]! : 0))
        throw new Error('Inconsistent generation values.');
      if (v < min) min = v;
      if (v > max) max = v;
    }
    return { min, max };
  });
}

export function* validateBinary(bytes: Uint8Array, values: Int32Array, width: number) {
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
