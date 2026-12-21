import {
  generate,
  validateSettings,
  type GeneratorSettings,
  type GenerationResult,
  type PatternSettings,
} from './core';
import { outputValues, samplePattern } from './core/generator';
import {
  BINARY_PREVIEW_BYTES,
  exportWithRange,
  exportText,
  type ExportSettings,
  type ExportResult,
} from './export';

export const TEXT_PREVIEW_LIMIT = 8192;

export interface EngineSnapshot {
  generation: GenerationResult;
  exported: ExportResult;
  previewText: string;
  previewLimited: boolean;
  previewSampleCount: number;
  computeMs: number;
  min: number;
  max: number;
}

export interface EngineRequest {
  id: number;
  settings: GeneratorSettings;
  exportSettings: ExportSettings;
}

/** Full text is omitted; a null generation reuses the last delivery, optionally with a patch. */
export type EngineTransportSnapshot = Omit<EngineSnapshot, 'generation' | 'exported'> & {
  generation: GenerationResult | null;
  exported: Omit<ExportResult, 'text'>;
};

export type EngineResponse =
  | {
      id: number;
      ok: true;
      generationId: number;
      snapshot: EngineTransportSnapshot;
      patch?: { baseId: number; changes: Partial<GenerationResult> };
    }
  | { id: number; ok: false; error: string };

/** Canonicalize only settings that cannot affect either generated pattern. */
export function canonicalGenerationSettings(settings: GeneratorSettings): GeneratorSettings {
  const pattern = (value: PatternSettings): PatternSettings => {
    // Integer sampling uses (phases * index) % pointCount. Whole multiples of
    // the sample count cannot change either waveform or its per-index noise.
    const phases = value.phases % settings.pointCount;
    return value.randomize === false || value.randomPercent === 0
      ? { ...value, phases, randomize: false, randomPercent: 0, seed: 1 }
      : { ...value, phases };
  };
  return {
    ...settings,
    pattern1: pattern(settings.pattern1),
    pattern2: pattern(settings.pattern2),
    activePattern: settings.mix ? 0 : settings.activePattern,
  };
}

/** Validate original settings before using this identity to reuse a result. */
export function generationSettingsKey(settings: GeneratorSettings): string {
  return JSON.stringify(canonicalGenerationSettings(settings));
}

/** A preview depends only on its own canonical settings and the shared output bounds. */
export function patternKeys(settings: GeneratorSettings) {
  const { pointCount, minimum, maximum, pattern1, pattern2 } = settings;
  const bounds = [pointCount, minimum, maximum];
  return { keyA: JSON.stringify([bounds, pattern1]), keyB: JSON.stringify([bounds, pattern2]) };
}

export function generationIdentity(settings: GeneratorSettings) {
  const canonical = canonicalGenerationSettings(settings);
  const output = canonical.mix ? 'mix' : canonical.activePattern === 0 ? 'a' : 'b';
  return { ...patternKeys(canonical), output, delta: canonical.delta } as const;
}

/** Independent checks on each side of the worker boundary. */
export function generationChanges(
  before: ReturnType<typeof generationIdentity>,
  after: ReturnType<typeof generationIdentity>,
) {
  const pattern1Values = before.keyA !== after.keyA;
  const pattern2Values = before.keyB !== after.keyB;
  const absoluteValues =
    before.output !== after.output ||
    (after.output !== 'b' && pattern1Values) ||
    (after.output !== 'a' && pattern2Values);
  return {
    pattern1Values,
    pattern2Values,
    absoluteValues,
    values: absoluteValues || before.delta !== after.delta,
  };
}

type CachedGeneration = ReturnType<typeof generationIdentity> & { generation: GenerationResult };

/** One calculation is shared by the graph, preview, clipboard and download. */
export class EngineSession {
  private cached?: CachedGeneration;

  private calculate(settings: GeneratorSettings): GenerationResult {
    // Validate before canonicalizing. An invalid cycle count can alias a valid one.
    validateSettings(settings);
    const identity = generationIdentity(settings);
    const previous = this.cached;
    const changes = previous && generationChanges(previous, identity);
    let generation: GenerationResult;
    if (
      !previous ||
      !changes ||
      (changes.pattern1Values && changes.pattern2Values) ||
      (identity.output === 'mix' && changes.absoluteValues)
    ) {
      // Averaging two rounded previews can change the result.
      generation = generate(settings);
    } else {
      const current = previous.generation;
      if (!changes.values && !changes.pattern1Values && !changes.pattern2Values) return current;
      const pattern1Values = changes.pattern1Values
        ? samplePattern(settings.pattern1, settings)
        : current.pattern1Values;
      const pattern2Values = changes.pattern2Values
        ? samplePattern(settings.pattern2, settings)
        : current.pattern2Values;
      const absoluteValues = changes.absoluteValues
        ? (identity.output === 'a' ? pattern1Values : pattern2Values).slice()
        : current.absoluteValues;
      const values = changes.values ? outputValues(absoluteValues, identity.delta) : current.values;
      generation = { pattern1Values, pattern2Values, absoluteValues, startValue: absoluteValues[0]!, values };
    }
    this.cached = { ...identity, generation };
    return generation;
  }

  run(settings: GeneratorSettings, exportSettings: ExportSettings): EngineSnapshot {
    const started = performance.now();
    const generation = this.calculate(settings);
    const { exported, min, max } = exportWithRange(generation.values, exportSettings);
    const count = generation.values.length;
    const limit = exported.isBinary
      ? Math.floor(BINARY_PREVIEW_BYTES / (exported.bytes.length / count))
      : TEXT_PREVIEW_LIMIT;
    const previewSampleCount = Math.min(count, limit);
    const previewLimited = count > limit;
    const previewText =
      !exported.isBinary && previewLimited
        ? exportText(generation.values.subarray(0, TEXT_PREVIEW_LIMIT), {
            ...exportSettings,
            elementType: exported.actualElementType,
          })
        : exported.text;
    return {
      generation,
      exported,
      previewText,
      previewLimited,
      previewSampleCount,
      computeMs: performance.now() - started,
      min,
      max,
    };
  }
}
