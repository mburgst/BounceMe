<script lang="ts">
  import { staticOptions } from './static-options';
  import { formatShort } from './number-format';
  import { mixModes, type MixerSettings } from '../lib/core/mixer';
  import { limits } from '../lib/core/settings';
  import type { FormDraft } from './form-state';
  import WavePlot from './WavePlot.svelte';

  let {
    form = $bindable(),
    output,
    pending,
  }: {
    form: FormDraft;
    output?: Int32Array;
    pending: boolean;
  } = $props();

  const details: Record<MixerSettings['mixMode'], string> = {
    average: 'Equal blend of A and B',
    crossfade: 'Slide from A to B',
    add: 'A + B · clipped to range',
    subtract: 'A − B · clipped to range',
    multiply: 'A × B · signed, normalized',
    minimum: 'Lower of A and B',
    maximum: 'Higher of A and B',
  };
  const balance = $derived(`A ${formatShort(100 - form.crossfade)}% · B ${formatShort(form.crossfade)}%`);
  type Level = 'gainA' | 'gainB' | 'crossfade';
  function displayLevel(key: Level) {
    return key === 'crossfade' ? balance : formatShort(form[key]) + '%';
  }
</script>

{#snippet slider(key: Level, label: string)}
  <div class={['mixer-level', { green: key === 'gainB' }]}>
    <label for={'mix-' + key}>{label} <span>{displayLevel(key)}</span></label>
    <input
      id={'mix-' + key}
      type="range"
      class="range-input"
      min="0"
      max={limits.maximumPercent}
      step="0.1"
      bind:value={form[key]}
      aria-valuetext={displayLevel(key)}
      style:--range-fill={form[key] + '%'}
    />
  </div>
{/snippet}

<section class={['mixer', { enabled: form.mix }]} aria-label="Pattern mixer">
  <button
    type="button"
    class="mixer-toggle"
    id="mixer-toggle"
    aria-pressed={form.mix}
    aria-expanded={form.mix}
    onclick={() => (form.mix = !form.mix)}
  >
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      stroke-width="1.6"
      stroke-linecap="round"
      aria-hidden="true"
    >
      <path d="M4 3v7m0 4v3M10 3v2m0 4v8M16 3v9m0 4v1M2 12h4m2-5h4m2 7h4" />
    </svg>
    <strong>Mixer</strong>
    <span class="mode">{form.mix ? mixModes[form.mixMode] : 'Mix A + B'}</span>
    <span class="switch" aria-hidden="true"></span>
  </button>
  {#if form.mix}
    <div class="mixer-body">
      <label class="field-label" for="mix-mode">Mix mode</label>
      <select
        id="mix-mode"
        bind:value={form.mixMode}
        {@attach staticOptions(Object.entries(mixModes).map(([id, name]) => ({ id, name })))}
      ></select>
      <p class="formula">{details[form.mixMode]}</p>
      {#if form.mixMode === 'crossfade'}
        {@render slider('crossfade', 'Balance')}
      {/if}
      <div class="levels">
        {@render slider('gainA', 'Level A')}
        {@render slider('gainB', 'Level B')}
      </div>
      <div class="mix-plot">
        <WavePlot
          compact
          values={output}
          {pending}
          label="Mixer output"
          emptyText={pending ? 'Updating mix …' : 'No output'}
        />
      </div>
      <div class="mix-footer">
        <span>{form.delta ? 'Delta output' : 'Mixed output'}</span>
        <button
          type="button"
          onclick={() => {
            form.crossfade = 50;
            form.gainA = 100;
            form.gainB = 100;
          }}
        >
          Reset levels
        </button>
      </div>
    </div>
  {/if}
</section>

<style>
  .mixer {
    border: 1px solid #35495b;
    border-radius: 8px;
    margin: -4px 0 16px;
    background: #101c29;
  }
  .mixer.enabled {
    border-color: #32706f;
  }
  .mixer-toggle {
    display: flex;
    align-items: center;
    gap: 9px;
    width: 100%;
    min-height: 40px;
    padding: 8px 12px;
    color: #e4ecf7;
    border: 0;
    border-radius: 7px;
    background: transparent;
    font-size: 12px;
    cursor: pointer;
  }
  .mixer-toggle:hover {
    background: #1a3040;
  }
  svg {
    width: 17px;
    height: 17px;
    color: var(--cyan);
  }
  .mode {
    color: #b4cad8;
    margin-left: auto;
    font: 10px var(--mono);
  }
  .switch {
    width: 29px;
    padding: 3px;
    border-radius: 15px;
    background: #41546b;
  }
  .switch::after {
    display: block;
    content: '';
    width: 11px;
    height: 11px;
    background: #e2edf6;
    border-radius: 50%;
  }
  .enabled .switch {
    background: var(--cyan);
  }
  .enabled .switch::after {
    margin-left: auto;
    background: #102332;
  }
  .mixer-body {
    padding: 10px 12px 4px;
    border-top: 1px solid #2a4352;
  }
  .formula {
    color: #aac0d1;
    font-size: 11px;
    margin: 6px 0 14px;
  }
  .levels {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 16px;
  }
  .mixer-level label,
  .mix-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 11px;
    color: #c6d6e5;
  }
  .mixer-level span {
    color: var(--cyan);
    font: 10px var(--mono);
  }
  .mixer-level input:focus-visible {
    outline-offset: -2px;
    border-radius: 6px;
  }
  .green span {
    color: #c7e885;
  }
  .green input {
    --range-tint: #c7e8857a;
  }
  .green input::-webkit-slider-thumb {
    background: #c7e885;
  }
  .green input::-moz-range-thumb {
    background: #c7e885;
  }
  .mix-plot {
    background: #0b1521;
    border-radius: 5px;
    padding: 0 6px;
  }
  .mix-footer {
    font-size: 10px;
    color: #a6bbce;
    margin-top: 3px;
  }
  .mix-footer button {
    background: none;
    color: var(--cyan);
    border: 0;
    padding: 7px 0 7px 8px;
    font-size: 11px;
    cursor: pointer;
  }
  .mix-footer button:hover {
    text-decoration: underline;
  }
</style>
