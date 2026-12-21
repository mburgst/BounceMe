import {
  generate,
  validateSettings,
  type GeneratorSettings,
  type GenerationResult,
  type PatternSettings,
} from './core';
import { outputValues } from './core/generator';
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

interface CachedGeneration {
  sampleKey: string;
  output: 'mix' | 'a' | 'b';
  delta: boolean;
  generation: GenerationResult;
}

/** One calculation is shared by the graph, preview, clipboard and download. */
export class EngineSession {
  private cached?: CachedGeneration;

  private calculate(settings: GeneratorSettings): GenerationResult {
    // Validate before canonicalizing. An invalid cycle count can alias a valid one.
    validateSettings(settings);
    const { mix, activePattern, delta, ...samples } = canonicalGenerationSettings(settings);
    const sampleKey = JSON.stringify(samples);
    const output = mix ? 'mix' : activePattern === 0 ? 'a' : 'b';
    const previous = this.cached;
    let generation: GenerationResult;
    if (!previous || previous.sampleKey !== sampleKey || (mix && previous.output !== 'mix')) {
      // Entering mix mode requires unrounded samples, never the two previews.
      generation = generate(settings);
    } else {
      const current = previous.generation;
      const sameOutput = previous.output === output;
      if (sameOutput && previous.delta === delta) return current;
      const absoluteValues = sameOutput
        ? current.absoluteValues
        : (output === 'a' ? current.pattern1Values : current.pattern2Values).slice();
      generation = {
        ...current,
        absoluteValues,
        startValue: absoluteValues[0]!,
        values: outputValues(absoluteValues, delta),
      };
    }
    this.cached = { sampleKey, output, delta, generation };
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
