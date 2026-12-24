import type { GeneratorSettings } from './core/types';
import type { EngineSnapshot } from './engine-protocol';
import { GenerationCache } from './generation-cache';
import { encodeTable } from './export/table-encoder';
import { previewKey } from './export/preview';
import { TEXT_PREVIEW_LIMIT, exportText, type ExportSettings } from './export';

export { TEXT_PREVIEW_LIMIT };
export { canonicalGenerationSettings, generationSettingsKey } from './generation-identity';
export type {
  EngineSnapshot,
  EngineRequest,
  EngineResponse,
  EngineTransportSnapshot,
  GenerationPatch,
} from './engine-protocol';

/** One calculation is shared by the graph, preview, clipboard and download. */
export class EngineSession {
  private readonly generations = new GenerationCache();
  private lastRange?: { source: Int32Array; min: number; max: number };
  private lastPreview?: { source: Int32Array; key: string; text: string };

  releaseMixer() {
    this.generations.releaseMixer();
  }

  run(settings: GeneratorSettings, exportSettings: ExportSettings, previewOnly = false): EngineSnapshot {
    const started = performance.now();
    const generation = this.generations.calculate(settings);
    if (this.lastPreview?.source !== generation.values) this.lastPreview = undefined;
    const { exported, min, max, deferred, plan } = encodeTable(
      generation.values,
      exportSettings,
      previewOnly ? TEXT_PREVIEW_LIMIT : undefined,
      this.lastRange?.source === generation.values ? this.lastRange : undefined,
    );
    this.lastRange = { source: generation.values, min, max };
    const { shown: previewSampleCount, limited: previewLimited } = plan;
    let previewText: string;
    if (previewLimited && !exported.isBinary) {
      const key = previewKey(exportSettings, exported.actualElementType);
      previewText = deferred
        ? exported.text
        : this.lastPreview?.key === key
          ? this.lastPreview.text
          : exportText(generation.values.subarray(0, previewSampleCount), {
              ...exportSettings,
              elementType: exported.actualElementType,
            });
      this.lastPreview = { source: generation.values, key, text: previewText };
    } else previewText = exported.text;
    return {
      generation,
      exported,
      deferred,
      fileBytes: exported.isBinary ? plan.binaryBytes : exported.bytes.length,
      previewText,
      previewLimited,
      previewSampleCount,
      computeMs: performance.now() - started,
      min,
      max,
    };
  }
}
