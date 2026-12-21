interface Bucket {
  first: number;
  last: number;
  min: number;
  max: number;
}
export interface PlotData {
  source: Int32Array;
  bucketCount: number;
  min: number;
  max: number;
  buckets: Bucket[];
}

// The same immutable samples can appear in the main graph, a preview and the mixer.
// Weak keys release obsolete waveforms. Resizing keeps at most three resolutions.
const summaries = new WeakMap<Int32Array, PlotData[]>();

export function summarize(source: Int32Array, bucketCount: number, cached?: PlotData): PlotData {
  if (cached?.source === source && cached.bucketCount === bucketCount) return cached;
  const recent = summaries.get(source) ?? [];
  const match = recent.find(row => row.bucketCount === bucketCount);
  if (match) return match;
  const buckets: Bucket[] = [];
  let minimum = Infinity;
  let maximum = -Infinity;
  for (let bucket = 0; bucket < bucketCount; bucket++) {
    const start = Math.floor((bucket * source.length) / bucketCount);
    const end = Math.floor(((bucket + 1) * source.length) / bucketCount);
    let min = Infinity;
    let max = -Infinity;
    for (let index = start; index < end; index++) {
      const value = source[index]!;
      if (value < min) min = value;
      if (value > max) max = value;
    }
    if (min < minimum) minimum = min;
    if (max > maximum) maximum = max;
    buckets.push({ first: source[start]!, last: source[end - 1]!, min, max });
  }
  const result = { source, bucketCount, min: minimum, max: maximum, buckets };
  recent.push(result);
  if (recent.length > 3) recent.shift();
  summaries.set(source, recent);
  return result;
}
