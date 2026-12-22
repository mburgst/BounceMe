import { bucketRange, plotIndex } from '../lib/sample-extrema';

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
  const recent = summaries.get(source) ?? [];
  const index = recent.findIndex(row => row.bucketCount === bucketCount);
  if (index >= 0) {
    const match = recent[index]!;
    if (index !== recent.length - 1) {
      recent.splice(index, 1);
      recent.push(match);
    }
    return match;
  }
  // A mounted chart can still hold a width that another plot evicted.
  const result =
    cached?.source === source && cached.bucketCount === bucketCount ? cached : buildSummary(source, bucketCount);
  recent.push(result);
  if (recent.length > 3) recent.shift();
  summaries.set(source, recent);
  return result;
}

function buildSummary(source: Int32Array, bucketCount: number) {
  const buckets: Bucket[] = [];
  const blocks = plotIndex(source, bucketCount);
  let minimum = Infinity;
  let maximum = -Infinity;
  for (let bucket = 0; bucket < bucketCount; bucket++) {
    const start = Math.floor((bucket * source.length) / bucketCount);
    const end = Math.floor(((bucket + 1) * source.length) / bucketCount);
    const { min, max } = bucketRange(source, blocks, start, end);
    if (min < minimum) minimum = min;
    if (max > maximum) maximum = max;
    buckets.push({ first: source[start]!, last: source[end - 1]!, min, max });
  }
  return { source, bucketCount, min: minimum, max: maximum, buckets };
}
