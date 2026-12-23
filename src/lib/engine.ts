import type { GeneratorSettings } from './core';
import type { ExportSettings } from './export';
import { EngineWorkerError, ExportRangeError } from './engine-errors';
import { generationIdentity } from './generation-identity';
import type { EngineSnapshot, WorkerInput, EngineResponse, WorkerSuccess, WorkerFailure } from './engine-protocol';
import workerUrl from './worker-url';
import { checkDelivery, type Delivery, type Expectation } from './engine-validation';

export interface Engine {
  update(
    settings: GeneratorSettings,
    exportSettings: ExportSettings,
    previewOnly?: boolean,
  ): Promise<EngineSnapshot>;
  /** Stop unfinished work while retaining an idle worker and its caches. */
  cancel(): void;
  /** Allow a superseded preview to warm the cache, but never retry it. */
  supersedePreview(): void;
  releaseMixer(): void;
  destroy(): void;
}

export interface WorkerPort {
  onmessage: ((event: MessageEvent<EngineResponse>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  onmessageerror: ((event: MessageEvent) => void) | null;
  postMessage(message: WorkerInput): void;
  terminate(): void;
}

function aborted(message: string): Error {
  const error = new Error(message);
  error.name = 'AbortError';
  return error;
}

function workerFailure(data: WorkerFailure) {
  if (typeof data.error !== 'string' || !data.error.trim() || (data.kind !== undefined && data.kind !== 'export'))
    throw new Error('Invalid worker error response.');
  return data.kind === 'export' ? new ExportRangeError(data.error) : new Error(data.error);
}

/** Terminating obsolete work keeps large tables from blocking newer edits. */
export function createEngine(
  factory: () => WorkerPort = () => new Worker(workerUrl, { type: 'module' }),
  timeoutMs = 60_000,
): Engine {
  let worker: WorkerPort | undefined;
  let nextId = 0;
  let destroyed = false;
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  let received: Delivery | undefined;
  let pending:
    | (Expectation & {
        id: number;
        superseded?: boolean;
        resolve: (value: EngineSnapshot) => void;
        reject: (reason: Error) => void;
      })
    | undefined;

  function stopWorker() {
    worker?.terminate();
    worker = undefined;
    received = undefined;
  }

  function takePending() {
    const current = pending;
    pending = undefined;
    clearTimeout(watchdog);
    watchdog = undefined;
    return current;
  }

  function failWorker(reason: Error) {
    const current = takePending();
    stopWorker();
    current?.reject(reason);
  }

  function cancelPending(message: string) {
    if (pending) failWorker(aborted(message));
  }

  async function accept(current: NonNullable<typeof pending>, data: WorkerSuccess) {
    const checks = checkDelivery(data, current, received);
    let deadline = performance.now() + 5;
    for (;;) {
      const step = checks.next();
      if (step.done) {
        received = step.value.delivery;
        takePending();
        current.resolve(step.value.snapshot);
        return;
      }
      if (performance.now() >= deadline) {
        // A task boundary lets the page paint and an edit cancel this delivery.
        await (globalThis.scheduler?.yield?.() ?? new Promise(resolve => setTimeout(resolve, 0)));
        if (pending !== current) return;
        deadline = performance.now() + 5;
      }
    }
  }

  function getWorker() {
    if (worker) return worker;
    const created = factory();
    created.onmessage = async ({ data }) => {
      if (worker !== created || !pending || watchdog === undefined) return;
      if (data && Number.isSafeInteger(data.id) && data.id > 0 && data.id !== pending.id) return;
      const current = pending;
      clearTimeout(watchdog);
      watchdog = undefined;
      try {
        if (!data || data.id !== current.id || typeof data.ok !== 'boolean')
          throw new Error('Invalid worker response.');
        if (!data.ok) {
          // A reported calculation/export rejection leaves the last delivered
          // generation paired with the worker's transfer cache.
          const error = workerFailure(data);
          takePending();
          current.reject(error);
          return;
        }
        await accept(current, data);
      } catch (error) {
        if (pending !== current) return;
        takePending();
        stopWorker();
        const detail = error instanceof Error ? error.message : String(error);
        current.reject(
          new EngineWorkerError(`The calculation result could not be read: ${detail}`, { cause: error }),
        );
      }
    };
    created.onerror = () => {
      if (worker === created)
        failWorker(
          new EngineWorkerError(
            'The calculation worker stopped unexpectedly. Please try again. If the problem continues, reload the page and check that the worker file is accessible.',
          ),
        );
    };
    created.onmessageerror = () => {
      if (worker === created)
        failWorker(new EngineWorkerError('The calculation result could not be read. Please try again.'));
    };
    worker = created;
    return created;
  }

  return {
    update(settings, exportSettings, previewOnly = false) {
      if (destroyed) return Promise.reject(aborted('The calculation has stopped.'));
      cancelPending('Newer settings are being calculated.');
      return new Promise((resolve, reject) => {
        try {
          // Svelte state may be proxied. Snapshot the scalar settings into plain
          // objects before structured cloning; retain NaN for proper validation.
          const plainSettings: GeneratorSettings = {
            ...settings,
            pattern1: { ...settings.pattern1 },
            pattern2: { ...settings.pattern2 },
          };
          const format = { ...exportSettings };
          const identity = generationIdentity(plainSettings);
          const send = (retry: boolean) => {
            const id = ++nextId;
            pending = { id, identity, settings: plainSettings, format, previewOnly, resolve, reject };
            watchdog = setTimeout(() => {
              if (pending?.id !== id) return;
              if (retry) {
                failWorker(
                  new EngineWorkerError('Calculation timed out twice. Please retry or reduce the table size.'),
                );
                return;
              }
              takePending();
              stopWorker();
              send(true);
            }, timeoutMs);
            try {
              getWorker().postMessage({
                id,
                settings: plainSettings,
                exportSettings: format,
                ...(previewOnly && { previewOnly }),
              });
            } catch (error) {
              failWorker(
                new EngineWorkerError(
                  retry
                    ? 'The calculation worker could not be restarted.'
                    : 'The calculation worker could not be started or reached. Please try again. If the problem continues, reload the page and check that the worker file is accessible.',
                  { cause: error },
                ),
              );
            }
          };
          send(false);
        } catch (error) {
          reject(new EngineWorkerError('The calculation settings could not be read.', { cause: error }));
        }
      });
    },
    cancel() {
      cancelPending('The calculation was cancelled.');
    },
    supersedePreview() {
      // One deadline per in-flight request. Further edits must not extend it.
      if (!pending?.previewOnly || pending.superseded || watchdog === undefined) return;
      pending.superseded = true;
      clearTimeout(watchdog);
      watchdog = setTimeout(() => cancelPending('Preview superseded.'), Math.min(2_000, timeoutMs));
    },
    releaseMixer() {
      worker?.postMessage('releaseMixer');
    },
    destroy() {
      destroyed = true;
      failWorker(aborted('The calculation has stopped.'));
    },
  };
}
