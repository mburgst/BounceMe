import type { GeneratorSettings, GenerationResult } from './core/types';
import { validateSettings } from './core/settings';
import {
  generationIdentity,
  generationChanges,
  type GenerationIdentity,
  type GenerationChanges,
} from './generation-identity';
import { generateTable, outputValues } from './core/generator';
import { samplePattern } from './core/pattern-sampler';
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
  const a = changes?.pattern1Values ? undefined : previous?.pattern1Values;
  const b = changes?.pattern2Values ? undefined : previous?.pattern2Values;
  const same = identity.keyA === identity.keyB;
  if (!changes || !previous || (changes.absoluteValues && (identity.output === 'mix' || (!a && !b)))) {
    return generateTable(settings, true, identity.output === 'mix' ? inputs : undefined, {
      pattern1Values: a,
      pattern2Values: b,
      same,
    });
  }
  // Delta-only edits and changes to inaudible channels need no new mix.
  const pattern1Values = a ?? (same ? b : undefined) ?? samplePattern(settings.pattern1, settings);
  const pattern2Values = same ? pattern1Values : (b ?? samplePattern(settings.pattern2, settings));
  const absoluteValues = changes.absoluteValues
    ? identity.output === 'a'
      ? pattern1Values
      : pattern2Values
    : previous.absoluteValues;
  const values = changes.values
    ? identity.delta
      ? outputValues(absoluteValues, true)
      : absoluteValues
    : previous.values;
  return { pattern1Values, pattern2Values, absoluteValues, startValue: absoluteValues[0]!, values };
}

/** Commit one complete, validated generation. Never mutate a published buffer. */
export class GenerationCache {
  private cached?: CachedGeneration;
  calculate(settings: GeneratorSettings): GenerationResult {
    // Invalid controls can alias valid ones after normalization.
    validateSettings(settings);
    const identity = generationIdentity(settings);
    const previous = this.cached;
    if (previous?.identity.generationKey === identity.generationKey) {
      if (!settings.mix) previous.inputs = undefined;
      return previous.generation;
    }
    const changes = previous && generationChanges(previous.identity, identity);
    const inputs = reuseInputs(identity, changes, previous?.inputs, settings.mix);
    const generation = refresh(settings, identity, inputs, previous?.generation, changes);
    this.cached = { identity, generation, inputs };
    return generation;
  }
}
