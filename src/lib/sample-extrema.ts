const blockSize = 128;
export const scanSize = blockSize * 128;
// Keys identify immutable views, including their offsets. Never retain old generations.
const indexes = new WeakMap<Int32Array, Int32Array>();

export function indexedBlocks(samples: Int32Array) {
  return indexes.get(samples);
}

export type MeasureRange = (start: number, end: number) => { min: number; max: number };

/** Scan complete blocks and the final tail in one pass. Each slice starts on a block boundary. */
function measureBlocks(
  samples: Int32Array,
  blocks: Int32Array,
  start: number,
  end: number,
  measure?: MeasureRange,
) {
  let min = Infinity,
    max = -Infinity;
  for (let pos = start; pos < end; pos += blockSize) {
    const stop = Math.min(end, pos + blockSize);
    const part = measure ? measure(pos, stop) : bucketRange(samples, undefined, pos, stop);
    if (part.min < min) min = part.min;
    if (part.max > max) max = part.max;
    if (stop - pos === blockSize) {
      const i = 2 * (pos / blockSize);
      blocks[i] = part.min;
      blocks[i + 1] = part.max;
    }
  }
  return { min, max };
}

function allocate(samples: Int32Array) {
  return new Int32Array(2 * Math.floor(samples.length / blockSize));
}

/** Unfinished and rejected deliveries never make their blocks visible to a plot. */
export class ExtremaBatch {
  private pending = new Map<Int32Array, Int32Array>();

  scanner(samples: Int32Array, measure?: MeasureRange) {
    if (samples.length < scanSize) return;
    const blocks = allocate(samples);
    this.pending.set(samples, blocks);
    return (start: number, end: number) => measureBlocks(samples, blocks, start, end, measure);
  }

  commit() {
    for (const [samples, blocks] of this.pending) indexes.set(samples, blocks);
  }
}

export function plotIndex(samples: Int32Array, bucketCount: number) {
  if (samples.length < scanSize || samples.length < bucketCount * blockSize) return;
  const cached = indexedBlocks(samples);
  if (cached) return cached;
  // Direct callers can supply immutable data outside the worker delivery path.
  const blocks = allocate(samples);
  measureBlocks(samples, blocks, 0, samples.length);
  indexes.set(samples, blocks);
  return blocks;
}

/** Exact range over [start, end). Only complete, aligned blocks may use the index. */
export function bucketRange(samples: Int32Array, blocks: Int32Array | undefined, start: number, end: number) {
  let min = Infinity,
    max = -Infinity,
    pos = start;
  if (blocks) {
    while (pos < end && pos % blockSize) {
      const value = samples[pos++]!;
      if (value < min) min = value;
      if (value > max) max = value;
    }
    while (pos + blockSize <= end) {
      const i = 2 * (pos / blockSize);
      if (blocks[i]! < min) min = blocks[i]!;
      if (blocks[i + 1]! > max) max = blocks[i + 1]!;
      pos += blockSize;
    }
  }
  while (pos < end) {
    const value = samples[pos++]!;
    if (value < min) min = value;
    if (value > max) max = value;
  }
  return { min, max };
}
