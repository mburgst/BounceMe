const blockSize = 128;
const minimumLength = 16_384;
// Keys identify immutable views, including their offsets. Never retain old generations.
const indexes = new WeakMap<Int32Array, Int32Array>();

function buildIndex(samples: Int32Array) {
  const blocks = new Int32Array(2 * Math.floor(samples.length / blockSize));
  for (let i = 0, pos = 0; i < blocks.length; i += 2) {
    const end = pos + blockSize;
    let min = samples[pos]!,
      max = min;
    for (pos++; pos < end; pos++) {
      const value = samples[pos]!;
      if (value < min) min = value;
      if (value > max) max = value;
    }
    blocks[i] = min;
    blocks[i + 1] = max;
  }
  indexes.set(samples, blocks);
  return blocks;
}

export function plotIndex(samples: Int32Array, bucketCount: number) {
  if (samples.length < minimumLength || samples.length < bucketCount * blockSize) return;
  return indexes.get(samples) ?? buildIndex(samples);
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
