import type { GeneratorSettings, PatternSettings } from '../lib/core';
import type { ExportSettings } from '../lib/export';
import { describeGeneration } from '../lib/generation-identity';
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
  const identity = describeGeneration(input);
  // A full-level stop has the same output key as an unmixed channel. Preserve
  // the active crossfader so the worker can retain its two unrounded sources.
  const settings =
    input.mix && !identity.settings.mix && input.minimum !== input.maximum
      ? Object.freeze({
          ...identity.settings,
          mix: true,
          mixMode: 'crossfade' as const,
          crossfade: input.crossfade,
        })
      : identity.settings;
  const format = Object.freeze({ ...options });
  return Object.freeze({
    ...identity,
    settings,
    format,
    requestKey: identity.generationKey + JSON.stringify(format),
  });
}
export type CalculationRequest = ReturnType<typeof createRequest>;

/** Keep only previews whose actual inputs still match while the output changes. */
export function currentPreviews(
  completed: (CompletedCalculation & { request: CalculationRequest }) | null,
  next: CalculationRequest | null,
) {
  if (!completed || !next) return {};
  const { generation } = completed.snapshot;
  if (completed.generationKey === next.generationKey) return generation;
  const previous = completed.request;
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
export function calculationDelay(
  before: GeneratorSettings | undefined,
  next: GeneratorSettings,
  finishingExport: boolean,
) {
  if (finishingExport) return 120;
  if (!before) return 0;
  const continuous =
    before.pointCount !== next.pointCount ||
    before.minimum !== next.minimum ||
    before.maximum !== next.maximum ||
    before.crossfade !== next.crossfade ||
    before.gainA !== next.gainA ||
    before.gainB !== next.gainB ||
    numericEdit(before.pattern1, next.pattern1) ||
    numericEdit(before.pattern2, next.pattern2);
  return continuous ? 120 : 0;
}
