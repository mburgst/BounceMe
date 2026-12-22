import type { GeneratorSettings, GenerationResult } from './core/types';
import { validateSettings } from './core/settings';
import { generationIdentity, generationChanges } from './generation-identity';
import { generateTable, outputValues, samplePattern, type MixerInputs } from './core/generator';

type CachedGeneration = ReturnType<typeof generationIdentity> & {
  generation: GenerationResult;
  inputs?: MixerInputs;
};

/** Own a single validated generation and its optional raw mixer inputs. */
export class GenerationCache {
  private cached?: CachedGeneration;
  calculate(settings: GeneratorSettings): GenerationResult {
    // Validate before canonicalizing. An invalid cycle count can alias a valid one.
    validateSettings(settings);
    const identity = generationIdentity(settings);
    const previous = this.cached;
    if (previous?.generationKey === identity.generationKey) {
      if (!settings.mix) previous.inputs = undefined;
      return previous.generation;
    }
    const changes = previous && generationChanges(previous, identity);
    // At most one pair. Reuse only sources whose waveform and shared bounds still match.
    const inputs: MixerInputs | undefined =
      identity.output === 'mix' || (settings.mix && previous?.inputs)
        ? {
            same: identity.keyA === identity.keyB,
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
      generation = generateTable(settings, true, identity.output === 'mix' ? inputs : undefined, {
        pattern1Values: changes?.pattern1Values ? undefined : previous?.generation.pattern1Values,
        pattern2Values: changes?.pattern2Values ? undefined : previous?.generation.pattern2Values,
      });
    } else {
      const current = previous.generation;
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
    this.cached = { ...identity, generation, inputs };
    return generation;
  }
}
