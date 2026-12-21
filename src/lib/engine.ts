import type { GenerationResult, GeneratorSettings } from './core';
import type { ExportSettings } from './export';
import { EngineWorkerError, ExportRangeError } from './engine-errors';
import {
  generationIdentity,
  generationChanges,
  type EngineSnapshot,
  type EngineRequest,
  type EngineResponse,
} from './engine-task';
import { restoreEngineSnapshot } from './engine-transport';

export interface Engine {
  update(
    settings: GeneratorSettings,
    exportSettings: ExportSettings,
    previewOnly?: boolean,
  ): Promise<EngineSnapshot>;
  /** Stop unfinished work while retaining an idle worker and its caches. */
  cancel(): void;
  destroy(): void;
}

export interface WorkerPort {
  onmessage: ((event: MessageEvent<EngineResponse>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  onmessageerror: ((event: MessageEvent) => void) | null;
  postMessage(message: EngineRequest): void;
  terminate(): void;
}

function aborted(message: string): Error {
  const error = new Error(message);
  error.name = 'AbortError';
  return error;
}

/** Terminating obsolete work keeps large tables from blocking newer edits. */
export function createEngine(
  factory: () => WorkerPort = () => new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module' }),
  timeoutMs = 60_000,
): Engine {
  let worker: WorkerPort | undefined;
  let nextId = 0;
  let destroyed = false;
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  let received:
    | {
        identity: ReturnType<typeof generationIdentity>;
        generationId: number;
        key: string;
        generation: GenerationResult;
      }
    | undefined;
  let pending:
    | {
        id: number;
        key: string;
        identity: ReturnType<typeof generationIdentity>;
        pointCount: number;
        resolve: (value: EngineSnapshot) => void;
        reject: (reason: Error) => void;
      }
    | undefined;

  function stopWorker() {
    clearTimeout(watchdog);
    worker?.terminate();
    worker = undefined;
    received = undefined;
  }

  function cancelPending(message: string) {
    if (!pending) return;
    const current = pending;
    pending = undefined;
    stopWorker();
    current.reject(aborted(message));
  }

  function getWorker() {
    if (worker) return worker;
    const created = factory();
    created.onmessage = ({ data }) => {
      if (worker !== created || !pending) return;
      if (data && Number.isSafeInteger(data.id) && data.id > 0 && data.id !== pending.id) return;
      const current = pending;
      pending = undefined;
      clearTimeout(watchdog);
      try {
        if (!data || data.id !== current.id || typeof data.ok !== 'boolean')
          throw new Error('Invalid worker response.');
        if (!data.ok) {
          if (typeof data.error !== 'string' || !data.error) throw new Error('Invalid worker error response.');
          // A reported calculation/export rejection leaves the last delivered
          // generation paired with the worker's transfer cache.
          current.reject(data.kind === 'export' ? new ExportRangeError(data.error) : new Error(data.error));
          return;
        }
        if (!Number.isSafeInteger(data.generationId) || data.generationId < 1 || !data.snapshot) {
          throw new Error('Invalid worker generation identifier.');
        }
        let generation = data.snapshot.generation;
        if (data.patch) {
          if (!received || generation !== null || data.patch.baseId !== received.generationId) {
            throw new Error('The worker update references a stale generation.');
          }
          const changes = { ...data.patch.changes };
          const { absoluteFrom, valuesFromAbsolute } = data.patch;
          if (absoluteFrom !== undefined) {
            const expected = current.identity.output === 'a' ? 'pattern1Values' : 'pattern2Values';
            if (current.identity.output === 'mix' || absoluteFrom !== expected || changes.absoluteValues)
              throw new Error('Invalid pattern reference.');
            changes.absoluteValues = changes[absoluteFrom] ?? received.generation[absoluteFrom];
          }
          if (valuesFromAbsolute !== undefined) {
            if (valuesFromAbsolute !== true || current.identity.delta || changes.values)
              throw new Error('Invalid output reference.');
            changes.values = changes.absoluteValues ?? received.generation.absoluteValues;
          }
          const required = generationChanges(received.identity, current.identity);
          for (const field of ['pattern1Values', 'pattern2Values', 'absoluteValues', 'values'] as const) {
            if (required[field] && !Object.hasOwn(changes, field))
              throw new Error('Incomplete generation update: ' + field);
          }
          if (!Object.hasOwn(changes, 'startValue')) throw new Error('Missing generation anchor.');
          generation = { ...received.generation, ...changes };
        }
        if (generation === null) {
          if (!received || received.generationId !== data.generationId || received.key !== current.key) {
            throw new Error('The worker referenced a missing or mismatched generation.');
          }
        } else {
          if (
            data.generationId !== (received?.generationId ?? 0) + 1 ||
            !generation ||
            ![
              generation.values,
              generation.absoluteValues,
              generation.pattern1Values,
              generation.pattern2Values,
            ].every(values => values instanceof Int32Array && values.length === current.pointCount) ||
            generation.startValue !== generation.absoluteValues[0] ||
            generation.startValue !== generation.values[0]
          ) {
            throw new Error('The worker returned invalid generation data.');
          }
          received = { identity: current.identity, generationId: data.generationId, key: current.key, generation };
        }
        current.resolve(restoreEngineSnapshot(data.snapshot, received!.generation));
      } catch (error) {
        stopWorker();
        const detail = error instanceof Error ? error.message : String(error);
        current.reject(
          new EngineWorkerError(`The calculation result could not be read: ${detail}`, { cause: error }),
        );
      }
    };
    created.onerror = () => {
      if (worker !== created) return;
      const current = pending;
      pending = undefined;
      stopWorker();
      current?.reject(
        new EngineWorkerError(
          'The calculation worker stopped unexpectedly. Please try again. If the problem continues, reload the page and check that the worker file is accessible.',
        ),
      );
    };
    created.onmessageerror = () => {
      if (worker !== created) return;
      const current = pending;
      pending = undefined;
      stopWorker();
      current?.reject(new EngineWorkerError('The calculation result could not be read. Please try again.'));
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
            pending = {
              id,
              identity,
              key: identity.generationKey,
              pointCount: plainSettings.pointCount,
              resolve,
              reject,
            };
            // A silent worker produces neither an error nor a message. Retry once
            // from a clean session, then expose the normal retry control.
            watchdog = setTimeout(() => {
              if (pending?.id !== id) return;
              pending = undefined;
              stopWorker();
              if (retry) {
                reject(
                  new EngineWorkerError('Calculation timed out twice. Please retry or reduce the table size.'),
                );
                return;
              }
              try {
                send(true);
              } catch (error) {
                pending = undefined;
                stopWorker();
                reject(new EngineWorkerError('The calculation worker could not be restarted.', { cause: error }));
              }
            }, timeoutMs);
            getWorker().postMessage({
              id,
              settings: plainSettings,
              exportSettings: format,
              ...(previewOnly && { previewOnly }),
            });
          };
          send(false);
        } catch (error) {
          pending = undefined;
          stopWorker();
          reject(
            new EngineWorkerError(
              'The calculation worker could not be started or reached. Please try again. If the problem continues, reload the page and check that the worker file is accessible.',
              { cause: error },
            ),
          );
        }
      });
    },
    cancel() {
      cancelPending('The calculation was cancelled.');
    },
    destroy() {
      destroyed = true;
      cancelPending('The calculation has stopped.');
      stopWorker();
    },
  };
}
