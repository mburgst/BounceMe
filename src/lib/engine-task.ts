import { generate, validateSettings, type GeneratorSettings, type GenerationResult, type PatternSettings } from './core';
import { exportData, exportText, type ExportSettings, type ExportResult } from './export';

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

/** Full text is omitted; a null generation reuses the last delivered arrays. */
export type EngineTransportSnapshot = Omit<EngineSnapshot, 'generation' | 'exported'> & {
  generation: GenerationResult | null;
  exported: Omit<ExportResult, 'text'>;
};

export type EngineResponse =
  | { id: number; ok: true; generationId: number; snapshot: EngineTransportSnapshot }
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

/** One calculation is shared by the graph, preview, clipboard and download. */
export class EngineSession {
  private generationKey = '';
  private generation: GenerationResult | undefined;
  private minimum = 0;
  private maximum = 0;

  run(settings: GeneratorSettings, exportSettings: ExportSettings): EngineSnapshot {
    const started = performance.now();
    validateSettings(settings);
    const key = generationSettingsKey(settings);
    if (!this.generation || key !== this.generationKey) {
      const next = generate(settings);
      let min = Infinity;
      let max = -Infinity;
      for (const value of next.values) {
        if (value < min) min = value;
        if (value > max) max = value;
      }
      this.generation = next;
      this.generationKey = key;
      this.minimum = min;
      this.maximum = max;
    }
    const generation = this.generation;
    const exported = exportData(generation.values, exportSettings);
    const previewSampleCount = exported.isBinary
      ? Math.min(generation.values.length, Math.floor(256 / (exported.bytes.length / generation.values.length)))
      : Math.min(TEXT_PREVIEW_LIMIT, generation.values.length);
    const previewLimited = exported.isBinary
      ? exported.bytes.length > 256
      : generation.values.length > TEXT_PREVIEW_LIMIT;
    const previewText = !exported.isBinary && previewLimited
      ? exportText(generation.values.subarray(0, TEXT_PREVIEW_LIMIT), {
          ...exportSettings, elementType: exported.actualElementType
        })
      : exported.text;
    return { generation, exported, previewText, previewLimited, previewSampleCount,
      computeMs: performance.now() - started, min: this.minimum, max: this.maximum };
  }
}
