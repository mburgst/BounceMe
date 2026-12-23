<script lang="ts">
  import { formatInteger } from './number-format';
  import { summarize, type PlotData } from './plot-data';
  import { plotBounds } from './plot-layout';
  import { drawPlot } from './plot-canvas';
  import { onMount } from 'svelte';

  interface Props {
    values?: Int32Array | null;
    color?: string;
    compact?: boolean;
    label?: string;
    emptyText?: string;
    pending?: boolean;
  }

  let {
    values = null,
    color = '#55dbd5',
    compact = false,
    label = 'Waveform',
    emptyText = 'The waveform will appear here.',
    pending = false,
  }: Props = $props();

  let host: HTMLDivElement;
  let canvas: HTMLCanvasElement;
  let width = $state(0);
  let height = $state(0);
  let ratio = $state(1);

  let cached: PlotData | undefined;
  // Only the canvas may retain the last drawing. A pending chart has no
  // current data for statistics, copy or downloads.
  const display = $derived(values ?? (pending ? cached?.source : undefined));

  onMount(() => {
    let frame: number | undefined;
    const measure = () => {
      frame = undefined;
      width = host.clientWidth;
      height = host.clientHeight;
      ratio = Math.min(window.devicePixelRatio || 1, 3);
    };
    // Window and observer events can describe the same resize. Read layout once.
    const resize = () => {
      frame ??= window.requestAnimationFrame(measure);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    window.addEventListener('resize', resize);
    measure();
    return () => {
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener('resize', resize);
    };
  });

  $effect(() => {
    // Release obsolete arrays even if a hidden chart cannot draw the new data.
    if (cached?.source !== display) cached = undefined;
    if (!canvas || width <= 0 || height <= 0) return;
    const bounds = plotBounds(width, height, compact);
    cached = display?.length
      ? summarize(display, Math.min(display.length, Math.floor(bounds.plotWidth)), cached)
      : undefined;
    drawPlot(canvas, bounds, ratio, cached, color);
  });
</script>

<div
  bind:this={host}
  class={['wave-plot', { compact, 'plot-pending': pending }]}
  role="img"
  aria-label={pending && display?.length
    ? 'Showing previous waveform while updating.'
    : values?.length
      ? `${label}, ${formatInteger(values.length)} ${values.length === 1 ? 'value. The value is' : 'values. All values are'} represented in the chart.`
      : `${label}: no valid data yet.`}
>
  <canvas bind:this={canvas} aria-hidden="true"></canvas>
  {#if !display?.length && !compact}<span class="plot-empty">{emptyText}</span>{/if}
</div>
