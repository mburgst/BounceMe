<script lang="ts">
  import type { Calculation } from './calculation.svelte.ts';
  import { BINARY_PREVIEW_BYTES, elementTypes, exportFormats, type ExportSettings } from '../lib/export/settings';
  let {
    exportSettings = $bindable(),
    calculation,
    download,
  }: { exportSettings: ExportSettings; calculation: Calculation; download: () => Promise<void> } = $props();
  const { working, canExport, copying, exportResult, errorMessage, canRetry, actionFailed, actionMessage } =
    $derived(calculation);
  const copy = () => calculation.copy();
  const integerFormat = new Intl.NumberFormat('en-US');
  const shortFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
  const exportSize = $derived(exportResult?.fileBytes ?? 0);
  const exportCount = $derived(exportResult?.generation.values.length ?? 0);
  const actualTypeLabel = $derived(
    exportResult?.exported.actualElementType.replace('uint', 'UInt').replace(/^int/, 'Int') ?? '—',
  );
  function bytesLabel(bytes: number): string {
    return bytes < 1024
      ? `${integerFormat.format(bytes)} B`
      : bytes < 1024 * 1024
        ? `${shortFormat.format(bytes / 1024)} KiB`
        : `${shortFormat.format(bytes / (1024 * 1024))} MiB`;
  }
</script>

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
          ? ` · ${exportResult.deferred && !exportResult.exported.isBinary ? 'On demand' : bytesLabel(exportSize)}`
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
          ? calculation.exportBlocked
            ? '// Choose a compatible element type or format.'
            : canRetry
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
