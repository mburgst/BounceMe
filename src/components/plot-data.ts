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

export function summarize(source: Int32Array, bucketCount: number, cached?: PlotData): PlotData {
  if (cached?.source === source && cached.bucketCount === bucketCount) return cached;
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
  return { source, bucketCount, min: minimum, max: maximum, buckets };
}
