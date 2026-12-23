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

/** Keep at most one matching pair, including while the active crossfader rests at a stop. */
function reuseInputs(
  identity: GenerationIdentity,
  changes: GenerationChanges | undefined,
  previous: MixerInputs | undefined,
  active: boolean,
): MixerInputs | undefined {
  if (identity.output !== 'mix' && (!active || !previous)) return;
  return {
    same: identity.keyA === identity.keyB,
    pattern1: changes?.pattern1Values ? undefined : previous?.pattern1,
    pattern2: changes?.pattern2Values ? undefined : previous?.pattern2,
  };
}

function refresh(
  settings: GeneratorSettings,
  identity: GenerationIdentity,
  inputs?: MixerInputs,
  previous?: GenerationResult,
  changes?: GenerationChanges,
): GenerationResult {
  const available = {
    pattern1Values: changes?.pattern1Values ? undefined : previous?.pattern1Values,
    pattern2Values: changes?.pattern2Values ? undefined : previous?.pattern2Values,
    same: identity.keyA === identity.keyB,
  };
  if (!changes || !previous || changes.absoluteValues) {
    return generateTable(settings, true, identity.output === 'mix' ? inputs : undefined, available, identity.plan);
  }
  // Delta-only edits and changes to inaudible channels need no new mix.
  const pair = channels(settings, available);
  const { absoluteValues, startValue } = previous;
  const values = changes.values
    ? identity.delta
      ? outputValues(absoluteValues, true)
      : absoluteValues
    : previous.values;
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
    const changes = previous && generationChanges(previous.identity, identity);
    const inputs = reuseInputs(identity, changes, previous?.inputs, settings.mix);
    const generation = refresh(settings, identity, inputs, previous?.generation, changes);
    this.cached = { identity, generation, inputs };
    return generation;
  }
}
