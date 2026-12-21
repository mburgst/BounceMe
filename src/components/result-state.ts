import type { GeneratorSettings, PatternSettings } from '../lib/core';
import { patternKeys } from '../lib/engine-task';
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

/** Keep only previews whose actual inputs still match while the output changes. */
export function currentPreviews(completed: CompletedCalculation | null, key: string) {
  if (!completed || !key) return {};
  const { generation } = completed.snapshot;
  if (completed.generationKey === key) return generation;
  const previous = patternKeys(JSON.parse(completed.generationKey));
  const next = patternKeys(JSON.parse(key));
  return {
    pattern1Values: previous.keyA === next.keyA ? generation.pattern1Values : undefined,
    pattern2Values: previous.keyB === next.keyB ? generation.pattern2Values : undefined,
  };
}

function numericEdit(before: PatternSettings, after: PatternSettings) {
  if (before.patternId !== after.patternId || before.randomize !== after.randomize) return false;
  return (
    before.phases !== after.phases ||
    before.phaseShift !== after.phaseShift ||
    before.startPercent !== after.startPercent ||
    before.endPercent !== after.endPercent ||
    before.seed !== after.seed ||
    before.randomPercent !== after.randomPercent
  );
}

/** Batch typing and slider drags. A pending export gets a short chance to finish. */
export function calculationDelay(previousKey: string, next: GeneratorSettings, finishingExport: boolean) {
  if (finishingExport) return 120;
  if (!previousKey) return 0;
  const before: GeneratorSettings = JSON.parse(previousKey);
  const continuous =
    before.pointCount !== next.pointCount ||
    before.minimum !== next.minimum ||
    before.maximum !== next.maximum ||
    numericEdit(before.pattern1, next.pattern1) ||
    numericEdit(before.pattern2, next.pattern2);
  return continuous ? 120 : 0;
}
