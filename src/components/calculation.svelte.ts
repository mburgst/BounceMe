import { onMount, untrack } from 'svelte';
import { createEngine, type Engine } from '../lib/engine';
import { EngineWorkerError, ExportRangeError } from '../lib/engine-errors';
import type { EngineSnapshot } from '../lib/engine-task';
import type { ExportSettings } from '../lib/export';
import { ExportHistory } from './export-history';
import { createExportActions } from './export-actions';
import { completedResult, planPreview } from './preview-task';
import type { FormValidation } from './form-state';
import {
  createRequest,
  currentPreviews,
  selectCurrentResults,
  type CalculationRequest,
  type ActiveCalculation,
} from './result-state';

export type Calculation = ReturnType<typeof createCalculation>;

export function createCalculation(readForm: () => FormValidation, readFormat: () => ExportSettings) {
  let engine = $state.raw<Engine | null>(null);
  let completed = $state.raw<ActiveCalculation | null>(null);
  let pending = $state(true);
  let error = $state.raw<Error | null>(null);
  let revision = $state(0);
  let version = 0;
  let rangeInput = false;
  let running = 0;
  let waiting: (() => void) | undefined;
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
    if (snapshot.deferred) snapshot = history.resolvePreview(task, snapshot, completed);
    else history.remember(task.fileKey, snapshot);
    completed = completedResult(task, snapshot);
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
    if (started === version) completed = completedResult(task, snapshot, true);
  }

  async function runPreview(instance: Engine, task: CalculationRequest, started: number) {
    running = started;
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
      // A replacement may already be running after a hard cancellation.
      if (running === started) {
        running = 0;
        const resume = waiting;
        waiting = undefined;
        resume?.();
      }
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
    generationKey;
    revision;
    const plan = untrack(() => planPreview(history, request, previous, completed, pending, rangeInput));
    previous = plan.kind === 'clear' ? null : plan.request;
    const started = ++version;
    actions.invalidate();
    error = null;
    // During a drag the worker may finish its current preview and keep
    // both source caches. The version check still rejects obsolete replies.
    const follow = plan.kind === 'run' && plan.cancel && rangeInput && running !== 0;
    if (follow) instance?.supersedePreview();
    else if (plan.kind !== 'run' || plan.cancel) instance?.cancel();
    if (plan.kind === 'clear') {
      pending = false;
      completed = null;
      return;
    }
    if (!instance) return;
    if (plan.kind === 'reuse') {
      completed = completedResult(plan.request, plan.cached);
      pending = false;
      return;
    }
    pending = true;
    const run = () => void runPreview(instance, plan.request, started);
    const timer = setTimeout(() => {
      if (follow && running) waiting = run;
      else run();
    }, plan.delay);
    // Each new edit replaces the sole waiting request, even after its
    // timer fired. Invalid inputs and unmounts discard it as well.
    return () => {
      clearTimeout(timer);
      waiting = undefined;
    };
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
    // Keyboard steps use the focused control. Pointer and touch events
    // can change a slider without moving focus.
    noteInput(event: Event) {
      rangeInput = (event.target as HTMLInputElement).type === 'range';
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
