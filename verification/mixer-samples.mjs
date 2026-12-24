// The absolute range is -92..111. Keep the two previews and the absolute table
// as signed bytes. Derive deltas and Int32 exports without calling the generator.
export function checkSamples(rows, scenario, input, generation, bytes) {
  function mismatch(field, index, expected, actual) {
    const pair = `${input.pattern1.patternId} / ${input.pattern2.patternId}`;
    throw new Error(
      `Mixer reference v2.0.83, case ${scenario + 1}, ${pair}, ${input.mixMode}, ` +
        `${field}[${index}] expected ${expected}, got ${actual}\nSettings ${JSON.stringify(input)}`,
    );
  }
  const n = input.pointCount;
  const start = scenario * 3 * n;
  const absolute = start + 2 * n;
  const file = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length !== n * 4) mismatch('export length', 0, n * 4, bytes.length);
  for (const key of ['pattern1Values', 'pattern2Values', 'absoluteValues', 'values']) {
    if (generation[key].length !== n) mismatch(key + ' length', 0, n, generation[key].length);
  }
  if (generation.startValue !== rows[absolute]) mismatch('anchor', 0, rows[absolute], generation.startValue);
  for (let i = 0; i < n; i++) {
    const a = rows[start + i];
    const b = rows[start + n + i];
    const value = rows[absolute + i];
    const output = input.delta && i ? value - rows[absolute + i - 1] : value;
    if (generation.pattern1Values[i] !== a) mismatch('pattern1Values', i, a, generation.pattern1Values[i]);
    if (generation.pattern2Values[i] !== b) mismatch('pattern2Values', i, b, generation.pattern2Values[i]);
    if (generation.absoluteValues[i] !== value) mismatch('absoluteValues', i, value, generation.absoluteValues[i]);
    if (generation.values[i] !== output) mismatch('values', i, output, generation.values[i]);
    const exported = file.getInt32(i * 4, true);
    if (exported !== output) mismatch('exported Int32', i, output, exported);
  }
}
