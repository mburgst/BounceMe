import type { EngineSnapshot } from '../lib/engine-task';

/** Keep the settings identities beside the snapshot they actually produced. */
export interface CompletedCalculation {
  generationKey: string;
  requestKey: string;
  snapshot: EngineSnapshot;
}

export interface RequestedResult {
  generationKey: string;
  requestKey: string;
  pending: boolean;
  failed: boolean;
}

/**
 * Graphs remain reusable during export-only updates. Source text and metadata
 * are exposed only for the fully matching, successful request.
 */
export function selectCurrentResults(
  completed: CompletedCalculation | null,
  requested: RequestedResult,
): { waveform: EngineSnapshot | null; exported: EngineSnapshot | null } {
  const waveform =
    completed &&
    requested.generationKey &&
    requested.requestKey &&
    completed.generationKey === requested.generationKey
      ? completed.snapshot
      : null;
  const exported =
    waveform && completed!.requestKey === requested.requestKey && !requested.pending && !requested.failed
      ? waveform
      : null;
  return { waveform, exported };
}
