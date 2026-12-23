# BounceMe generator reference

## Calculation rules

- **Numeric input:** Whole-number fields check the decimal text before converting it to a JavaScript number, so `1.0000000000000001` is rejected there rather than silently becoming `1`. Equivalent whole values such as `256.0` and `2.56e2` remain valid. Fractional phase and percentage inputs remain supported. A nonzero input such as `1e-400` is rejected if it would underflow to zero.
- **Sample count:** 1 to 999999. Minimum and maximum each range from −999999 to 999999, with minimum ≤ maximum. Equal bounds, such as 0…0, are valid.
- **Cycles:** 0 to 999999. At 0, the phase stays constant; the amplitude envelope and noise may still vary. Valid counts with the same remainder modulo the sample count reuse the same calculation, while preserving the entered count. Changing the sample count is a numerical change and recalculates the table.
- **Phase:** The historical STYLE coordinate is preserved: 180 phase units represent one complete period (`2π`). The waveform is sampled at `i/N` without a duplicate endpoint. Near a branch or harmonic axis, exact verification combines the stored binary64 phase with the rational sample offset `180 × cycleNumerator / N`; normalization cannot silently move a sample across that axis.
- **Amplitude envelope:** The last sample reaches the end amplitude. For a single sample, the start amplitude applies. The raw function is scaled around its natural zero; for asymmetric patterns, 0% is not necessarily the midpoint of the target range.
- **Mixing** uses the [selected mode and levels](#mixer) before final rounding. With mixing disabled, the selected pattern tab supplies the output.
- **Rounding:** Values are rounded once, at the end, to the nearest integer, with exact halfway values rounded to the nearest even integer, matching C# `MidpointRounding.ToEven`. JavaScript's `Math.round` is not used for this step.
- **Harmonic axes:** Zero-offset sine and cosine harmonics use their analytic values at exact quadrant axes. Other phases retain the original trigonometric evaluation; no rounding epsilon is applied to neighboring inputs.
- **Exact amplitude scaling:** With noise disabled or its amount set to zero, Square is eligible at every phase; Low sine and High sine at normalized phases 0 and 90; Full sine, Rising Waves, Whatever, Sunglasses, Ivory tower, Triangle and Sawtooth at exactly 0, 45, 90 and 135. These cases have analytically exact raw values of −1, 0 or 1 and unit bounds. When a result can be close to a rounding boundary, exact fractions determine its rounded value. Mixing uses this correction only when both samples qualify. The zero-amplitude rule below adds another exact case; remaining samples retain the floating-point calculation.
- **Zero amplitude:** A sample with provably zero amplitude and symmetric raw bounds contributes the exact, unrounded output midpoint, including when noise is enabled. Eligibility follows the actual zero endpoint settings, not an interpolated value that happened to round or underflow to zero. Fully muted patterns calculate their constant mapping once; a single sample only uses the start amplitude. Asymmetric patterns retain their natural-zero offset, which can still depend on the noise-expanded bounds.
- **Delta:** The first value remains absolute; subsequent values are signed differences from the preceding sample. A cumulative sum reconstructs the absolute samples. No additional jump from the last sample to the first is included.
- **Noise:** Identical settings and the same signed 32-bit seed produce identical values. Zero and negative seeds are valid. The algorithm uses explicit 32-bit arithmetic with `Math.imul`.
- **Bounds:** Stable function bounds are not renormalized for each sampled table. Only very small floating-point deviations are corrected; actual range violations are reported.

Percentages use the canonical decimal representation of the parsed numeric settings. Thus `0.3` is treated as three tenths for eligible exact scaling, and distinct neighboring representable numbers remain distinct. This does not recover decimal digits already lost when input text was converted to a JavaScript number: `0.29999999999999999` and `0.3` parse to the same numeric setting. The correction does not introduce arbitrary-precision transcendental functions or a global rounding tolerance.

Phase precision uses a different, explicit contract: the parsed binary64 Number is the phase setting, rather than a reconstructed decimal fraction. For example, the stored value of `−0.1` is slightly below exact `−1/10`. With 1800 samples and one cycle, adding the exact sample offset `180/1800` at index 1 therefore stays just before zero; Square returns the low value there. Decimal cleanup in the phase slider is confined to editing and does not change typed values before interaction. General waveform evaluation and final off-axis scaling still use floating-point arithmetic; preserving a phase's side does not make every real-valued expression exact.

High frequencies combined with few samples can produce constant tables through aliasing. This is a sampling property, not an overflow error. Differences between trigonometric runtime implementations can cause C# and JavaScript to round differently extremely close to a rounding boundary; the mathematical reference checks therefore use an explicitly documented floating-point tolerance.

## Mixer

Enable the Mixer under the Pattern A and Pattern B tabs, or check **Mix A + B** in Table. Both switches share one setting. Each input keeps its own cycles, phase, amplitude envelope, inversion and noise. The input previews remain independent of the mixer. Switching tabs while mixing only changes which input you edit.

For a range from `low` to `high`, the center is `c = (low + high) / 2` and the radius is `r = (high - low) / 2`. Let `x` and `y` be the unrounded scaled inputs. The signed amplitudes are `a = (x - c) × Level A / 100` and `b = (y - c) × Level B / 100`. Both levels start at 100%. A level of zero brings the input to the center of the selected output range. The controls support increments of 0.1 percentage points.

| Mode | Output before rounding |
| --- | --- |
| Average | `c + (a + b) / 2` |
| Crossfade | `c + (1 − t) × a + t × b`, where `t` is B's share from 0 to 1 |
| Add | `c + a + b` clipped to the selected range |
| Subtract | `c + a − b` clipped to the selected range |
| Multiply | `c + a × b / r`, equivalent to multiplying normalized signed amplitudes |
| Minimum | `c + min(a, b)` |
| Maximum | `c + max(a, b)` |

Equal bounds give a constant result in every mode. Average and 50% Crossfade use the same operations at every gain. Full-level crossfade endpoints reproduce the selected input exactly. Near a rounding boundary, all seven modes check the decimal levels and balance as fractions when the contributing samples qualify for exact scaling. For example, opposite square waves in the range −100 to 100 at levels of 2.2% and 5.2% average to ±1.5, which rounds to ±2.

Minimum and Maximum scale each input by its own level and round the adjusted values independently. Rounding to the nearest even integer is monotone, so selecting the smaller or larger rounded value preserves the rounded extremum. This keeps the exact rounding of an eligible input independent of the other waveform. General waveform arithmetic still uses binary64. Delta conversion follows the final rounding step. The small output chart and main chart both show the exported values.

At 100% on both levels, Minimum and Maximum use the two rounded previews directly. A change to a fractional level uses the original unrounded inputs for scaling.

For a flat amplitude envelope without active noise, the sampled phase repeats every `pointCount / gcd(pointCount, phases)` values. The generator samples that period using the original table length and copies it into the rest of the preview. A fixed phase needs only one sample under those conditions. A fully muted envelope also maps to a single value even with noise enabled. Delta conversion always follows assembly of the complete absolute signal.

The mixer combines one full joint period using the least common multiple of both sample periods. Scaling uses the original table length and the unrounded channel samples. A changing envelope or effective noise requires the full pass. Previews and the absolute result are expanded before any delta conversion.

The worker caches unrounded samples and packed exact signs for each channel's own period. For example, a period of three values needs three Float64 samples even alongside a full-length noise sequence. The two preview arrays retain their complete lengths. A cached exact sign is read from the repeated position while the envelope calculation uses the original table index.

**Reset levels** restores 100% on both inputs and an even crossfade while retaining the chosen mode. **Reset** restores all application defaults, including mixing off and Average as the initial mode.

## Preview and export

The final plot, text preview, clipboard content and downloaded file all use the same calculated dataset. Plot reduction considers every value and preserves each pixel region's minimum and maximum. The text preview displays at most 8192 samples; the binary preview displays at most 256 bytes. **Copy and Download always include the complete output.**

Slider edits schedule the next preview immediately through 8,192 values. They wait 24 ms through 65,536 values, 64 ms through 262,144 values and 120 ms for larger tables. This lets successive edits share a calculation. Numeric typing keeps the 120 ms delay. While recalculating a waveform, the chart shows the previous drawing dimmed and hides its statistics. Invalid input clears the drawing.

Invalid or incomplete inputs and calculations in progress disable export. Changing the format, number base or element type does not change the generated samples.

Changes that keep noise disabled or keep its amount at exactly 0% reuse the complete current result. Toggling noise at 0% and changing an inactive seed send no new worker request and retain the waveform, export and clipboard feedback. Enabling or disabling nonzero noise recalculates. Raw input text, the amount and the seed are preserved; enabling nonzero noise uses those retained settings. Invalid inactive fields still block calculation and export until corrected. Correction controls remain visible until focus leaves the group, allowing multi-character values to be entered even after their first valid character clears the error. The same canonical generation identity also avoids retransferring unchanged arrays for direct engine callers.

Equivalent cycle counts also share that identity. It is based on the exact sampled residues, so envelopes, noise, mixing and delta output are preserved. The application retains ready output and an equivalent in-flight request instead of dispatching new work. The engine validates the original settings before looking up its cached generation; normalization cannot make an out-of-range count valid.

When only export settings change, a running calculation can complete during the existing 120 ms debounce and leave its numerical data cached for the latest request. If it is still unfinished at that deadline, it is cancelled. This adds no further delay or request queue. During a slider drag the worker finishes a running preview and keeps its input cache. Only the latest eligible slider request can wait for that worker. Typed numerical edits and invalid input still cancel immediately. Obsolete results cannot replace the current export.

Graphs and export previews track their settings separately. A numerical change clears the previous waveform and statistics while the replacement is calculated. Unchanged pattern thumbnails stay visible. An export-only change keeps the matching waveform but clears the old source text, element type, byte count and file extension until the new export is ready. If the selected type or format cannot represent the current table, the application shows the matching waveform and statistics in either edit order. Copy and Download remain disabled until a compatible export is selected.

For large decimal CSV and Kick Assembler lists the worker writes the digits directly into an exact-size byte buffer. For the other text exports it formats one row at a time and writes groups of at most 65,536 characters into a growing UTF-8 buffer. It releases each group after encoding, trims the buffer to the exact file length and reuses the most recent matching preview. Small exports keep their eager path. The standalone `exportData` API retains immutable formatted rows until the first text read or assignment, so returned text stays independent of later sample or byte mutation.

Worker replies for long text previews initially contain only the bounded preview. Copy and Download request the complete bytes on demand. For large tables, Copy supplies the UTF-8 bytes directly to a clipboard item. Browsers that require `writeText` receive decoded source. Small text exports and binary hex previews reuse their existing preview text. Downloads use the export bytes directly.

The browser checks the full source against the calculated values. It checks its 5 ms time budget between groups of source rows and between blocks of 16,384 samples during range, channel, delta and binary checks. When the budget expires, the browser can process edits and cancel obsolete work. For a deferred binary export, it reconstructs the first 256 bytes from the waveform to verify the displayed bytes, offsets and size. Once the full file arrives it checks every byte.

The browser keeps up to two complete exports for the current output within a combined 4 MiB history budget for bytes and preview text. Larger files stay available only while they are the active export. A muted channel edit can refresh its preview and retain the current file if the output settings, file settings and immutable output array still match. The history stores no old waveforms or decoded full source. Changes to the effective mix or delta mode invalidate those files. Number base matters only for source files.

If the calculation worker cannot start or stops unexpectedly, use **Retry calculation** to attempt the current settings again. Reset retries with the defaults, even when those defaults were already selected. Ordinary input and export-type errors are resolved by correcting the relevant settings; any matching waveform already shown stays available after an export-type error.

| Format | Output |
| --- | --- |
| Kick Assembler list | `.var sineTable = List()` and `.eval sineTable.add(...)` |
| CSV | A comma-separated list of values |
| Turbo Assembler | `.byte`, limited to 8-bit elements |
| ACME | `!byte`, `!word`, `!32` |
| DASM | `dc.b`, `dc.w`, `dc.l` |
| TASM / MASM | `db`, `dw`, `dd`; format-appropriate hexadecimal literals |
| C / C++ | A `static const` array with a `<stdint.h>` element type |
| Java | An `int[]` literal for up to 4096 values; allocation and a chunked initializer for larger tables |
| JavaScript | `const sineTable = [...]` |
| Binary data | Actual binary data in little-endian byte order |

Element types: Automatic, UInt8, Int8, UInt16, Int16 or Int32. Automatic considers the entire table. An explicit type rejects values it cannot represent instead of truncating them. Lists and language arrays preserve the mathematical sign. Assembler storage directives and binary data use the corresponding two's complement representation after validation.

The Java snippet can be used inside a method or inside a class as an instance field followed by its initializer block. Keep both parts of a large export together. Large tables store integer text in chunks of at most 512 values and parse those chunks once when the initializer runs, using the selected decimal or hexadecimal base. This supports the application's maximum 999999 values without generating one enormous literal-array initializer. The tradeoff is a one-time parsing step during initialization; smaller arrays keep their direct literals.

Text files use UTF-8 without a BOM and LF line endings. Binary output is downloaded as a file and cannot be copied to the clipboard as text.
