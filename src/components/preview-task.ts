import type { EngineSnapshot } from '../lib/engine-task';
import type { ExportHistory } from './export-history';
import { calculationDelay, type ActiveCalculation, type CalculationRequest } from './result-state';

export function completedResult(
  request: CalculationRequest,
  snapshot: EngineSnapshot,
  chartOnly = false,
): ActiveCalculation {
  return {
    request,
    snapshot,
    generationKey: request.generationKey,
    requestKey: chartOnly ? '' : request.requestKey,
  };
}

/** A file may survive a channel edit, but a cache hit must never restore stale previews. */
export function planPreview(
  history: ExportHistory,
  request: CalculationRequest | null,
  previous: CalculationRequest | null,
  completed: ActiveCalculation | null,
  pending: boolean,
  rangeInput = false,
) {
  const generation =
    completed && completed.generationKey === request?.generationKey ? completed.snapshot.generation : undefined;
  const cached = history.select(request?.outputKey ?? '', request?.fileKey ?? '', generation);
  if (!request) return { kind: 'clear' } as const;
  if (cached) return { kind: 'reuse', request, cached } as const;
  const same = previous?.generationKey === request.generationKey;
  // Only an export of the same generation gets time to finish during debounce.
  const delay = calculationDelay(previous?.settings, request.settings, same && pending, rangeInput);
  return { kind: 'run', request, cancel: !same, delay } as const;
}
