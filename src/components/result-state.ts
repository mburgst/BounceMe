import type { GeneratorSettings, PatternSettings } from '../lib/core';
import type { ExportSettings } from '../lib/export';
import { describeRequest, previewChanges } from '../lib/generation-identity';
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

/** A request owns the frozen values it will send. Keys are for comparison only. */
export function createRequest(input: GeneratorSettings, options: ExportSettings) {
  const identity = describeRequest(input);
  const format = Object.freeze({ ...options });
  const fileKey = JSON.stringify([
    format.format,
    format.elementType,
    format.format === 'binary' ? null : format.numberBase,
  ]);
  return Object.freeze({
    ...identity,
    format,
    fileKey,
    outputKey: identity.absoluteKey + identity.delta,
    requestKey: identity.generationKey + fileKey,
  });
}
export type CalculationRequest = ReturnType<typeof createRequest>;
export type ActiveCalculation = CompletedCalculation & { request: CalculationRequest };

/** Keep only previews whose actual inputs still match while the output changes. */
export function currentPreviews(completed: ActiveCalculation | null, next: CalculationRequest | null) {
  if (!completed || !next) return {};
  const { generation } = completed.snapshot;
  if (completed.generationKey === next.generationKey) return generation;
  const changes = previewChanges(completed.request, next);
  return {
    pattern1Values: !changes.pattern1Values ? generation.pattern1Values : undefined,
    pattern2Values: !changes.pattern2Values ? generation.pattern2Values : undefined,
  };
}

const numericKeys = ['phases', 'phaseShift', 'startPercent', 'endPercent', 'seed', 'randomPercent'] as const;
function numericEdit(before: PatternSettings, after: PatternSettings) {
  if (before.patternId !== after.patternId || before.randomize !== after.randomize) return false;
  return numericKeys.some(key => before[key] !== after[key]);
}

function sliderDelay(count: number) {
  if (count <= 8192) return 0;
  if (count <= 65536) return 24;
  if (count <= 262144) return 64;
  return 120;
}

/** Keep typing and export grace independent of the slider's computational cost. */
export function calculationDelay(
  before: GeneratorSettings | undefined,
  next: GeneratorSettings,
  finishingExport: boolean,
  rangeInput = false,
) {
  if (finishingExport) return 120;
  if (!before) return 0;
  if (before.pointCount !== next.pointCount || before.minimum !== next.minimum || before.maximum !== next.maximum)
    return 120;
  const patternEdit = numericEdit(before.pattern1, next.pattern1) || numericEdit(before.pattern2, next.pattern2);
  if (
    (rangeInput && patternEdit) ||
    before.crossfade !== next.crossfade ||
    before.gainA !== next.gainA ||
    before.gainB !== next.gainB
  ) {
    return sliderDelay(next.pointCount);
  }
  return patternEdit ? 120 : 0;
}
