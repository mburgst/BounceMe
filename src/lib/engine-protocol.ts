import type { GenerationResult, GeneratorSettings } from './core';
import type { ExportResult, ExportSettings } from './export';

// Both sender and receiver must visit the same arrays in dependency order.
export const generationFields = [
  'pattern1Values',
  'pattern2Values',
  'absoluteValues',
  'values',
] as const satisfies readonly (keyof GenerationResult)[];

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

/** Cache maintenance has no request ID and never sends a reply. */
export type WorkerInput = EngineRequest | 'releaseMixer';

export interface EngineRequest {
  id: number;
  settings: GeneratorSettings;
  exportSettings: ExportSettings;
  previewOnly?: boolean;
}

/** Full text is omitted; a null generation reuses the last delivery, optionally with a patch. */
export type EngineTransportSnapshot<T extends GenerationResult | null = GenerationResult | null> = Omit<
  EngineSnapshot,
  'generation' | 'exported'
> & {
  generation: T;
  exported: Omit<ExportResult, 'text'>;
};

export type EngineResponse = WorkerSuccess | WorkerFailure;
/** Full deliveries stand alone. Only replies based on the previous generation can carry a patch. */
export type WorkerSuccess = {
  id: number;
  ok: true;
  generationId: number;
} & (
  | { snapshot: EngineTransportSnapshot<GenerationResult>; patch?: never }
  | { snapshot: EngineTransportSnapshot<null>; patch?: GenerationPatch }
);
export interface WorkerFailure {
  id: number;
  ok: false;
  error: string;
  kind?: 'export';
}

type PreviewField = 'pattern1Values' | 'pattern2Values';
export interface GenerationPatch {
  baseId: number;
  changes: Partial<GenerationResult>;
  sharedPreview?: PreviewField;
  absoluteFrom?: PreviewField;
  valuesFromAbsolute?: true;
}
