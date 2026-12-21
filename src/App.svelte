<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { getPattern, limits, patterns, type GeneratorSettings } from './lib/core';
  import {
    BINARY_PREVIEW_BYTES,
    defaultExportSettings,
    elementTypes,
    exportFormats,
    type ExportSettings,
  } from './lib/export';
  import { createEngine, type Engine } from './lib/engine';
  import { EngineWorkerError } from './lib/engine-errors';
  import { generationSettingsKey } from './lib/engine-task';
  import { ExportHistory } from './components/export-history';
  import { copyText, saveDownload } from './lib/browser-io';
  import { createForm, parseForm } from './components/form-state';
  import { createActionTracker, observeCurrentAction } from './components/action-state';
  import {
    calculationDelay,
    currentPreviews,
    selectCurrentResults,
    type CompletedCalculation,
  } from './components/result-state';
  import NumberControl from './components/NumberControl.svelte';
  import PatternEditor from './components/PatternEditor.svelte';
  import Guide from './components/Guide.svelte';
  import WavePlot from './components/WavePlot.svelte';

  let { version }: { version: string } = $props();
  let form = $state(createForm());
  let exportSettings = $state(defaultExportSettings());
  let engine = $state.raw<Engine | null>(null);
  let completed = $state.raw<CompletedCalculation | null>(null);
  let pending = $state(true);
  let engineError = $state.raw<Error | null>(null);
  let retryRevision = $state(0);
  let actionMessage = $state('');
  let actionFailed = $state(false);
  const history = new ExportHistory();
  let preparing = $state(false);
  let copying = $state(false);
  let guideOpen = $state(false);
  let requestVersion = 0;
  let previousGenerationKey = '';
  const actions = createActionTracker();
  const integerFormat = new Intl.NumberFormat('en-US');
  const shortFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });

  const validation = $derived(parseForm(form));
  const selectedCount = $derived(validation.errors.pointCount ? null : Number(form.pointCount));
  const generationKey = $derived(validation.settings ? generationSettingsKey(validation.settings) : '');
  const formatKey = $derived(JSON.stringify(exportSettings));
  const requestKey = $derived(generationKey ? generationKey + formatKey : '');
  const errorMessage = $derived(validation.firstError ?? engineError?.message ?? '');
  const canRetry = $derived(!!validation.settings && engineError instanceof EngineWorkerError);
  const working = $derived(
    !!validation.settings && !engineError && (pending || completed?.requestKey !== requestKey),
  );
  const currentResults = $derived(
    selectCurrentResults(completed, {
      generationKey,
      requestKey,
      pending,
      failed: !!errorMessage,
    }),
  );
  const result = $derived(currentResults.waveform);
  const exportResult = $derived(currentResults.exported);
  const waveformPending = $derived(working && !result);
  const canExport = $derived(!!exportResult && !preparing);
  const exportSize = $derived(exportResult?.exported.bytes.length ?? 0);
  const exportCount = $derived(exportResult?.generation.values.length ?? 0);
  const errorFields = $derived(Object.keys(validation.errors));
  const previews = $derived(currentPreviews(completed, generationKey));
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
  const selectedPattern = $derived(tabs[form.activePattern]!.pattern);
  const outputName = $derived(form.mix ? 'Pattern A + B · Average' : selectedPattern.name);
  const statusLabel = $derived(
    errorMessage ? (canRetry ? 'Calculation failed' : 'Check inputs') : working ? 'Calculating …' : 'Ready',
  );
  const actualTypeLabel = $derived(
    exportResult?.exported.actualElementType.replace('uint', 'UInt').replace(/^int/, 'Int') ?? '—',
  );

  onMount(() => {
    const instance = createEngine();
    engine = instance;
    return () => {
      requestVersion++;
      actions.invalidate();
      instance.destroy();
    };
  });

  $effect(() => {
    const instance = engine;
    const key = requestKey;
    const requestedGenerationKey = generationKey;
    // Retrying must also run when the validated settings are unchanged.
    retryRevision;
    const version = ++requestVersion;
    actions.invalidate();
    actionMessage = '';
    engineError = null;
    preparing = false;
    const cached = history.select(requestedGenerationKey, key);
    if (cached) {
      instance?.cancel();
      completed = { generationKey: requestedGenerationKey, requestKey: key, snapshot: cached };
      pending = false;
      return;
    }
    // Numerical edits stop obsolete work immediately. An export-only edit lets
    // its existing calculation finish during the next 120 ms debounce; update()
    // still cancels it at that deadline if it has not finished.
    const previousKey = previousGenerationKey;
    if (requestedGenerationKey !== previousKey) instance?.cancel();
    previousGenerationKey = requestedGenerationKey;
    if (!key) {
      instance?.cancel();
      pending = false;
      completed = null;
      return;
    }
    if (!instance) return;
    // Depend on semantic settings, not draft-object identity: e.g. 256 and
    // 256.0 request the same table, as do editor tab changes while mixing and
    // changes to noise settings that currently contribute nothing.
    const settings = JSON.parse(requestedGenerationKey) as GeneratorSettings;
    const format = JSON.parse(formatKey) as ExportSettings;
    const delay = calculationDelay(
      previousKey,
      settings,
      previousKey === requestedGenerationKey && untrack(() => pending),
    );
    pending = true;
    const timer = setTimeout(async () => {
      try {
        const next = await instance.update(settings, format, true);
        if (version !== requestVersion) return;
        history.remember(key, next);
        completed = { generationKey: requestedGenerationKey, requestKey: key, snapshot: next };
      } catch (error) {
        if (version !== requestVersion || (error instanceof Error && error.name === 'AbortError')) return;
        // A rejected export type does not invalidate a matching waveform.
        // Different numerical settings must never reveal an earlier table.
        if (completed?.generationKey !== requestedGenerationKey) completed = null;
        engineError = error instanceof Error ? error : new Error(String(error));
      } finally {
        if (version === requestVersion) pending = false;
      }
    }, delay);
    return () => {
      clearTimeout(timer);
    };
  });

  function reset() {
    const retryWorker = engineError instanceof EngineWorkerError;
    actions.invalidate();
    actionMessage = '';
    actionFailed = false;
    form = createForm();
    exportSettings = defaultExportSettings();
    if (retryWorker) retryRevision++;
  }

  function retryCalculation() {
    if (canRetry) retryRevision++;
  }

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

  async function materialize(isCurrent: () => boolean) {
    if (!engine || !validation.settings) throw new Error('No current calculation.');
    const version = requestVersion;
    const key = requestKey;
    preparing = true;
    actionMessage = 'Preparing full export ...';
    try {
      const snapshot = await engine.update(validation.settings, exportSettings);
      if (!isCurrent() || version !== requestVersion || key !== requestKey) throw new Error('Export cancelled.');
      if (snapshot.deferred || !snapshot.exported.bytes.length) throw new Error('Incomplete export.');
      history.remember(key, snapshot);
      completed = { generationKey, requestKey: key, snapshot };
      return snapshot.exported;
    } finally {
      if (version === requestVersion) preparing = false;
    }
  }

  async function copy() {
    if (!canExport || !exportResult || exportResult.exported.isBinary || copying) return;
    const current = exportResult;
    const isCurrentAction = actions.begin();
    const version = requestVersion;
    const key = requestKey;
    copying = true;
    actionFailed = false;
    actionMessage = '';
    try {
      const outcome = await observeCurrentAction(
        () =>
          copyText(
            current.deferred ? materialize(isCurrentAction).then(file => file.text) : current.exported.text,
          ),
        () => isCurrentAction() && version === requestVersion && key === requestKey,
      );
      if (outcome?.ok) {
        const count = current.generation.values.length;
        actionMessage = `${integerFormat.format(count)} ${count === 1 ? 'value' : 'values'} copied to the clipboard.`;
      } else if (outcome) {
        actionFailed = true;
        actionMessage = `Copy failed: ${outcome.error instanceof Error ? outcome.error.message : String(outcome.error)}`;
      }
    } finally {
      copying = false;
    }
  }

  async function download() {
    if (!canExport || !exportResult || !validation.settings) return;
    const isCurrent = actions.begin();
    actionFailed = false;
    const patternName = form.mix
      ? 'mix'
      : selectedPattern.name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '');
    const fileName = `bounceme-${patternName}-${validation.settings.pointCount}${form.delta ? '-delta' : ''}${exportResult.exported.fileExtension}`;
    try {
      const file = exportResult.deferred ? await materialize(isCurrent) : exportResult.exported;
      if (!isCurrent()) return;
      saveDownload(file.bytes, fileName, file.mimeType);
      actionMessage = `Download started: ${fileName}`;
    } catch (error) {
      if (!isCurrent()) return;
      actionFailed = true;
      actionMessage = `Download failed: ${error instanceof Error ? error.message : String(error)}`;
    }
  }

  function bytesLabel(bytes: number): string {
    return bytes < 1024
      ? `${integerFormat.format(bytes)} B`
      : bytes < 1024 * 1024
        ? `${shortFormat.format(bytes / 1024)} KiB`
        : `${shortFormat.format(bytes / (1024 * 1024))} MiB`;
  }
</script>

<a class="skip-link" href="#workbench">Skip to generator</a>

<div class="app-shell">
  <header class="app-header">
    <div class="brand">
      <div class="brand-symbol" aria-hidden="true">
        <svg viewBox="0 0 40 40" width="34" height="34" fill="none">
          <path
            d="M4 21h5c3 0 3-12 7-12s4 22 8 22 4-12 7-12h5"
            stroke="currentColor"
            stroke-width="2.4"
            stroke-linecap="round"
          /><circle cx="31" cy="19" r="2.5" fill="#c7e885" />
        </svg>
      </div>
      <div class="brand-copy">
        <h1>BounceMe<span class="brand-dot">.</span></h1>
        <p>Sine &amp; pattern tables</p>
      </div>
      <span class="version-label">WEB / {version}</span>
    </div>
    <div class="header-actions">
      <span
        class={['live-status', { 'status-error': errorMessage, 'status-busy': working }]}
        role="status"
        aria-live="polite"
      >
        <span class="status-dot"></span>{statusLabel}
      </span>
      <button
        class="button button-quiet reset-button"
        type="button"
        onclick={reset}
        title="Reset all settings to their defaults"
      >
        <svg
          width="15"
          height="15"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.6"
          aria-hidden="true"
        >
          <path d="M3 10a9 9 0 1 1 2 8M3 4v6h6" />
        </svg>
        Reset
      </button>
      <a
        class="help-button"
        href="#guide"
        onclick={() => (guideOpen = true)}
        aria-label="Calculation and export guide"
      >
        ?
      </a>
    </div>
  </header>

  {#if errorMessage}
    <div class="error-banner" role="alert">
      <span class="error-symbol" aria-hidden="true">!</span>
      <div>
        <strong>{canRetry ? 'Calculation interrupted' : 'Please check your settings'}</strong>
        <p>{errorMessage}</p>
        {#if canRetry}<p>
            <button class="button button-secondary" type="button" onclick={retryCalculation}>
              Retry calculation
            </button>
          </p>{/if}
      </div>
    </div>
  {/if}

  <main id="workbench" class="workbench" tabindex="-1">
    <section class="panel output-panel" aria-labelledby="output-heading" aria-busy={waveformPending}>
      <div class="panel-heading output-heading">
        <div>
          <span class="eyebrow">02 / SIGNAL</span>
          <h2 id="output-heading">Waveform</h2>
        </div>
        <span class={['mode-badge', { 'delta-badge': form.delta }]}>{form.delta ? 'Δ DELTA' : 'ABSOLUTE'}</span>
      </div>
      <div class="signal-caption">
        <span class="signal-line"></span><span>{outputName}</span>{#if waveformPending}<span
            class="updating-label"
          >
            updating …
          </span>{/if}
      </div>
      <div class="main-plot">
        <WavePlot
          values={result?.generation.values}
          pending={waveformPending}
          label={form.delta ? 'Output as delta values' : 'Output waveform'}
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
        min={1}
        max={limits.maximumPointCount}
        error={validation.errors.pointCount}
        help="1 to 999,999 values. Both patterns use the same count."
      />
      <div class="count-presets" aria-label="Common table lengths">
        {#each [128, 256, 512, 1024] as count (count)}
          <button
            type="button"
            class={{ chosen: selectedCount === count }}
            aria-pressed={selectedCount === count}
            onclick={() => (form.pointCount = String(count))}
          >
            {count}
          </button>
        {/each}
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
      <label class="check-control setting-toggle" title="Average both patterns before rounding.">
        <input type="checkbox" bind:checked={form.mix} />
        <span><strong>Mix A + B</strong><small>Average of both patterns</small></span>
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

    <section class="panel patterns-panel" aria-labelledby="patterns-heading">
      <div class="panel-heading">
        <div>
          <span class="eyebrow">03 / PATTERNS</span>
          <h2 id="patterns-heading">Shape the signal</h2>
        </div>
        <span class="pattern-count">{patterns.length} patterns</span>
      </div>
      <div class="pattern-tabs" role="tablist" aria-label="Edit patterns and select the output">
        {#each tabs as tab, index (tab.label)}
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
        {/each}
      </div>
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
        {form.mix ? 'Both patterns contribute to the output.' : 'The selected pattern determines the output.'}
      </p>
    </section>

    <section class="panel export-panel" aria-labelledby="export-heading" aria-busy={working}>
      <div class="panel-heading export-heading">
        <div>
          <span class="eyebrow">04 / EXPORT</span>
          <h2 id="export-heading">Export your data</h2>
        </div>
        <div class="export-actions">
          <button
            class="button button-secondary"
            type="button"
            onclick={copy}
            disabled={!canExport || !!exportResult?.exported.isBinary || copying}
            title={exportSettings.format === 'binary'
              ? 'Binary data is downloaded as a file.'
              : 'Copy the entire table as text'}
          >
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.7"
              aria-hidden="true"
            >
              <rect x="8" y="8" width="12" height="13" rx="2" /><path
                d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h3"
              />
            </svg>
            {copying ? 'Copying …' : 'Copy'}
          </button>
          <button class="button button-primary" type="button" onclick={download} disabled={!canExport}>
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.8"
              aria-hidden="true"
            >
              <path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4" />
            </svg>
            Download
          </button>
        </div>
      </div>
      <div class="export-controls">
        <div class="select-field">
          <label class="field-label" for="export-format">File format</label>
          <select id="export-format" bind:value={exportSettings.format}>
            {#each exportFormats as item (item.id)}<option value={item.id}>{item.label}</option>{/each}
          </select>
        </div>
        <div class="select-field">
          <label class="field-label" for="number-base">Number base</label>
          <select
            id="number-base"
            bind:value={exportSettings.numberBase}
            disabled={exportSettings.format === 'binary'}
          >
            <option value="decimal">Decimal</option>
            <option value="hex">Hexadecimal</option>
          </select>
        </div>
        <div class="select-field">
          <label class="field-label" for="element-type">Element type</label>
          <select id="element-type" bind:value={exportSettings.elementType}>
            {#each elementTypes as item (item.id)}<option value={item.id}>{item.label}</option>{/each}
          </select>
        </div>
      </div>
      <div class={['code-window', { 'code-pending': working }]}>
        <div class="code-titlebar">
          <span>
            <span class="code-dot"></span>{exportSettings.format === 'binary' ? 'HEX PREVIEW' : 'SOURCE CODE'}
          </span><span>
            {actualTypeLabel}{exportResult
              ? ` · ${exportResult.deferred ? 'On demand' : bytesLabel(exportSize)}`
              : ''}
          </span>
        </div>
        <textarea
          class="code-preview"
          readonly
          spellcheck="false"
          wrap="off"
          aria-label={exportSettings.format === 'binary' ? 'Binary file hex preview' : 'Generated source preview'}
          value={exportResult?.previewText ??
            (errorMessage
              ? canRetry
                ? '// Retry the calculation.'
                : '// Please correct the inputs.'
              : '// Preparing table …')}></textarea>
      </div>
      <div class="preview-note">
        <span>
          {#if exportResult?.exported.isBinary}
            Hexdump: {integerFormat.format(Math.min(exportSize, BINARY_PREVIEW_BYTES))} of {integerFormat.format(
              exportSize,
            )}
            {exportSize === 1 ? 'byte' : 'bytes'}. The download contains the complete table.
          {:else if exportResult?.previewLimited}
            Preview: {integerFormat.format(exportResult.previewSampleCount)} of {integerFormat.format(exportCount)} values.
            Copy and download include the complete table.
          {:else if exportResult}
            Complete preview · {integerFormat.format(exportCount)} {exportCount === 1 ? 'value' : 'values'}
          {:else if working}
            Preparing the current export …
          {:else}
            No valid export available.
          {/if}
        </span>
        {#if exportResult}<span class="file-extension">{exportResult.exported.fileExtension}</span>{/if}
      </div>
      <p class={['action-status', { 'action-error': actionFailed }]} role="status" aria-live="polite">
        {actionMessage || '\u00a0'}
      </p>
    </section>
  </main>

  <Guide bind:open={guideOpen} />

  <footer class="app-footer">
    <span><span class="local-dot"></span>Calculated locally in your browser</span><span>
      BOUNCEME <span class="footer-separator">/</span> WAVE TABLE WORKSPACE
    </span>
  </footer>
</div>
