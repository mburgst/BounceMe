import {
  defaultSettings,
  validateSettings,
  type GeneratorSettings,
  type GenerationResult,
  type PatternSettings,
} from './core';
import { phaseRemainder } from './core/phase';
import { mixerSettings } from './core/mixer';
import { generateTable, outputValues, samplePattern, type MixerInputs } from './core/generator';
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
  absoluteFrom?: 'pattern1Values' | 'pattern2Values';
  valuesFromAbsolute?: true;
}

/** Canonicalize only settings that cannot affect either generated pattern. */
export function canonicalGenerationSettings(settings: GeneratorSettings): GeneratorSettings {
  const { minimum, maximum, pointCount, delta } = settings;
  // Equal bounds determine both previews and the output, including the delta anchor.
  if (minimum === maximum) return { ...defaultSettings(), minimum, maximum, pointCount, delta };
  const pattern = (value: PatternSettings): PatternSettings => {
    const endPercent = pointCount === 1 ? value.startPercent : value.endPercent;
    const muted = value.startPercent === 0 && endPercent === 0;
    const noise = value.randomize && value.randomPercent > 0;
    // A muted, asymmetric pattern still depends on the noise span and inversion.
    // Retain the signed remainder used by the exact sampler, without decimal rounding.
    return {
      ...value,
      endPercent,
      phases: muted ? 0 : value.phases % pointCount,
      phaseShift: muted ? 0 : phaseRemainder(value.phaseShift),
      randomize: noise,
      randomPercent: noise ? value.randomPercent : 0,
      seed: noise && !muted ? value.seed : 1,
    };
  };
  const mixer = mixerSettings(settings.mix ? settings : undefined);
  if (mixer.mixMode !== 'crossfade') mixer.crossfade = 50;
  return {
    pointCount,
    minimum,
    maximum,
    pattern1: pattern(settings.pattern1),
    pattern2: pattern(settings.pattern2),
    mix: settings.mix,
    ...mixer,
    activePattern: settings.mix ? 0 : settings.activePattern,
    delta,
  };
}

/** Validate original settings before using this identity to reuse a result. */
export function generationSettingsKey(settings: GeneratorSettings): string {
  return describeGeneration(settings).generationKey;
}

/** A preview depends only on its own canonical settings and the shared output bounds. */
function patternKeys(settings: GeneratorSettings) {
  const { pointCount, minimum, maximum, pattern1, pattern2 } = settings;
  const bounds = [pointCount, minimum, maximum];
  return { keyA: JSON.stringify([bounds, pattern1]), keyB: JSON.stringify([bounds, pattern2]) };
}

export function describeGeneration(input: GeneratorSettings) {
  const settings = canonicalGenerationSettings(input);
  Object.freeze(settings.pattern1);
  Object.freeze(settings.pattern2);
  Object.freeze(settings);
  return { settings, generationKey: JSON.stringify(settings), ...patternKeys(settings) };
}

export function generationIdentity(settings: GeneratorSettings) {
  const { settings: canonical, generationKey, keyA, keyB } = describeGeneration(settings);
  const output = canonical.mix ? 'mix' : canonical.activePattern === 0 ? 'a' : 'b';
  const mixerKey = canonical.mix ? JSON.stringify(mixerSettings(canonical)) : '';
  return { generationKey, keyA, keyB, output, mixerKey, delta: canonical.delta } as const;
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
    before.mixerKey !== after.mixerKey ||
    (after.output !== 'b' && pattern1Values) ||
    (after.output !== 'a' && pattern2Values);
  return {
    pattern1Values,
    pattern2Values,
    absoluteValues,
    values: absoluteValues || before.delta !== after.delta,
  };
}

type CachedGeneration = ReturnType<typeof generationIdentity> & {
  generation: GenerationResult;
  inputs?: MixerInputs;
};

/** One calculation is shared by the graph, preview, clipboard and download. */
export class EngineSession {
  private cached?: CachedGeneration;
  private readonly encoder = new TableEncoder();
  private lastPreview?: { key: string; text: string };

  private calculate(settings: GeneratorSettings): GenerationResult {
    // Validate before canonicalizing. An invalid cycle count can alias a valid one.
    validateSettings(settings);
    const identity = generationIdentity(settings);
    const previous = this.cached;
    const changes = previous && generationChanges(previous, identity);
    // At most one pair. Reuse only sources whose waveform and shared bounds still match.
    const inputs: MixerInputs | undefined =
      identity.output === 'mix'
        ? {
            pattern1: changes?.pattern1Values ? undefined : previous?.inputs?.pattern1,
            pattern2: changes?.pattern2Values ? undefined : previous?.inputs?.pattern2,
          }
        : undefined;
    let generation: GenerationResult;
    if (
      !previous ||
      !changes ||
      (changes.pattern1Values && changes.pattern2Values) ||
      (identity.output === 'mix' && changes.absoluteValues)
    ) {
      generation = generateTable(settings, true, inputs);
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
        ? identity.output === 'a'
          ? pattern1Values
          : pattern2Values
        : current.absoluteValues;
      const values = !changes.values
        ? current.values
        : identity.delta
          ? outputValues(absoluteValues, true)
          : absoluteValues;
      generation = { pattern1Values, pattern2Values, absoluteValues, startValue: absoluteValues[0]!, values };
    }
    if (previous?.generation.values !== generation.values) this.lastPreview = undefined;
    this.cached = { ...identity, generation, inputs };
    return generation;
  }

  run(settings: GeneratorSettings, exportSettings: ExportSettings, previewOnly = false): EngineSnapshot {
    const started = performance.now();
    const generation = this.calculate(settings);
    const { exported, min, max, deferred } = this.encoder.encode(
      generation.values,
      exportSettings,
      previewOnly ? TEXT_PREVIEW_LIMIT : undefined,
    );
    const count = generation.values.length;
    const limit = exported.isBinary
      ? Math.floor(BINARY_PREVIEW_BYTES / (exported.bytes.length / count))
      : TEXT_PREVIEW_LIMIT;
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
      this.lastPreview = { key, text: previewText };
    } else previewText = exported.text;
    return {
      generation,
      exported,
      deferred,
      fileBytes: exported.bytes.length,
      previewText,
      previewLimited,
      previewSampleCount,
      computeMs: performance.now() - started,
      min,
      max,
    };
  }
}
