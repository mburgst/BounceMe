<script lang="ts">
  import type { EngineSnapshot } from '../lib/engine-task';
  import WavePlot from './WavePlot.svelte';
  let {
    result,
    delta,
    outputName,
    waveformPending,
    errorMessage,
    canRetry,
  }: {
    result: EngineSnapshot | null;
    delta: boolean;
    outputName: string;
    waveformPending: boolean;
    errorMessage: string;
    canRetry: boolean;
  } = $props();
  const integerFormat = new Intl.NumberFormat('en-US');
  const shortFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
</script>

<section class="panel output-panel" aria-labelledby="output-heading" aria-busy={waveformPending}>
  <div class="panel-heading output-heading">
    <div>
      <span class="eyebrow">02 / SIGNAL</span>
      <h2 id="output-heading">Waveform</h2>
    </div>
    <span class={['mode-badge', { 'delta-badge': delta }]}>{delta ? 'Δ DELTA' : 'ABSOLUTE'}</span>
  </div>
  <div class="signal-caption">
    <span class="signal-line"></span><span>{outputName}</span>{#if waveformPending}<span class="updating-label">
        updating …
      </span>{/if}
  </div>
  <div class="main-plot">
    <WavePlot
      values={result?.generation.values}
      pending={waveformPending}
      label={delta ? 'Output as delta values' : 'Output waveform'}
      emptyText={errorMessage
        ? canRetry
          ? 'Retry the calculation to generate a new preview.'
          : 'Enter valid settings to generate a new preview.'
        : 'Calculating waveform …'}
    />
  </div>
  <div class="signal-metrics">
    <div>
      <span>Values</span><strong>
        {result ? integerFormat.format(result.generation.values.length) : '—'}
      </strong>
    </div>
    <div><span>Minimum</span><strong>{result ? integerFormat.format(result.min) : '—'}</strong></div>
    <div><span>Maximum</span><strong>{result ? integerFormat.format(result.max) : '—'}</strong></div>
    <div>
      <span>First value</span><strong>
        {result ? integerFormat.format(result.generation.startValue) : '—'}
      </strong>
    </div>
  </div>
  <div class="plot-caption">
    <span>Preview and export use the same values.</span><span>
      {result ? `${shortFormat.format(result.computeMs)} ms` : '—'}
    </span>
  </div>
</section>
