# BounceMe Web 2.0.8

A sine and pattern table generator built with **Svelte 5, TypeScript and Vite**. The application runs entirely in the browser. The deployed website consists of HTML, CSS, JavaScript and the original app icon.

All 45 patterns, the formulas corrected during the previous C# migration, fixed function bounds, mixing, delta output, reproducible noise and ten export formats have been carried over. The server only serves static files; it does not calculate or store tables.

## Release 2.0.8 highlights

- Correcting an invalid noise amount or seed with noise disabled keeps the controls visible while focus remains inside the group. Entering the first valid digit no longer removes the focused field before the rest of the value can be typed.
- Equivalent cycle counts reuse ready or in-flight calculations. For example, 1 and 257 cycles sample the same positions in a 256-value table. The original entered count remains visible, and invalid counts still block calculation and export.
- Large text exports encode bounded groups of formatted rows into one final byte buffer, avoiding an eager complete source string. The limited preview is formatted without allocating a discarded encoded preview buffer. Complete Copy and Download output is preserved.
- Numerical formulas and precision rules are unchanged. No dependencies were added.

See the [changelog](docs/CHANGELOG.md) for details and the [verification report](docs/VERIFICATION.md) for automated checks, compiler validation and browser checks with their scope.

## Use the ready-to-host website

Extract the complete contents of `BounceMe-Web-Static.zip` and upload them to any static web host. Keep `index.html` and the `assets` directory together. Relative asset paths allow deployment in a subdirectory such as `https://example.org/bounceme/` without rebuilding.

Open the website over HTTP(S). ES modules and the calculation worker require a web server; opening `index.html` directly through `file://` is not supported. Use HTTPS or `localhost` for browser clipboard access. Files are saved through the browser's standard download mechanism.

For a local test with Python installed:

```bash
python -m http.server 8080 --directory /path/to/extracted/website
```

Then open `http://localhost:8080/`. The web server does not need Node.js, .NET, PHP, a database or an API service.

## Development

Requires Node.js **22.12 or later**; Node.js 24 LTS is recommended. Tested package versions are pinned, and `package-lock.json` is part of the project.

```bash
npm ci
npm run dev
```

Open the local URL printed by Vite. The interface also supports narrow screens. Calculations and exports run in a Web Worker. Completed results are shown only when they match the current calculation or export settings.

The interface, validation messages, source comments, tests and documentation use English. Enter numbers with a decimal point and no thousands separators; decimal commas are rejected to avoid ambiguous input. Generated code uses the identifier `sineTable`, and download filenames are derived from the English pattern names.

## Verify and publish

```bash
npm run check
npm test
npm run build
node scripts/check-build.mjs
```

Or run all checks together:

```bash
npm run verify
```

The complete built website is written to `dist/`. Upload that directory's contents to your web host. The build tools are needed when changing the source, not when visiting the deployed website.

For optional C/C++ compiler and JavaScript execution checks:

```bash
node --import tsx verification/native-export-audit.mjs
```

This separate audit requires GCC-compatible C and C++ compilers. Set `BOUNCEME_CC` and `BOUNCEME_CXX` to override their executable paths. It does not install tools or run as part of `npm test`. See the verification report for the separately recorded Java compiler audit from 2.0.2.

## Calculation rules

- **Numeric input:** Whole-number fields check the decimal text before converting it to a JavaScript number, so `1.0000000000000001` is rejected there rather than silently becoming `1`. Equivalent whole values such as `256.0` and `2.56e2` remain valid. Fractional phase and percentage inputs remain supported. A nonzero input such as `1e-400` is rejected if it would underflow to zero.
- **Sample count:** 1 to 999999. Minimum and maximum each range from −999999 to 999999, with minimum ≤ maximum. Equal bounds, such as 0…0, are valid.
- **Cycles:** 0 to 999999. At 0, the phase stays constant; the amplitude envelope and noise may still vary. Valid counts with the same remainder modulo the sample count reuse the same calculation, while preserving the entered count. Changing the sample count is a numerical change and recalculates the table.
- **Phase:** The historical STYLE coordinate is preserved: 180 phase units represent one complete period (`2π`). The waveform is sampled at `i/N` without a duplicate endpoint. Near a branch or harmonic axis, exact verification combines the stored binary64 phase with the rational sample offset `180 × cycleNumerator / N`; normalization cannot silently move a sample across that axis.
- **Amplitude envelope:** The last sample reaches the end amplitude. For a single sample, the start amplitude applies. The raw function is scaled around its natural zero; for asymmetric patterns, 0% is not necessarily the midpoint of the target range.
- **Mixing:** Both raw datasets are mixed in equal proportions before rounding. With mixing disabled, the selected pattern tab supplies the output.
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

## Preview and export

The final plot, text preview, clipboard content and downloaded file all use the same calculated dataset. Plot reduction considers every value and preserves each pixel region's minimum and maximum. The text preview displays at most 8192 samples; the binary preview displays at most 256 bytes. **Copy and Download always include the complete output.**

Invalid or incomplete inputs and calculations in progress disable export. Changing the format, number base or element type does not change the generated samples.

Changes that keep noise disabled or keep its amount at exactly 0% reuse the complete current result. Toggling noise at 0% and changing an inactive seed send no new worker request and retain the waveform, export and clipboard feedback. Enabling or disabling nonzero noise recalculates. Raw input text, the amount and the seed are preserved; enabling nonzero noise uses those retained settings. Invalid inactive fields still block calculation and export until corrected. Correction controls remain visible until focus leaves the group, allowing multi-character values to be entered even after their first valid character clears the error. The same canonical generation identity also avoids retransferring unchanged arrays for direct engine callers.

Equivalent cycle counts also share that identity. It is based on the exact sampled residues, so envelopes, noise, mixing and delta output are preserved. The application retains ready output and an equivalent in-flight request instead of dispatching new work. The engine validates the original settings before looking up its cached generation; normalization cannot make an out-of-range count valid.

When only export settings change, a running calculation can complete during the existing 120 ms debounce and leave its numerical data cached for the latest request. If it is still unfinished at that deadline, it is cancelled. This adds no further delay or request queue. Numerical edits and invalid input cancel immediately, and obsolete results cannot replace the current export.

Graphs and export previews track their settings separately. A numerical change clears the previous waveform, statistics and pattern thumbnails while the replacement is calculated. An export-only change keeps the matching waveform but clears the old source text, element type, byte count and file extension until the new export is ready. If an export setting cannot represent the current values, the matching waveform can remain visible while export stays disabled.

Large text exports encode bounded groups of formatted rows into one exact-size final UTF-8 buffer. The worker does not eagerly join the complete source string when only bytes and a limited preview are needed, and preview formatting creates no discarded encoded preview buffer. Small exports keep their simple eager path. The direct export API retains immutable formatted rows until the first text read or assignment, so returned text stays independent of later sample or byte mutation.

Worker replies include the complete export bytes and the bounded text preview. For a long text export, the complete string is decoded from those UTF-8 bytes only when Copy or another caller accesses it. Small text exports and binary hex previews reuse their existing preview text. Downloads use the export bytes directly, and the public export API and file contents are unchanged.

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

## Source layout

| Path | Responsibility |
| --- | --- |
| `src/lib/core` | 45 formulas, bounds, parameter validation, generator and PRNG |
| `src/lib/export` | Target-language syntax, data types and binary output |
| `src/lib/engine*.ts` | Worker, result cache and bounded previews |
| `src/lib/browser-io.ts` | Browser downloads and clipboard access |
| `src/components` | Inputs, pattern editor and waveform plotting |
| `tests` | Calculation, reference, export, worker and input regression tests |
| `scripts/check-build.mjs` | Verification of the built static bundle |

The project contains no C#, Avalonia, Blazor or .NET WebAssembly runtime. Svelte produces the required JavaScript and CSS files during the build. There are no externally loaded fonts, CDN scripts, analytics scripts or server-side calculations.

## Provenance

The formulas and historical pattern names originate from **SineToy by STYLE**. The reference was the JavaScript catalog preserved in the original BounceMe source, already checked for the corrected C# version. The original capture of 7380 numerical values is retained unchanged. Of these, 7379 still match within the documented tolerance; one named correction changes Square at `−Number.MIN_VALUE` from historical `+1` to `−1`, preserving its position before the wrap. The test pins the capture's original provenance and that explicit exception. The complete archived SineToy website has not been restored.

Pattern IDs and historical reference labels retain the original catalog identifiers so that numerical reference data remains traceable. Display names use English.

- https://web.archive.org/web/20201112033150/https://sinetoy.c64.style/
- https://svelte.dev/docs/svelte/overview
- https://vite.dev/guide/build

Existing rights to the original project remain unchanged. See `THIRD_PARTY_NOTICES.md` for further details.
