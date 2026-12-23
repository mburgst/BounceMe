<script lang="ts">
  import type { FormDraft, FormValidation } from './form-state';
  import type { Calculation } from './calculation.svelte.ts';
  import { patterns, getPattern } from '../lib/core/patterns';
  import PatternEditor from './PatternEditor.svelte';
  import WavePlot from './WavePlot.svelte';
  import Mixer from './Mixer.svelte';
  let {
    form = $bindable(),
    validation,
    previews,
    waveformPending,
    output,
  }: {
    form: FormDraft;
    validation: FormValidation;
    previews: Calculation['previews'];
    waveformPending: boolean;
    output?: Int32Array;
  } = $props();
  const errorFields = $derived(Object.keys(validation.errors));
  const tabs = $derived([
    {
      label: 'Pattern A',
      pattern: getPattern(form.pattern1.patternId),
      className: 'pattern-a',
      values: previews.pattern1Values,
      color: undefined,
      hasErrors: errorFields.some(field => field.startsWith('pattern1.')),
    },
    {
      label: 'Pattern B',
      pattern: getPattern(form.pattern2.patternId),
      className: 'pattern-b',
      values: previews.pattern2Values,
      color: '#c7e885',
      hasErrors: errorFields.some(field => field.startsWith('pattern2.')),
    },
  ]);
  function tabKey(event: KeyboardEvent, index: number) {
    let next: number;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') next = 1 - index;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = 1;
    else return;
    event.preventDefault();
    form.activePattern = next;
    document.getElementById(`pattern-tab-${next}`)?.focus();
  }
</script>

<section class="panel patterns-panel" aria-labelledby="patterns-heading">
  <div class="panel-heading">
    <div>
      <span class="eyebrow">03 / PATTERNS</span>
      <h2 id="patterns-heading">Shape the signal</h2>
    </div>
    <span class="pattern-count">{patterns.length} patterns</span>
  </div>
  <div class="pattern-tabs" role="tablist" aria-label="Edit patterns and select the output">
    {#snippet patternTab(tab: (typeof tabs)[number], index: 0 | 1)}
      <button
        type="button"
        id={`pattern-tab-${index}`}
        role="tab"
        aria-controls="pattern-panel"
        class={[
          'pattern-tab',
          tab.className,
          {
            active: form.activePattern === index,
            'tab-error': tab.hasErrors,
          },
        ]}
        aria-selected={form.activePattern === index}
        tabindex={form.activePattern === index ? 0 : -1}
        onclick={() => (form.activePattern = index)}
        onkeydown={event => tabKey(event, index)}
      >
        <span class="tab-topline">
          <strong>{tab.label}</strong>
          <span class="tab-indicator" aria-hidden="true">
            {tab.hasErrors ? '!' : form.activePattern === index ? '●' : '○'}
          </span>
        </span>
        <span class="tab-pattern-name">{tab.pattern.name}</span>
        <WavePlot
          compact
          values={tab.values}
          pending={waveformPending && !tab.values}
          color={tab.color}
          label={tab.label + ' preview'}
        />
      </button>
    {/snippet}
    {@render patternTab(tabs[0]!, 0)}
    {@render patternTab(tabs[1]!, 1)}
  </div>
  <Mixer bind:form {output} pending={waveformPending} />
  <div
    id="pattern-panel"
    role="tabpanel"
    aria-labelledby={`pattern-tab-${form.activePattern}`}
    tabindex="-1"
    class={{ 'editing-b': form.activePattern === 1 }}
  >
    {#if form.activePattern === 0}
      <PatternEditor bind:draft={form.pattern1} prefix="pattern1" errors={validation.errors} />
    {:else}
      <PatternEditor bind:draft={form.pattern2} prefix="pattern2" errors={validation.errors} />
    {/if}
  </div>
  <p class="pattern-selection-note">
    {form.mix
      ? 'Switch tabs to edit either input. The mixer stays on.'
      : 'The selected pattern determines the output.'}
  </p>
</section>
