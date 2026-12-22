import type { PlotData } from './plot-data';

export function plotBounds(width: number, height: number, compact: boolean) {
  // Leave room for the complete signed delta range without squeezing tick labels.
  const left = compact ? 5 : 76;
  const right = compact ? 5 : 17;
  const top = compact ? 7 : 15;
  const bottom = compact ? 7 : 29;
  const plotWidth = Math.max(1, width - left - right);
  const plotHeight = Math.max(1, height - top - bottom);
  return { width, height, compact, left, top, plotWidth, plotHeight };
}

export type Bounds = ReturnType<typeof plotBounds>;
type Range = Pick<PlotData, 'min' | 'max' | 'bucketCount'>;

export function plotScale({ top, left, compact, plotWidth, plotHeight }: Bounds, data?: Range) {
  let yMin = data?.min ?? 0;
  let yMax = data?.max ?? 1;
  if (yMin === yMax) {
    const pad = Math.max(1, Math.abs(yMin) * 0.08);
    yMin -= pad;
    yMax += pad;
  }
  const originalMin = yMin;
  const originalMax = yMax;
  const padding = (yMax - yMin) * (compact ? 0.04 : 0.07);
  yMin -= padding;
  yMax += padding;
  const count = data?.bucketCount ?? 0;
  const x = (index: number) => (count <= 1 ? left + plotWidth / 2 : left + (index * plotWidth) / (count - 1));
  const y = (value: number) => top + ((yMax - value) / (yMax - yMin)) * plotHeight;
  return { x, y, yMin, yMax, originalMin, originalMax };
}
