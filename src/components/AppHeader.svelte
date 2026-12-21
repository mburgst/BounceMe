<script lang="ts">
  let {
    version,
    errorMessage,
    working,
    canRetry,
    reset,
    guideOpen = $bindable(),
  }: {
    version: string;
    errorMessage: string;
    working: boolean;
    canRetry: boolean;
    reset: () => void;
    guideOpen: boolean;
  } = $props();
  const statusLabel = $derived(
    errorMessage ? (canRetry ? 'Calculation failed' : 'Check inputs') : working ? 'Calculating …' : 'Ready',
  );
</script>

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
