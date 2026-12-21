import { mixerSettings, type MixerSettings } from './mixer';

/** Settings for one periodic waveform. Percentages are in [0, 100]. */
export interface PatternSettings {
  patternId: string;
  /** Zero holds the phase position; the envelope and noise still advance. */
  phases: number;
  phaseShift: number;
  startPercent: number;
  endPercent: number;
  invert: boolean;
  randomize: boolean;
  randomPercent: number;
  /** A signed 32-bit integer, including zero and negative seeds. */
  seed: number;
}

/** Both patterns share the output length and absolute output range. */
export interface GeneratorSettings extends Partial<MixerSettings> {
  pointCount: number;
  minimum: number;
  maximum: number;
  pattern1: PatternSettings;
  pattern2: PatternSettings;
  mix: boolean;
  /** Zero selects pattern1; one selects pattern2 when mix is false. */
  activePattern: number;
  delta: boolean;
}

/** One completed calculation, shared by all previews and exports. */
export interface GenerationResult {
  values: Int32Array;
  absoluteValues: Int32Array;
  pattern1Values: Int32Array;
  pattern2Values: Int32Array;
  /** The absolute first sample; also values[0] in delta mode. */
  startValue: number;
}

export interface PatternDefinition {
  readonly id: string;
  readonly name: string;
  readonly rawMinimum: number;
  readonly rawMaximum: number;
  /** For trigonometric formulas t = x * PI / 90, with x in [0, 180). */
  readonly formula: string;
  /** Preserves Ivory Tower's historical orientation without reversed bounds. */
  readonly invertedByDefault: boolean;
  /** Evaluates the raw function after wrapping a finite phase into [0, 180). */
  evaluate(phase: number): number;
}

/** Returns independent, mutable settings objects on every call. */
export function defaultSettings(): GeneratorSettings {
  const pattern = (patternId: string): PatternSettings => ({
    patternId,
    phases: 1,
    phaseShift: 0,
    startPercent: 100,
    endPercent: 100,
    invert: false,
    randomize: false,
    randomPercent: 0,
    seed: 1,
  });
  return {
    pointCount: 256,
    minimum: 0,
    maximum: 255,
    pattern1: pattern('SinusLo'),
    pattern2: pattern('SinusHi'),
    mix: false,
    ...mixerSettings(),
    activePattern: 0,
    delta: false,
  };
}
