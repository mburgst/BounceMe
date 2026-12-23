<script lang="ts">
  import type { FormDraft, FormValidation } from './form-state';
  import NumberControl from './NumberControl.svelte';
  import { limits } from '../lib/core/settings';
  import { mixModes } from '../lib/core/mixer';
  let { form = $bindable(), validation }: { form: FormDraft; validation: FormValidation } = $props();
  const selectedCount = $derived(validation.errors.pointCount ? null : Number(form.pointCount));
</script>

<section class="panel settings-panel" aria-labelledby="settings-heading">
  <div class="panel-heading">
    <div>
      <span class="eyebrow">01 / OUTPUT</span>
      <h2 id="settings-heading">Table</h2>
    </div>
    <span class="panel-mark" aria-hidden="true">N</span>
  </div>
  <NumberControl
    id="point-count"
    label="Number of values"
    bind:value={form.pointCount}
    min={limits.minimumPointCount}
    max={limits.maximumPointCount}
    error={validation.errors.pointCount}
    help="1 to 999,999 values. Both patterns use the same count."
  />
  <div class="count-presets" aria-label="Common table lengths">
    {#snippet preset(count: number)}
      <button
        type="button"
        class={{ chosen: selectedCount === count }}
        aria-pressed={selectedCount === count}
        onclick={() => (form.pointCount = String(count))}
      >
        {count}
      </button>
    {/snippet}
    {@render preset(128)}
    {@render preset(256)}
    {@render preset(512)}
    {@render preset(1024)}
  </div>
  <div class="bounds-fields">
    <NumberControl
      id="minimum"
      label="Minimum"
      bind:value={form.minimum}
      min={limits.minimumOutputValue}
      max={limits.maximumOutputValue}
      error={validation.errors.minimum}
    />
    <NumberControl
      id="maximum"
      label="Maximum"
      bind:value={form.maximum}
      min={limits.minimumOutputValue}
      max={limits.maximumOutputValue}
      error={validation.errors.maximum}
    />
  </div>
  <div class="settings-divider"></div>
  <label class="check-control setting-toggle" title="Set the mixer mode and levels below Pattern A and Pattern B.">
    <input type="checkbox" bind:checked={form.mix} />
    <span>
      <strong>Mix A + B</strong><small>
        {form.mixMode === 'average' ? 'Average of both patterns' : mixModes[form.mixMode]}
      </small>
    </span>
  </label>
  <label
    class="check-control setting-toggle"
    title="Keep the first value absolute, then export each difference from the previous value."
  >
    <input type="checkbox" bind:checked={form.delta} />
    <span><strong>Delta values</strong><small>First value + differences</small></span>
  </label>
  <div class="routing-label">
    <span class="routing-dot"></span><span>
      {form.mix ? 'Pattern A + B → Output' : `Pattern ${form.activePattern === 0 ? 'A' : 'B'} → Output`}
    </span>
  </div>
</section>
