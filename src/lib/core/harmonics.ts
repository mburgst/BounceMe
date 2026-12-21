type Harmonic = 0.5 | 1 | 2 | 4 | 8;

/**
 * Preserve exact harmonic axes for a normalized phase in [0, 180) without
 * snapping its neighbors. Periods are exact binary fractions, so a remainder
 * matches an axis only at that phase.
 * The caller supplies the original radian expression for every other input.
 */
export function sinHarmonic(phase: number, harmonic: Harmonic, radians: number): number {
  const period = 180 / harmonic;
  const position = phase % period;
  if (position === 0 || position === period / 2) return 0;
  if (position === period / 4) return 1;
  if (position === (3 * period) / 4) return -1;
  return Math.sin(radians);
}

export function cosHarmonic(phase: number, harmonic: Harmonic, radians: number): number {
  const period = 180 / harmonic;
  const position = phase % period;
  if (position === 0) return 1;
  if (position === period / 2) return -1;
  if (position === period / 4 || position === (3 * period) / 4) return 0;
  return Math.cos(radians);
}
