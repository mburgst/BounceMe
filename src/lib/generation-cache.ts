import type { GeneratorSettings, GenerationResult } from './core/types';
import { validateSettings } from './core/settings';
import {
  generationIdentity,
  generationChanges,
  type GenerationIdentity,
  type GenerationChanges,
} from './generation-identity';
import { generateTable, outputValues, channels } from './core/generator';
import type { MixerInputs } from './core/mixer-sources';

type CachedGeneration = {
  identity: GenerationIdentity;
  generation: GenerationResult;
  inputs?: MixerInputs;
};

/** Reuse a channel's preview and its unrounded source under one identity check.
 * The worker may keep a warm pair through a full-level crossfade stop. */
function reusableChannels(
  same: boolean,
  keepRaw: boolean,
  previous?: CachedGeneration,
  changes?: GenerationChanges,
) {
  const a = changes?.pattern1Values ? undefined : previous;
  const b = changes?.pattern2Values ? undefined : previous;
  const available = {
    pattern1Values: a?.generation.pattern1Values,
    pattern2Values: b?.generation.pattern2Values,
    same,
  };
  const inputs = keepRaw ? { same, pattern1: a?.inputs?.pattern1, pattern2: b?.inputs?.pattern2 } : undefined;
  return { available, inputs };
}

function refresh(
  settings: GeneratorSettings,
  identity: GenerationIdentity,
  previous?: CachedGeneration,
): CachedGeneration {
  const { plan, keyA, keyB } = identity;
  const changes = previous && generationChanges(previous.identity, identity);
  const keepRaw = settings.mix && plan.kind !== 'midpoint' && (plan.kind === 'mix' || !!previous?.inputs);
  const { available, inputs } = reusableChannels(keyA === keyB, keepRaw, previous, changes);
  const generation =
    previous && changes && !changes.absoluteValues
      ? reuseOutput(previous.generation, channels(settings, available), changes, identity.delta)
      : generateTable(settings, true, inputs, available, plan);
  return { identity, generation, inputs };
}

/** Delta-only edits and changes to inaudible channels need no new mix. */
function reuseOutput(
  previous: GenerationResult,
  pair: ReturnType<typeof channels>,
  changes: GenerationChanges,
  delta: boolean,
) {
  const { absoluteValues, startValue } = previous;
  const values = !changes.values ? previous.values : delta ? outputValues(absoluteValues, true) : absoluteValues;
  return { ...pair, absoluteValues, startValue, values };
}

/** Commit one complete, validated generation. Never mutate a published buffer. */
export class GenerationCache {
  private cached?: CachedGeneration;

  releaseMixer() {
    if (this.cached) this.cached.inputs = undefined;
  }

  calculate(settings: GeneratorSettings): GenerationResult {
    // Invalid controls can alias valid ones after normalization.
    validateSettings(settings);
    const identity = generationIdentity(settings);
    const previous = this.cached;
    if (previous?.identity.generationKey === identity.generationKey) {
      if (!settings.mix) this.releaseMixer();
      return previous.generation;
    }
    this.cached = refresh(settings, identity, previous);
    return this.cached.generation;
  }
}
