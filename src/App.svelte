<script lang="ts">
  import { getPattern } from './lib/core/patterns';
  import { mixModes } from './lib/core/mixer';
  import { defaultExportSettings } from './lib/export/settings';
  import { createForm, parseForm } from './components/form-state';
  import { createCalculation } from './components/calculation.svelte.ts';
  import AppHeader from './components/AppHeader.svelte';
  import TableSettings from './components/TableSettings.svelte';
  import PatternTabs from './components/PatternTabs.svelte';
  import OutputPanel from './components/OutputPanel.svelte';
  import ExportPanel from './components/ExportPanel.svelte';
  import Guide from './components/Guide.svelte';

  let { version }: { version: string } = $props();
  let form = $state(createForm());
  let exportSettings = $state(defaultExportSettings());
  let guideOpen = $state(false);
  const validation = $derived(parseForm(form));
  const calculation = createCalculation(
    () => validation,
    () => exportSettings,
  );
  const { errorMessage, canRetry, working, result, previews } = $derived(calculation);
  const waveformPending = $derived(working && !result);
  const selectedPattern = $derived(
    getPattern(form.activePattern === 0 ? form.pattern1.patternId : form.pattern2.patternId),
  );
  const outputName = $derived(form.mix ? 'Pattern A + B · ' + mixModes[form.mixMode] : selectedPattern.name);
  function reset() {
    calculation.reset();
    form = createForm();
    exportSettings = defaultExportSettings();
  }
</script>

<a class="skip-link" href="#workbench">Skip to generator</a>

<div class="app-shell">
  <AppHeader {version} {errorMessage} {canRetry} {working} {reset} bind:guideOpen />
  {#if errorMessage}
    <div class="error-banner" role="alert">
      <span class="error-symbol" aria-hidden="true">!</span>
      <div>
        <strong>
          {canRetry
            ? 'Calculation interrupted'
            : calculation.exportBlocked
              ? 'Choose a compatible export'
              : 'Please check your settings'}
        </strong>
        <p>{errorMessage}</p>
        {#if canRetry}<p>
            <button class="button button-secondary" type="button" onclick={calculation.retry}>
              Retry calculation
            </button>
          </p>{/if}
      </div>
    </div>
  {/if}
  <main id="workbench" class="workbench" tabindex="-1">
    <OutputPanel {result} delta={form.delta} {outputName} {waveformPending} {errorMessage} {canRetry} />
    <TableSettings bind:form {validation} />
    <PatternTabs bind:form {validation} {previews} {waveformPending} output={result?.generation.values} />
    <ExportPanel
      bind:exportSettings
      {calculation}
      download={() => calculation.download(form.mix ? 'mix' : selectedPattern.name, form.delta)}
    />
  </main>

  <Guide bind:open={guideOpen} />

  <footer class="app-footer">
    <span><span class="local-dot"></span>Calculated locally in your browser</span><span>
      BOUNCEME <span class="footer-separator">/</span> WAVE TABLE WORKSPACE
    </span>
  </footer>
</div>
