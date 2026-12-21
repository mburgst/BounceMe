import type { PatternDefinition } from './types';
import { normalizePhase } from './phase';
import { sinHarmonic, cosHarmonic } from './harmonics';

/**
 * The 45 active patterns from BounceMe and STYLE SineToy.
 * Formula/name attribution: https://sinetoy.c64.style/.
 * Corrected using the JavaScript reference retained in the original BounceMe source.
 * Non-exact continuous extrema were refined at 90-digit precision, then rounded
 * outwards to 12 decimal places. They do not depend on the requested sample count.
 */
// Archived source: https://web.archive.org/web/20201112033150/https://sinetoy.c64.style/

type RawFunction = (phase: number) => number;

function definition(
  id: string,
  name: string,
  rawMinimum: number,
  rawMaximum: number,
  formula: string,
  rawFunction: RawFunction,
  invertedByDefault = false,
): PatternDefinition {
  if (!Number.isFinite(rawMinimum) || !Number.isFinite(rawMaximum) || rawMinimum >= rawMaximum) {
    throw new Error(`Pattern ${id} must have finite, strictly increasing bounds.`);
  }
  return Object.freeze({
    id,
    name,
    rawMinimum,
    rawMaximum,
    formula,
    invertedByDefault,
    evaluate(phase: number): number {
      if (!Number.isFinite(phase)) throw new RangeError('Phase must be a finite number.');
      return rawFunction(normalizePhase(phase));
    },
  });
}

function R(
  id: string,
  name: string,
  minimum: number,
  maximum: number,
  formula: string,
  radians: (radians: number, phase: number) => number,
  invertedByDefault = false,
): PatternDefinition {
  return definition(id, name, minimum, maximum, formula, x => radians((x * Math.PI) / 90, x), invertedByDefault);
}

function D(
  id: string,
  name: string,
  minimum: number,
  maximum: number,
  formula: string,
  degrees: RawFunction,
): PatternDefinition {
  return definition(id, name, minimum, maximum, formula, degrees);
}

function fullSine(phase: number): number {
  // The phase is already normalized. Exact quadrant values prevent sin(PI)'s
  // residual from moving an analytic zero crossing across a ties-to-even boundary.
  // Nearby phases still use Math.sin without any epsilon-based snapping.
  switch (phase) {
    case 0:
    case 90:
      return 0;
    case 45:
      return 1;
    case 135:
      return -1;
    default:
      return Math.sin((phase * Math.PI) / 90);
  }
}

// IDs retain the original catalog identifiers; display names use English.
export const patterns: readonly PatternDefinition[] = Object.freeze([
  R('SinusLo', 'Low sine', -1, 1, '1 - 2*sin(t/2)', (t, x) => 1 - 2 * sinHarmonic(x, 0.5, t / 2)),
  R('SinusHi', 'High sine', -1, 1, '-1 + 2*sin(t/2)', (t, x) => -1 + 2 * sinHarmonic(x, 0.5, t / 2)),
  D('SinusComplete', 'Full sine', -1, 1, 'sin(t)', fullSine),
  R(
    'RisingWaves',
    'Rising Waves',
    -1,
    1,
    'sin(t)*cos(2*t)',
    (t, x) => sinHarmonic(x, 1, t) * cosHarmonic(x, 2, 2 * t),
  ),
  R(
    'TwoUpTwoDown',
    'Two up, two down',
    -0.76980035892,
    0.76980035892,
    'cos(t)*sin(2*t)',
    (t, x) => cosHarmonic(x, 1, t) * sinHarmonic(x, 2, 2 * t),
  ),
  R(
    'BigAndLittleVolcano',
    'Big and little volcano',
    -0.928501997834,
    0.928501997834,
    'sin(4*t)*cos(t)',
    (t, x) => sinHarmonic(x, 4, 4 * t) * cosHarmonic(x, 1, t),
  ),
  R('Whatever', 'Whatever', -1, 1, 'cos(4*t)*sin(t)', (t, x) => cosHarmonic(x, 4, 4 * t) * sinHarmonic(x, 1, t)),
  R(
    'SunglassesOrBra',
    'Sunglasses (or bra?)',
    -1,
    1,
    'cos(8*t)*sin(t)',
    (t, x) => cosHarmonic(x, 8, 8 * t) * sinHarmonic(x, 1, t),
  ),
  R(
    'DenseFunction',
    'Dense function',
    -0.981083623573,
    0.981083623573,
    'sin(8*t)*cos(t)',
    (t, x) => sinHarmonic(x, 8, 8 * t) * cosHarmonic(x, 1, t),
  ),
  R(
    'AlcopocoCliffDiving',
    'Alcopoco cliff diving',
    -0.649519052839,
    0.649519052839,
    'sin(2*t)*cos(t)^2',
    (t, x) => sinHarmonic(x, 2, 2 * t) * cosHarmonic(x, 1, t) * cosHarmonic(x, 1, t),
  ),
  R(
    'MolarTooth',
    'Molar Tooth',
    -0.125,
    1,
    '-cos(2*t)*sin(t)^2',
    (t, x) => -cosHarmonic(x, 2, 2 * t) * sinHarmonic(x, 1, t) * sinHarmonic(x, 1, t),
  ),
  R(
    'Tonsils',
    'Tonsils?',
    -0.464250998917,
    0.464250998917,
    '-cos(2*t)*sin(2*t)*sin(t)',
    (t, x) => -cosHarmonic(x, 2, 2 * t) * sinHarmonic(x, 2, 2 * t) * sinHarmonic(x, 1, t),
  ),
  R(
    'BattlementsOnHigh',
    'Battlements on High',
    -0.735104501296,
    0.735104501296,
    'sin(4*t)*cos(2*t)*cos(t)',
    (t, x) => sinHarmonic(x, 4, 4 * t) * cosHarmonic(x, 2, 2 * t) * cosHarmonic(x, 1, t),
  ),
  R(
    'LowerFangs',
    'Lower Fangs',
    -1,
    0.552062746312,
    '-cos(4*t)*sin(t)^2',
    (t, x) => -cosHarmonic(x, 4, 4 * t) * sinHarmonic(x, 1, t) * sinHarmonic(x, 1, t),
  ),
  R(
    'BigNosedManLyingDown',
    'Big nosed man lying down',
    -0.869618994979,
    0.869618994979,
    'sin(4*t)*cos(t)^2',
    (t, x) => sinHarmonic(x, 4, 4 * t) * cosHarmonic(x, 1, t) * cosHarmonic(x, 1, t),
  ),
  R(
    'TwoUpTwoDownsTwin',
    "Two up, two down's twin",
    -0.743612802472,
    0.743612802472,
    'sin(2*t)^2*sin(t)',
    (t, x) => sinHarmonic(x, 2, 2 * t) * sinHarmonic(x, 2, 2 * t) * sinHarmonic(x, 1, t),
  ),
  R(
    'KrogerCostCutters',
    'Kroger costcutters',
    -0.687304693394,
    0.687304693394,
    'sin(4*t)*sin(2*t)*sin(t)',
    (t, x) => sinHarmonic(x, 4, 4 * t) * sinHarmonic(x, 2, 2 * t) * sinHarmonic(x, 1, t),
  ),
  R(
    'Splash',
    'Splash',
    -0.5,
    0.5,
    'cos(4*t)*cos(t)*sin(t)',
    (t, x) => cosHarmonic(x, 4, 4 * t) * cosHarmonic(x, 1, t) * sinHarmonic(x, 1, t),
  ),
  // SineToy's min=1/max=-1 encoded this inversion implicitly. Keep the
  // established orientation while making the actual bounds truthful.
  R(
    'IvoryTowerWithMoat',
    'Ivory tower with moat',
    -1,
    1,
    'cos(4*t)*cos(2*t)*sin(t)',
    (t, x) => cosHarmonic(x, 4, 4 * t) * cosHarmonic(x, 2, 2 * t) * sinHarmonic(x, 1, t),
    true,
  ),
  R(
    'Rollercoaster',
    'Rollercoaster',
    -1.760172593047,
    1.760172593047,
    'cos(t) + sin(2*t)',
    (t, x) => cosHarmonic(x, 1, t) + sinHarmonic(x, 2, 2 * t),
  ),
  R(
    'Depression',
    'Depression',
    -1.928208224152,
    1.928208224152,
    'cos(t) - sin(4*t)',
    (t, x) => cosHarmonic(x, 1, t) - sinHarmonic(x, 4, 4 * t),
  ),
  R(
    'MoreWaves',
    'More waves',
    -1.928208224152,
    1.928208224152,
    'sin(t) - sin(4*t)',
    (t, x) => sinHarmonic(x, 1, t) - sinHarmonic(x, 4, 4 * t),
  ),
  R(
    'WTrailingAway',
    'W trailing away...',
    -1.204098075715,
    1.648493511881,
    'sin(4*t)*sin(2*t) + cos(t)*sin(4*t)',
    (t, x) =>
      sinHarmonic(x, 4, 4 * t) * sinHarmonic(x, 2, 2 * t) + cosHarmonic(x, 1, t) * sinHarmonic(x, 4, 4 * t),
  ),
  R(
    'TheTwoTowers',
    'The two towers',
    -1.414213562374,
    1.414213562374,
    '-(cos(2*t) + sin(2*t)*sin(4*t))',
    (t, x) => -(cosHarmonic(x, 2, 2 * t) + sinHarmonic(x, 2, 2 * t) * sinHarmonic(x, 4, 4 * t)),
  ),
  R(
    'ConstructionWorkerLyingDown',
    'Construction worker lying down',
    -1.660225235665,
    1.660225235665,
    'sin(2*t) - sin(t)*sin(4*t)',
    (t, x) => sinHarmonic(x, 2, 2 * t) - sinHarmonic(x, 1, t) * sinHarmonic(x, 4, 4 * t),
  ),
  R(
    'TheEndOfFunctions',
    'THE END OF FUNCTIONS',
    -1.21761912781,
    1.21761912781,
    'cos(t)*sin(2*t) - sin(t)*sin(4*t)',
    (t, x) => cosHarmonic(x, 1, t) * sinHarmonic(x, 2, 2 * t) - sinHarmonic(x, 1, t) * sinHarmonic(x, 4, 4 * t),
  ),
  R(
    'WixBouncerANewBeginning',
    'Wix Bouncer... a new beginning',
    -1.739237989958,
    1.739237989958,
    'sin(4*t) + sin(2*t)*sin(4*t)',
    (t, x) => sinHarmonic(x, 4, 4 * t) + sinHarmonic(x, 2, 2 * t) * sinHarmonic(x, 4, 4 * t),
  ),
  R(
    'FallingWaves',
    'Falling waves',
    -1.679610612471,
    1.679610612471,
    'sin(4*t) + sin(2*t)*cos(t)',
    (t, x) => sinHarmonic(x, 4, 4 * t) + sinHarmonic(x, 2, 2 * t) * cosHarmonic(x, 1, t),
  ),
  R(
    'Oscilloscope',
    'Oscilloscope',
    -1.679610612471,
    1.679610612471,
    'sin(4*t) - sin(2*t)*cos(t)',
    (t, x) => sinHarmonic(x, 4, 4 * t) - sinHarmonic(x, 2, 2 * t) * cosHarmonic(x, 1, t),
  ),
  R(
    'WatchThat3rdStep',
    'Watch that 3rd step!',
    -2.232552543641,
    2.232552543641,
    'sin(4*t) - sin(2*t) + cos(t)',
    (t, x) => sinHarmonic(x, 4, 4 * t) - sinHarmonic(x, 2, 2 * t) + cosHarmonic(x, 1, t),
  ),
  R(
    'BigLips',
    'Big lips',
    -2.657879161102,
    2.657879161102,
    'sin(4*t) + sin(2*t) - cos(t)',
    (t, x) => sinHarmonic(x, 4, 4 * t) + sinHarmonic(x, 2, 2 * t) - cosHarmonic(x, 1, t),
  ),
  R(
    'MoreFallingWaves',
    'More falling waves',
    -2.232552543641,
    2.232552543641,
    'sin(4*t) + sin(2*t) + sin(t)',
    (t, x) => sinHarmonic(x, 4, 4 * t) + sinHarmonic(x, 2, 2 * t) + sinHarmonic(x, 1, t),
  ),
  R(
    'ArachnidPhobia',
    "Arachnid (phobia'd?)",
    -2,
    1.079289271056,
    '-(cos(4*t)*cos(t) + cos(2*t))',
    (t, x) => -(cosHarmonic(x, 4, 4 * t) * cosHarmonic(x, 1, t) + cosHarmonic(x, 2, 2 * t)),
  ),
  R(
    'OopsLookFamiliar',
    'Oops... look familiar?',
    -1.079289271056,
    2,
    'cos(4*t)*sin(t) - cos(2*t)',
    (t, x) => cosHarmonic(x, 4, 4 * t) * sinHarmonic(x, 1, t) - cosHarmonic(x, 2, 2 * t),
  ),
  R(
    'JustAnotherPatternInTheUtility',
    'Just another pattern in the utility',
    -1.660225235665,
    1.660225235665,
    'sin(4*t)*sin(t) - sin(2*t)',
    (t, x) => sinHarmonic(x, 4, 4 * t) * sinHarmonic(x, 1, t) - sinHarmonic(x, 2, 2 * t),
  ),
  R(
    'AnotherRollercoaster',
    'Another rollercoaster',
    -1.739237989958,
    1.739237989958,
    'sin(2*t)*sin(t) + sin(2*t)',
    (t, x) => sinHarmonic(x, 2, 2 * t) * sinHarmonic(x, 1, t) + sinHarmonic(x, 2, 2 * t),
  ),
  R(
    'OoohhhFascinating',
    'Ooohhh! Fascinating!',
    -0.74034268214,
    0.74034268214,
    'cos(2*t)*sin(t)/(sin(4*t) + 2)',
    (t, x) => (cosHarmonic(x, 2, 2 * t) * sinHarmonic(x, 1, t)) / (sinHarmonic(x, 4, 4 * t) + 2),
  ),
  R(
    'FascinatingSmoothedOut',
    'Fascinating smoothed out',
    -0.560946502718,
    0.560946502718,
    'cos(2*t)*sin(t)/(sin(2*t) + 2)',
    (t, x) => (cosHarmonic(x, 2, 2 * t) * sinHarmonic(x, 1, t)) / (sinHarmonic(x, 2, 2 * t) + 2),
  ),
  R(
    'SecondToLast',
    '2nd to last!',
    -1.055587401503,
    1.097874654103,
    '(sin(2*t) + cos(4*t))/(cos(2*t) + 2)',
    (t, x) => (sinHarmonic(x, 2, 2 * t) + cosHarmonic(x, 4, 4 * t)) / (cosHarmonic(x, 2, 2 * t) + 2),
  ),
  R(
    'TheEndOfFunctions2',
    'THE END OF FUNCTIONS II',
    -1.547003511915,
    1.204754354715,
    '(sin(t) - sin(4*t))/(sin(2*t) + 2)',
    (t, x) => (sinHarmonic(x, 1, t) - sinHarmonic(x, 4, 4 * t)) / (sinHarmonic(x, 2, 2 * t) + 2),
  ),
  R(
    'BonusFxElektrokardiogramm',
    'Bonus F(x): electrocardiogram',
    -1.426956584477,
    1.426956584477,
    '-sin(2*t)*cos(2*t) + cos(t)*sin(4*t)',
    (t, x) =>
      -sinHarmonic(x, 2, 2 * t) * cosHarmonic(x, 2, 2 * t) + cosHarmonic(x, 1, t) * sinHarmonic(x, 4, 4 * t),
  ),
  R(
    'BonusFxBluntedPeak',
    'Bonus F(x): Blunted peak',
    -1.370370370371,
    1,
    '-cos(2*t+3.8)*cos(t+1.9) + cos(t+1.9) + cos(2*t+3.8)',
    t => -Math.cos(2 * t + 3.8) * Math.cos(t + 1.9) + Math.cos(t + 1.9) + Math.cos(2 * t + 3.8),
  ),
  D('Square', 'Square', -1, 1, 'x < 90 ? 1 : -1', x => (x < 90 ? 1 : -1)),
  D('Triangle', 'Triangle', -1, 1, 'x<90 ? (x<45 ? x/45 : 2-x/45) : -(x<135 ? (x-90)/45 : 2-(x-90)/45)', x =>
    x < 90 ? (x < 45 ? x / 45 : 2 - x / 45) : -(x < 135 ? (x - 90) / 45 : 2 - (x - 90) / 45),
  ),
  D('Sawtooth', 'Sawtooth', -1, 1, 'x<90 ? (x<45 ? x/45 : x/45-2) : (x<135 ? (x-90)/45 : (x-90)/45-2)', x =>
    x < 90 ? (x < 45 ? x / 45 : x / 45 - 2) : x < 135 ? (x - 90) / 45 : (x - 90) / 45 - 2,
  ),
]);

const byId = new Map(patterns.map(pattern => [pattern.id, pattern] as const));

export function getPattern(id: string): PatternDefinition {
  if (typeof id !== 'string' || id.trim() === '') {
    throw new TypeError('Pattern ID is required.');
  }
  const pattern = byId.get(id);
  if (!pattern) throw new RangeError(`Unknown pattern '${id}'.`);
  return pattern;
}
