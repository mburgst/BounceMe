<script lang="ts">
  import { sliderInputValue, sliderPosition, stepDecimalInput } from './number-input';

  interface Props {
    id: string;
    label: string;
    value: string;
    min?: number;
    max?: number;
    step?: number;
    integer?: boolean;
    slider?: boolean;
    sliderMin?: number;
    sliderMax?: number;
    wrapPhase?: boolean;
    unit?: string;
    help?: string;
    error?: string;
  }

  let {
    id,
    label,
    value = $bindable(''),
    min,
    max,
    step = 1,
    integer = true,
    slider = false,
    sliderMin = 0,
    sliderMax = 100,
    wrapPhase = false,
    unit,
    help,
    error,
  }: Props = $props();

  const sliderValue = $derived(sliderPosition(value, sliderMin, sliderMax, wrapPhase));
  const sliderFill = $derived(((sliderValue - sliderMin) / (sliderMax - sliderMin)) * 100);
  const descriptions = $derived(
    [help ? `${id}-help` : '', unit ? `${id}-unit` : '', error ? `${id}-error` : ''].filter(Boolean).join(' ') ||
      undefined,
  );

  function stepValue(event: KeyboardEvent) {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    const direction = event.key === 'ArrowUp' ? 1 : -1;
    const next = stepDecimalInput(value, direction * step * (event.shiftKey ? 10 : 1), min, max, integer);
    if (next === undefined) return;
    event.preventDefault();
    value = next;
  }

  function slide(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const next = sliderInputValue(input.value, sliderMin, sliderMax, step, wrapPhase);
    if (next !== undefined) {
      input.value = next;
      value = next;
    }
  }

  function sliderDirection(key: string) {
    switch (key) {
      case 'ArrowRight':
      case 'ArrowUp':
      case 'PageUp':
        return 1;
      case 'ArrowLeft':
      case 'ArrowDown':
      case 'PageDown':
        return -1;
      default:
        return 0;
    }
  }

  function stepSlider(event: KeyboardEvent) {
    const direction = sliderDirection(event.key);
    let next: string | undefined;
    if (event.key === 'Home') next = String(sliderMin);
    else if (event.key === 'End') next = String(sliderMax);
    else if (direction) {
      const multiplier = event.shiftKey || event.key.startsWith('Page') ? 10 : 1;
      next = stepDecimalInput(
        String(sliderValue),
        direction * step * multiplier,
        wrapPhase ? undefined : sliderMin,
        wrapPhase ? undefined : sliderMax,
      );
    }
    if (next === undefined) return;
    event.preventDefault();
    value = wrapPhase ? String(sliderPosition(next, sliderMin, sliderMax, true)) : next;
  }
</script>

<div class={['number-field', { 'has-error': error, 'with-slider': slider }]}>
  <label for={id} class="field-label" title={help}>{label}</label>
  <div class="number-controls">
    {#if slider}
      <input
        class="range-input"
        type="range"
        aria-label={`${label} · slider`}
        min={sliderMin}
        max={sliderMax}
        step="any"
        value={sliderValue}
        style={`--range-fill:${sliderFill}%`}
        oninput={slide}
        onkeydown={stepSlider}
        aria-invalid={!!error}
        aria-describedby={descriptions}
        title={help}
      />
    {/if}
    <div class="numeric-box">
      <input
        {id}
        class="numeric-input"
        type="text"
        inputmode={integer && (min ?? -1) >= 0 ? 'numeric' : 'decimal'}
        bind:value
        onkeydown={stepValue}
        aria-invalid={!!error}
        aria-describedby={descriptions}
        autocomplete="off"
        spellcheck="false"
        title={help}
      />
      {#if unit}<span class="number-unit" aria-hidden="true">{unit}</span>{/if}
    </div>
  </div>
  {#if help}<span class="sr-only" id={`${id}-help`}>{help}</span>{/if}
  {#if unit}<span class="sr-only" id={`${id}-unit`}>
      {unit === '%' ? 'Unit: percent.' : `Unit: ${unit}.`}
    </span>{/if}
  {#if error}<p class="field-error" id={`${id}-error`}>{error}</p>{/if}
</div>
