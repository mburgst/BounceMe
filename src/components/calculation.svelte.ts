import { onMount, untrack } from 'svelte';
import { createEngine, type Engine } from '../lib/engine';
import { EngineWorkerError, ExportRangeError } from '../lib/engine-errors';
import type { EngineSnapshot } from '../lib/engine-task';
import type { ExportSettings } from '../lib/export';
import { ExportHistory } from './export-history';
import { createExportActions } from './export-actions';
import type { FormValidation } from './form-state';
import {
  createRequest,
  calculationDelay,
  currentPreviews,
  selectCurrentResults,
  type CalculationRequest,
  type CompletedCalculation,
} from './result-state';

export type Calculation = ReturnType<typeof createCalculation>;

export function createCalculation(readForm: () => FormValidation, readFormat: () => ExportSettings) {
  let engine = $state.raw<Engine | null>(null);
  let completed = $state.raw<(CompletedCalculation & { request: CalculationRequest }) | null>(null);
  let pending = $state(true);
  let error = $state.raw<Error | null>(null);
  let revision = $state(0);
  let version = 0;
  let previous: CalculationRequest | null = null;
  const history = new ExportHistory();
  const feedback = $state({ preparing: false, copying: false, message: '', failed: false });
  const actions = createExportActions(feedback, materialize);
  const validation = $derived(readForm());
  const mixing = $derived.by(() => !!validation.settings?.mix);
  const request = $derived(validation.settings ? createRequest(validation.settings, readFormat()) : null);
  const generationKey = $derived(request?.generationKey ?? '');
  const requestKey = $derived(request?.requestKey ?? '');
  const errorMessage = $derived(validation.firstError ?? error?.message ?? '');
  const canRetry = $derived(!!request && error instanceof EngineWorkerError);
  const working = $derived(!!request && !error && (pending || completed?.requestKey !== requestKey));
  const results = $derived(
    selectCurrentResults(completed, { generationKey, requestKey, pending, failed: !!errorMessage }),
  );
  const previews = $derived(currentPreviews(completed, request));
  const canExport = $derived(!!results.exported && !feedback.preparing);

  onMount(() => {
    const instance = createEngine();
    engine = instance;
    return () => {
      version++;
      actions.invalidate();
      instance.destroy();
    };
  });

  // At a full crossfade stop, switching off can leave the request key unchanged.
  $effect(() => {
    if (!mixing) engine?.releaseMixer();
  });

  function accept(task: CalculationRequest, snapshot: EngineSnapshot) {
    if (snapshot.deferred)
      snapshot = history.select(task.outputKey, task.fileKey, snapshot.generation) ?? snapshot;
    else history.remember(task.fileKey, snapshot);
    completed = { generationKey: task.generationKey, requestKey: task.requestKey, request: task, snapshot };
  }

  async function recoverChart(instance: Engine, task: CalculationRequest, started: number) {
    const generation = task.generationKey;
    if (completed?.generationKey === generation) return;
    // The failed export has already generated valid arrays. Recover only the chart.
    const snapshot = await instance.update(
      task.settings,
      { format: 'csv', numberBase: 'decimal', elementType: 'auto' },
      true,
    );
    if (started === version) completed = { generationKey: generation, requestKey: '', request: task, snapshot };
  }

  async function runPreview(instance: Engine, task: CalculationRequest, started: number) {
    try {
      const next = await instance.update(task.settings, task.format, true);
      if (started === version) accept(task, next);
    } catch (reason) {
      if (started !== version) return;
      if (reason instanceof ExportRangeError) {
        try {
          await recoverChart(instance, task, started);
          if (started === version) error = reason;
          return;
        } catch (failure) {
          handleFailure(failure, task, started);
        }
      } else handleFailure(reason, task, started);
    } finally {
      if (started === version) pending = false;
    }
  }

  function handleFailure(reason: unknown, task: CalculationRequest, started: number) {
    if (started !== version || (reason instanceof Error && reason.name === 'AbortError')) return;
    if (completed?.generationKey !== task.generationKey) completed = null;
    error = reason instanceof Error ? reason : new Error(String(reason));
  }

  $effect(() => {
    const instance = engine;
    // Depend on scalar identities only. Equivalent drafts keep the current result.
    requestKey;
    const generation = generationKey;
    revision;
    const task = untrack(() => request);
    const prior = previous;
    previous = task;
    const started = ++version;
    actions.invalidate();
    error = null;
    // A file can outlive a channel edit, but it must never restore stale previews.
    const cached = history.select(
      task?.outputKey ?? '',
      task?.fileKey ?? '',
      untrack(() => (completed?.generationKey === generation ? completed.snapshot.generation : undefined)),
    );
    if (!task) {
      instance?.cancel();
      pending = false;
      completed = null;
      return;
    }
    if (!instance) return;
    const sameGeneration = prior?.generationKey === generation;
    if (!sameGeneration || cached) instance.cancel();
    if (cached) {
      accept(task, cached);
      pending = false;
      return;
    }
    const delay = calculationDelay(prior?.settings, task.settings, sameGeneration && untrack(() => pending));
    pending = true;
    const timer = setTimeout(() => void runPreview(instance, task, started), delay);
    return () => clearTimeout(timer);
  });

  async function materialize(isCurrent: () => boolean) {
    if (!engine || !request) throw new Error('No current calculation.');
    const task = request;
    const started = version;
    const next = await engine.update(task.settings, task.format);
    if (!isCurrent() || started !== version || task.requestKey !== requestKey)
      throw new Error('Export cancelled.');
    if (next.deferred || !next.exported.bytes.length) throw new Error('Incomplete export.');
    accept(task, next);
    return next.exported;
  }

  return {
    get completed() {
      return completed;
    },
    get result() {
      return results.waveform;
    },
    get exportResult() {
      return results.exported;
    },
    get canExport() {
      return canExport;
    },
    get pending() {
      return pending;
    },
    get working() {
      return working;
    },
    get errorMessage() {
      return errorMessage;
    },
    get canRetry() {
      return canRetry;
    },
    get exportBlocked() {
      return error instanceof ExportRangeError;
    },
    get previews() {
      return previews;
    },
    get copying() {
      return feedback.copying;
    },
    get actionMessage() {
      return feedback.message;
    },
    get actionFailed() {
      return feedback.failed;
    },
    retry() {
      if (canRetry) revision++;
    },
    reset() {
      actions.invalidate();
      if (error instanceof EngineWorkerError) revision++;
    },
    async copy() {
      if (canExport && results.exported) await actions.copy(results.exported);
    },
    async download(name: string, delta: boolean) {
      if (canExport && results.exported) await actions.download(results.exported, name, delta);
    },
  };
}
