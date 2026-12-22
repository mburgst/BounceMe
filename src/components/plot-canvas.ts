import type { PlotData } from './plot-data';
import { type Bounds, plotScale } from './plot-layout';

type Scale = ReturnType<typeof plotScale>;
export const format = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });

export function drawPlot(
  canvas: HTMLCanvasElement,
  bounds: Bounds,
  ratio: number,
  data: PlotData | undefined,
  color: string,
) {
  const { width, height } = bounds;
  const context = canvas.getContext('2d');
  if (!context) return;
  const bitmapWidth = Math.round(width * ratio);
  const bitmapHeight = Math.round(height * ratio);
  if (canvas.width !== bitmapWidth) canvas.width = bitmapWidth;
  if (canvas.height !== bitmapHeight) canvas.height = bitmapHeight;
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);
  const scale = plotScale(bounds, data);
  drawGrid(context, bounds, scale, data);
  if (data) drawWaveform(context, bounds, scale, data, color);
}

function drawGrid(
  context: CanvasRenderingContext2D,
  { left, top, plotWidth, plotHeight, compact }: Bounds,
  { yMin, yMax, originalMin, originalMax, y }: Scale,
  data: PlotData | undefined,
) {
  context.lineWidth = 1;
  // A data-only redraw retains the context; restore the grid's line defaults.
  context.lineCap = 'butt';
  context.lineJoin = 'miter';
  context.strokeStyle = compact ? '#26344480' : '#293a4d80';
  const gridRows = compact ? 2 : 4;
  for (let row = 0; row <= gridRows; row++) {
    const rowY = top + (row * plotHeight) / gridRows;
    context.beginPath();
    context.moveTo(left, rowY);
    context.lineTo(left + plotWidth, rowY);
    context.stroke();
  }
  if (!compact) {
    for (let column = 0; column <= 8; column++) {
      const x = left + (column * plotWidth) / 8;
      context.beginPath();
      context.moveTo(x, top);
      context.lineTo(x, top + plotHeight);
      context.stroke();
    }
    if (yMin < 0 && yMax > 0) {
      context.strokeStyle = '#71849788';
      context.setLineDash([4, 4]);
      context.beginPath();
      context.moveTo(left, y(0));
      context.lineTo(left + plotWidth, y(0));
      context.stroke();
      context.setLineDash([]);
    }
    context.fillStyle = '#7e93a8';
    context.font = '10px ui-monospace, SFMono-Regular, Consolas, monospace';
    context.textAlign = 'right';
    context.textBaseline = 'middle';
    if (data) {
      for (const value of [originalMax, (originalMin + originalMax) / 2, originalMin]) {
        context.fillText(format.format(value), left - 9, y(value), left - 12);
      }
      context.textBaseline = 'top';
      context.textAlign = 'left';
      context.fillText('0', left, top + plotHeight + 11);
      context.textAlign = 'right';
      context.fillText(format.format(data.source.length - 1), left + plotWidth, top + plotHeight + 11);
    }
    context.textAlign = 'center';
    context.textBaseline = 'top';
    context.fillText('SAMPLE INDEX', left + plotWidth / 2, top + plotHeight + 11);
  }
}

function drawWaveform(
  context: CanvasRenderingContext2D,
  { left, top, plotWidth, plotHeight, compact }: Bounds,
  { x, y }: Scale,
  data: PlotData,
  color: string,
) {
  const count = data.bucketCount;
  context.beginPath();
  if (count === 1) {
    context.moveTo(left, y(data.buckets[0]!.first));
    context.lineTo(left + plotWidth, y(data.buckets[0]!.first));
  } else {
    context.moveTo(x(0), y(data.buckets[0]!.first));
    for (let index = 1; index < count; index++) {
      context.lineTo(x(index), y(data.buckets[index]!.first));
    }
  }
  context.lineTo(left + plotWidth, top + plotHeight);
  context.lineTo(left, top + plotHeight);
  context.closePath();
  const fill = context.createLinearGradient(0, top, 0, top + plotHeight);
  fill.addColorStop(0, color + (compact ? '18' : '24'));
  fill.addColorStop(1, color + '02');
  context.fillStyle = fill;
  context.fill();

  context.strokeStyle = color;
  context.lineWidth = compact ? 1.5 : 1.8;
  context.lineJoin = 'round';
  context.lineCap = 'round';
  context.beginPath();
  if (data.source.length === 1) {
    context.moveTo(left, y(data.buckets[0]!.first));
    context.lineTo(left + plotWidth, y(data.buckets[0]!.first));
  } else {
    for (let index = 0; index < count; index++) {
      const bucket = data.buckets[index]!;
      const position = x(index);
      if (index === 0) context.moveTo(position, y(bucket.first));
      else context.lineTo(position, y(bucket.first));
      // Each pixel bucket includes every sample and displays both extrema.
      context.lineTo(position, y(bucket.min));
      context.lineTo(position, y(bucket.max));
      context.lineTo(position, y(bucket.last));
    }
  }
  context.stroke();
  if (!compact && data.source.length <= 64) {
    context.fillStyle = color;
    for (let index = 0; index < count; index++) {
      context.beginPath();
      context.arc(x(index), y(data.buckets[index]!.first), 2.3, 0, Math.PI * 2);
      context.fill();
    }
  }
}
