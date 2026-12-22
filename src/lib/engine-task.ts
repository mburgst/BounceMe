import type { GeneratorSettings, GenerationResult } from './core/types';
import { GenerationCache } from './generation-cache';
import { typeInfo } from './export/settings';
export { canonicalGenerationSettings, generationSettingsKey } from './generation-identity';
import {
  TEXT_PREVIEW_LIMIT,
  BINARY_PREVIEW_BYTES,
  TableEncoder,
  exportText,
  type ExportSettings,
  type ExportResult,
} from './export';

export { TEXT_PREVIEW_LIMIT };

export interface EngineSnapshot {
  generation: GenerationResult;
  /** A preview has no downloadable bytes until a complete export is requested. */
  deferred: boolean;
  /** Full binary size even when deferred. A deferred text file has no known size yet. */
  fileBytes: number;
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
  previewOnly?: boolean;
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
      patch?: GenerationPatch;
    }
  | { id: number; ok: false; error: string; kind?: 'export' };

export interface GenerationPatch {
  baseId: number;
  changes: Partial<GenerationResult>;
  sharedPreview?: 'pattern1Values' | 'pattern2Values';
  absoluteFrom?: 'pattern1Values' | 'pattern2Values';
  valuesFromAbsolute?: true;
}

/** One calculation is shared by the graph, preview, clipboard and download. */
export class EngineSession {
  private readonly generations = new GenerationCache();
  private readonly encoder = new TableEncoder();
  private lastPreview?: { source: Int32Array; key: string; text: string };

  run(settings: GeneratorSettings, exportSettings: ExportSettings, previewOnly = false): EngineSnapshot {
    const started = performance.now();
    const generation = this.generations.calculate(settings);
    if (this.lastPreview?.source !== generation.values) this.lastPreview = undefined;
    const { exported, min, max, deferred } = this.encoder.encode(
      generation.values,
      exportSettings,
      previewOnly ? TEXT_PREVIEW_LIMIT : undefined,
    );
    const count = generation.values.length;
    const width = typeInfo[exported.actualElementType].width;
    const limit = exported.isBinary ? BINARY_PREVIEW_BYTES / width : TEXT_PREVIEW_LIMIT;
    const previewSampleCount = Math.min(count, limit);
    const previewLimited = count > limit;
    let previewText: string;
    if (previewLimited && !exported.isBinary) {
      const key = [exportSettings.format, exportSettings.numberBase, exported.actualElementType].join('/');
      previewText = deferred
        ? exported.text
        : this.lastPreview?.key === key
          ? this.lastPreview.text
          : exportText(generation.values.subarray(0, TEXT_PREVIEW_LIMIT), {
              ...exportSettings,
              elementType: exported.actualElementType,
            });
      this.lastPreview = { source: generation.values, key, text: previewText };
    } else previewText = exported.text;
    return {
      generation,
      exported,
      deferred,
      fileBytes: exported.isBinary ? count * width : exported.bytes.length,
      previewText,
      previewLimited,
      previewSampleCount,
      computeMs: performance.now() - started,
      min,
      max,
    };
  }
}
