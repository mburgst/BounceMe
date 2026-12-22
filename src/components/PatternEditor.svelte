<script lang="ts">
  import { getPattern, patterns } from '../lib/core/patterns';
  import { limits } from '../lib/core/settings';
  import NumberControl from './NumberControl.svelte';
  import type { PatternDraft } from './form-state';

  let {
    draft = $bindable(),
    prefix,
    errors = {},
  }: {
    draft: PatternDraft;
    prefix: string;
    errors?: Record<string, string>;
  } = $props();

  const pattern = $derived(getPattern(draft.patternId));
  let noiseFocused = $state(false);
  const showNoiseSettings = $derived(
    draft.randomize || !!errors[`${prefix}.randomPercent`] || !!errors[`${prefix}.seed`] || noiseFocused,
  );

  function trackNoiseFocus(event: FocusEvent) {
    // Keep correction controls mounted while the user finishes typing or
    // moves between them, even when the first valid character clears an error.
    noiseFocused =
      event.type === 'focusin' ||
      (event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null);
  }

  function reroll() {
    const seed = new Int32Array(1);
    crypto.getRandomValues(seed);
    let next = seed[0]!;
    if (next === Number(draft.seed)) next = next === limits.maximumSeed ? limits.minimumSeed : next + 1;
    draft.seed = String(next);
  }
</script>

<div class="pattern-editor">
  <div class="select-field">
    <label class="field-label" for={`${prefix}-pattern`}>
      Wave pattern <span class="label-meta">{patterns.length} formulas</span>
    </label>
    <select id={`${prefix}-pattern`} bind:value={draft.patternId}>
      {#each patterns as item (item.id)}<option value={item.id}>{item.name}</option>{/each}
    </select>
  </div>

  <div class="cycle-row">
    <NumberControl
      id={`${prefix}-phases`}
      label="Cycles"
      bind:value={draft.phases}
      min={limits.minimumPhaseCount}
      max={limits.maximumPhaseCount}
      error={errors[`${prefix}.phases`]}
      help="Number of complete patterns. At 0 the phase stays constant."
    />
    <label class="check-control invert-check" title="Invert the pattern within the value range.">
      <input type="checkbox" bind:checked={draft.invert} />
      <span>Invert</span>
    </label>
  </div>

  <div class="parameter-group">
    <NumberControl
      id={`${prefix}-phase-shift`}
      label="Phase shift"
      bind:value={draft.phaseShift}
      slider
      sliderMin={0}
      sliderMax={180}
      wrapPhase
      step={0.5}
      integer={false}
      error={errors[`${prefix}.phaseShift`]}
      help="A full period is 180 phase units. The slider shows the equivalent phase from 0 to 180 and wraps at 180. Negative and larger typed values are preserved until you move the slider."
    />
    <NumberControl
      id={`${prefix}-start`}
      label="Start amplitude"
      bind:value={draft.startPercent}
      slider
      min={0}
      max={limits.maximumPercent}
      integer={false}
      unit="%"
      error={errors[`${prefix}.startPercent`]}
      help="Amplitude at the first sample, relative to the formula’s natural zero."
    />
    <NumberControl
      id={`${prefix}-end`}
      label="End amplitude"
      bind:value={draft.endPercent}
      slider
      min={0}
      max={limits.maximumPercent}
      integer={false}
      unit="%"
      error={errors[`${prefix}.endPercent`]}
      help="Amplitude at the last sample, with linear interpolation between the endpoints."
    />
  </div>

  <div class="noise-group">
    <label class="check-control noise-check">
      <input type="checkbox" bind:checked={draft.randomize} />
      <span>Add noise</span>
      <span class="micro-label">SEEDED</span>
    </label>
    {#if showNoiseSettings}
      <div class="noise-settings" onfocusin={trackNoiseFocus} onfocusout={trackNoiseFocus}>
        <NumberControl
          id={`${prefix}-noise`}
          label="Noise amount"
          bind:value={draft.randomPercent}
          slider
          min={0}
          max={limits.maximumPercent}
          integer={false}
          unit="%"
          error={errors[`${prefix}.randomPercent`]}
        />
        <div class="seed-row">
          <NumberControl
            id={`${prefix}-seed`}
            label="Seed"
            bind:value={draft.seed}
            min={limits.minimumSeed}
            max={limits.maximumSeed}
            error={errors[`${prefix}.seed`]}
            help="The same seed and settings always produce the same values."
          />
          <button
            type="button"
            class="button button-small button-quiet reroll-button"
            onclick={reroll}
            disabled={!draft.randomize}
            title="Choose a new noise seed"
            aria-label="Choose a new noise seed"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.6"
              aria-hidden="true"
            >
              <path d="M20 7v5h-5M4 17v-5h5" /><path
                d="M6.3 7a7 7 0 0 1 11.6-1L20 9M4 15l2.1 3A7 7 0 0 0 17.7 17"
              />
            </svg>
            Reroll
          </button>
        </div>
      </div>
    {/if}
  </div>

  <details class="formula-details">
    <summary>View formula <span aria-hidden="true">ƒ(x)</span></summary>
    <code>{pattern.formula}</code>
    <p>
      t = x · π / 90; x ∈ [0, 180).{pattern.invertedByDefault
        ? ' This pattern is inverted by default to preserve its original behavior.'
        : ''}
    </p>
  </details>
</div>
