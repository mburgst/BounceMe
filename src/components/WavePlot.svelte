<script lang="ts">
  import { onMount } from 'svelte';

  interface Props {
    values?: Int32Array | null;
    color?: string;
    compact?: boolean;
    label?: string;
    emptyText?: string;
    pending?: boolean;
  }

  let { values = null, color = '#55dbd5', compact = false, label = 'Waveform',
    emptyText = 'The waveform will appear here.', pending = false }: Props = $props();

  let host: HTMLDivElement;
  let canvas: HTMLCanvasElement;
  let width = $state(0);
  let height = $state(0);
  let ratio = $state(1);
  const format = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });

  interface Bucket { first: number; last: number; min: number; max: number }
  interface PlotData { source: Int32Array; bucketCount: number; min: number; max: number; buckets: Bucket[] }
  let cached: PlotData | undefined;

  function summarize(source: Int32Array, bucketCount: number): PlotData {
    if (cached?.source === source && cached.bucketCount === bucketCount) return cached;
    const buckets: Bucket[] = [];
    let minimum = Infinity;
    let maximum = -Infinity;
    for (let bucket = 0; bucket < bucketCount; bucket++) {
      const start = Math.floor(bucket * source.length / bucketCount);
      const end = Math.floor((bucket + 1) * source.length / bucketCount);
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
    cached = { source, bucketCount, min: minimum, max: maximum, buckets };
    return cached;
  }

  onMount(() => {
    const resize = () => {
      width = host.clientWidth;
      height = host.clientHeight;
      ratio = Math.min(window.devicePixelRatio || 1, 3);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    window.addEventListener('resize', resize);
    resize();
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', resize);
    };
  });

  $effect(() => {
    const hasData = !!values?.length;
    // Release old arrays when cleared, even while hidden or before canvas sizing.
    if (!hasData) cached = undefined;
    if (!canvas || width <= 0 || height <= 0) return;
    const context = canvas.getContext('2d');
    if (!context) return;
    const bitmapWidth = Math.round(width * ratio);
    const bitmapHeight = Math.round(height * ratio);
    if (canvas.width !== bitmapWidth) canvas.width = bitmapWidth;
    if (canvas.height !== bitmapHeight) canvas.height = bitmapHeight;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);

    // Leave room for the complete signed delta range without squeezing tick labels.
    const left = compact ? 5 : 76;
    const right = compact ? 5 : 17;
    const top = compact ? 7 : 15;
    const bottom = compact ? 7 : 29;
    const plotWidth = Math.max(1, width - left - right);
    const plotHeight = Math.max(1, height - top - bottom);
    const data = hasData ? summarize(values!, Math.min(values!.length, Math.max(1, Math.floor(plotWidth)))) : undefined;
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
    const y = (value: number) => top + (yMax - value) / (yMax - yMin) * plotHeight;

    context.lineWidth = 1;
    // A data-only redraw retains the context; restore the grid's line defaults.
    context.lineCap = 'butt';
    context.lineJoin = 'miter';
    context.strokeStyle = compact ? '#26344480' : '#293a4d80';
    const gridRows = compact ? 2 : 4;
    for (let row = 0; row <= gridRows; row++) {
      const rowY = top + row * plotHeight / gridRows;
      context.beginPath();
      context.moveTo(left, rowY);
      context.lineTo(left + plotWidth, rowY);
      context.stroke();
    }
    if (!compact) {
      for (let column = 0; column <= 8; column++) {
        const x = left + column * plotWidth / 8;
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
        context.fillText(format.format(values!.length - 1), left + plotWidth, top + plotHeight + 11);
      }
      context.textAlign = 'center';
      context.textBaseline = 'top';
      context.fillText('SAMPLE INDEX', left + plotWidth / 2, top + plotHeight + 11);
    }

    if (!data) return;
    const count = data.buckets.length;
    const x = (index: number) => count === 1 ? left + plotWidth / 2 : left + index * plotWidth / (count - 1);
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
    if (values!.length === 1) {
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
    if (!compact && values!.length <= 64) {
      context.fillStyle = color;
      for (let index = 0; index < count; index++) {
        context.beginPath();
        context.arc(x(index), y(data.buckets[index]!.first), 2.3, 0, Math.PI * 2);
        context.fill();
      }
    }
  });
</script>

<div bind:this={host} class="wave-plot" class:compact class:plot-pending={pending}
  role="img"
  aria-label={values?.length ? `${label}, ${format.format(values.length)} ${values.length === 1 ? 'value. The value is' : 'values. All values are'} represented in the chart.` : `${label}: no valid data yet.`}>
  <canvas
    bind:this={canvas}
    aria-hidden="true"
  ></canvas>
  {#if !values?.length && !compact}<span class="plot-empty">{emptyText}</span>{/if}
</div>
