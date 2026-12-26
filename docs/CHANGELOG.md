# Changelog

## 2.0.127 — December 26, 2026

- Stop publication before uploading the ZIP if the tagged changelog entry is missing, empty or duplicated. Local previews and the final release check use the same rules.
- Check the release scripts and browser verification tools with TypeScript on every verification run. The browser probes now describe the worker measurements and clipboard events they collect.
- Prevent a worker reply from combining a full waveform with an incremental update. Keep runtime checks for malformed messages.
- Warn when uncompressed JavaScript reaches 140 KiB and enforce a 144 KiB ceiling. Keep the 320 KiB site limit and the original limits for archived releases.

## 2.0.126 — December 26, 2026

- Speed up large Int16 hexadecimal downloads in WebKit. Write four uppercase digits at once and check them against a separate table built from the ASCII alphabet.
- Check repeated 8-bit and 16-bit samples against the complete, verified separator and literal in the same row. Choose the comparison once per run, including short Java entries and longer signed literals. Keep the direct Int32 CSV check and the checkpoints every 1,024 samples.
- Accept a single browser task when validation finishes within the 5 ms budget. The Chromium timing test pairs the duration with the actual task count for each round.
- Test every signed and unsigned 16-bit value in all eight hexadecimal formats. Reject changed values, damaged punctuation and truncated views, including at the end of a repeated run.
- Compare complete downloads, computation and validation against the published 2.0.125 ZIP in WebKit, Chromium and Firefox.

## 2.0.125 — December 26, 2026

- Speed up validation during large Int16 decimal downloads in Firefox. When adjacent samples match, compare the complete separator and literal against an independently verified entry in the same row.
- Use the same decimal validation loop for CSV and source files in all browsers. Keep the 1,024-sample checkpoints and reject truncated files, changed punctuation and incorrect digits.
- Test repeated values across changes of sign, row headers and validation blocks. Check every byte position in short files and views with a nonzero offset.
- Compare complete downloads, computation and validation with the published 2.0.124 ZIP in Firefox, Chromium and WebKit.

## 2.0.124 — December 26, 2026

- Speed up large Int16 decimal exports in WebKit. All browsers now use the same packed digit tables as Chromium and Firefox, without checking the user agent.
- Allocate the 768 KiB tables once per worker on the first large 16-bit decimal export. Previews and hexadecimal exports do not need them.
- Convert 32-bit decimal memory directives directly to unsigned values when switching from 16-bit tables. Signed source literals retain their signs.
- Check every signed and unsigned 16-bit value in all eight text formats and verify repeated switches between 8-, 16- and 32-bit exports in one encoder.
- Compare complete downloads, computation and validation against the published 2.0.123 ZIP in Chromium, Firefox and WebKit.

## 2.0.123 — December 26, 2026

- Speed up complete Int16 decimal downloads in Chromium and Firefox. A table built on the first large 16-bit decimal export stores the signed and unsigned literals. WebKit keeps the general writer. The independent receiver still verifies every byte.
- Use the same row layout for decimal CSV and source files. Keep the output buffer exact, including the first short CSV values and the last partial row.
- Test repeated and alternating Int16 samples across all eight decimal formats, every possible replacement byte in representative literals, truncated files and views with a nonzero offset.
- Compare complete downloads, computation and validation with the published 2.0.122 ZIP in Chromium, Firefox and WebKit.

## 2.0.122 — December 25, 2026

- Speed up large Int16 and Int32 decimal downloads. The writer emits up to four digits per step and looks up the length of every 16-bit magnitude. The UInt8 writer and the independent byte validator are unchanged.
- Compare all 65,536 signed and unsigned 16-bit patterns with the reference formatter. Cover three-digit CSV prefixes, zero-padded groups and 32-bit extremes.
- Compare all three browser engines with the published 2.0.121 ZIP. Keep checking the original file sizes and SHA-256 digests from 2.0.113.

## 2.0.121 — December 25, 2026

- Speed up large decimal downloads of unsigned bytes and 8-bit memory directives. A 1 KiB table supplies the digits and length of each byte in one lookup. Wider integers keep their existing writer.
- Reuse complete, identical rows of byte values within the same download. A change to any sample ends the run. The independent validator still checks the entire file.
- Check short CSV prefixes, interior zeroes, signed extremes and all signed and unsigned byte values against the independent text formatter.
- Report decimal timings separately for UInt8, Int16 and Int32 in all three browser engines. Compare with the published 2.0.120 ZIP while retaining the original output sizes and SHA-256 digests from 2.0.113.

## 2.0.120 — December 25, 2026

- A large table can be downloaded as soon as the complete file is ready, even while the clipboard is awaiting permission. Download uses the prepared bytes without requesting another export.
- Keep Copy disabled until the write settles. A late approval, denial or cancelled preparation cannot replace newer feedback or start an obsolete text write.
- Exercise both clipboard paths with a simulated permission prompt in Chromium, Firefox and WebKit on the build and on the extracted release ZIP.

## 2.0.119 — December 25, 2026

- Check equivalent waveforms, muted mixes and full-level minimum and maximum against the received channels before displaying or exporting a result. Keep checks interruptible even for 999,999 values.
- Validate hexadecimal downloads two digits at a time and track row starts without a division per value. Preserve all export formats and reject invalid characters in either half of a digit pair.
- Check every browser case against a fixed list of case identifiers, byte counts and SHA-256 digests. Reject missing or substituted cases, invalid timings, incorrect medians and out-of-order rounds.
- Keep the individual timing samples and report isolated and repeated long tasks separately for each browser. Use the same pinned performance archive for local and automated browser comparisons.

## 2.0.118 — December 25, 2026

- Write decimal pairs backwards into the exact-size output buffer to avoid a second digit count. Store hexadecimal pairs in display order at any byte alignment and track row boundaries without per-value division.
- Profile the worker with all 50 signed export fixtures and save the CPU sample breakdown and per-file timings in the quality artifact. Renew the preview before each timed download.

## 2.0.117 — December 25, 2026

- Benchmark 22 signed downloads around Java and preview limits and at 32,768 and 65,536 values in Chromium, Firefox and WebKit.
- Compare three alternating rounds against the verified v2.0.113 package. Report preview and download work separately, verify request counts and require exact output across versions and browsers.
- Update Vite, the Svelte Vite plugin, Svelte diagnostics, TypeScript mapping and Knip to compatible releases.

## 2.0.116 — December 25, 2026

- Reuse the validated text preview on the following download when the generation, format, number base, resolved type and complete preview text match.
- Keep the full byte scan, including row delimiters and the final newline. Store only a bounded string and key, and commit reuse only after successful validation.

## 2.0.115 — December 25, 2026

- Use integer nanoseconds for export timing comparisons and group totals. Exact 5% and 8 ms increases now count consistently.
- Round display values only after evaluating the median and paired rounds.

## 2.0.114 — December 25, 2026

- Reject zero, negative, fractional, non-finite and unsafe preview limits instead of returning inconsistent counts or a full file.
- Keep valid custom text limits, full exports and the 256-byte binary preview unchanged.

## 2.0.113 — December 25, 2026

- Require matching SHA-256 digests across Chromium, Firefox and WebKit for all 51 exports and seven mixer outputs before deployment or a new release build.
- Remove a nested call per hexadecimal source literal while keeping the dedicated CSV path and shared digit writer.
- Compare performance with the verified v2.0.108 ZIP. Publish the shared digests and timings in the BounceMe-Consistency artifact and the timing comparison in the GitHub Actions summary.

## 2.0.112 — December 24, 2026

- Use dedicated decimal and hexadecimal CSV loops for large downloads. Write one comma per value and replace the final comma with a newline.
- Verify CSV bytes directly across validation blocks without processing source-code headers or row breaks. Preserve signs, hexadecimal prefixes and padding.

## 2.0.111 — December 24, 2026

- Validate decimal values directly against the expected magnitude without counting digits first. Locate the next row once per block and check separators in place.
- Keep validation interruptible every 1,024 values. Reject altered signs, numeric prefixes, leading zeroes, overflow and damaged row boundaries.

## 2.0.110 — December 24, 2026

- Alternate the order of the previous and current build in paired export benchmarks for all three browsers and the Chromium quality run.
- Record the actual order for each table width and keep downloads sequential in isolated browser contexts.

## 2.0.109 — December 24, 2026

- Detect repeated slowdowns across decimal and hexadecimal exports, including small changes spread across many formats.
- Report affected files and paired rounds in GitHub Actions while keeping individual warnings and existing release checks.

## 2.0.108 — December 24, 2026

- Consolidate decimal and hexadecimal layout and validation code. Both formats now share bounded checks for separators, row boundaries, closing syntax and the final newline.
- Compare exports, interactions and all seven mixer modes with the verified v2.0.103 site in Chromium, Firefox and WebKit. Each engine produces a downloadable performance report in GitHub Actions.

## 2.0.107 — December 24, 2026

- The browser verifies large hexadecimal files directly from the downloaded bytes. An independent decoder checks the values without regenerating the file or allocating a 32 KiB comparison buffer.
- Keep validation interruptible and reject altered digits, lowercase letters, suffixes and row delimiters.

## 2.0.106 — December 24, 2026

- Large hexadecimal exports now write precomputed numeric byte pairs directly into the download buffer. Prefix and separator bytes are prepared once per format.
- Keep uppercase digits, signed literals and assembler padding byte-for-byte compatible.

## 2.0.105 — December 24, 2026

- Record all three export timing rounds and flag repeated slowdowns in the GitHub Actions summary. Existing correctness and performance checks remain mandatory.
- Include historical medians for matching files from up to three successful main builds in the quality artifact.

## 2.0.104 — December 24, 2026

- Reusing a TableEncoder after changing the input array now rechecks the full range. Automatic binary exports choose the correct width and explicit types reject out-of-range values.
- Keep range reuse inside the worker session for unchanged, engine-owned tables.

## 2.0.103 — December 24, 2026

- Large decimal C, Java and JavaScript downloads now write directly into one exact-size UTF-8 buffer. The worker no longer needs temporary row strings or growing buffers for these files.
- Write decimal digits in pairs and reuse separator bytes across all nine text formats.
- Check decimal files in bounded steps, preserving the C INT32_MIN macro, Java chunk boundaries and signed JavaScript values.

## 2.0.102 — December 24, 2026

- Decimal Turbo Assembler, ACME, DASM and MASM downloads now write directly into the final byte buffer. Signed inputs retain their 8-bit, 16-bit or 32-bit memory representation.
- Validate digits, directives, separators and line endings in bounded steps without allocating formatted row strings.

## 2.0.101 — December 24, 2026

- Compile and execute transferred worker downloads for C, C++, JavaScript and Java. Independent tests check decimal assembler syntax and signed boundary values.
- Check 50 complete text files against the archived v2.0.98 digests. Browser performance comparisons now cover 51 downloads, including every supported signed 16-bit and 32-bit text format.

## 2.0.100 — December 24, 2026

- Centralize row layout, separators, language wrappers and assembler directives for all nine text formats. The preview and full-file paths now share these rules.
- Reuse the same signed-literal, C suffix, MASM prefix and Java chunk rules across output sizes.

## 2.0.99 — December 24, 2026

- Separate the public export API from the worker’s text output. The browser only ships the encoders it needs for previews and downloads.
- Both APIs still use the same binary export code. Direct exports keep their original text after a byte transfer.

## 2.0.98 — December 24, 2026

- Mixer checks now report the first differing sample, expected and actual values, channel order, operation and full input settings. The offline reference covers all 13,860 cases.
- GitHub Actions compares 35 real download variants with the preceding release. The report separates worker time, active validation time and total download time, and checks file sizes and SHA-256 digests.

## 2.0.97 — December 24, 2026

- Large hexadecimal downloads now write directly into an exact-size UTF-8 buffer using a shared table of byte pairs. The browser verifies the result in bounded blocks.
- Preserve signed literals, two’s-complement assembler values, MASM prefixes, C integer limits and Java chunks across all nine text formats.

## 2.0.96 — December 24, 2026

- Validate large decimal CSV and Kick Assembler files directly from their ASCII bytes, without building a second set of formatted rows.
- Check signs, digit counts, separators and line endings in bounded steps. Reject truncated or altered files before download.

## 2.0.95 — December 24, 2026

- Add a repeatable benchmark for large signed Int16 and Int32 text downloads, covering decimal lists and hexadecimal source formats.
- Report encoding and validation times separately. Each trial checks the complete file against the first download’s SHA-256 digest.

## 2.0.94 — December 24, 2026

- Enable stricter TypeScript checks for array and dictionary access throughout the app and its tests.
- Check the release fixture and accessibility attributes explicitly, and keep the sine reference points as typed pairs.

## 2.0.93 — December 24, 2026

- A version tag can now reuse the verified ZIP from a successful main build of the same commit and version. If no suitable archive is available, GitHub runs the full verification matrix on the tag.
- Publication rechecks the artifact and SHA-256 digest. The final public download, changelog comparison and three-browser checks still run for every release.

## 2.0.92 — December 24, 2026

- Every verification run now replays 13,860 mixer calculations against the archived v2.0.83 output. It checks both previews, the absolute and final tables, the delta anchor and every byte of the complete Int32 file.
- The check runs offline with npm run test:reference. A mismatch identifies the affected waveform.

## 2.0.91 — December 24, 2026

- A single per-channel decision now controls reuse of both the preview and unrounded source. The mixer plan determines whether raw samples are needed.
- Silent edits and delta changes retain matching arrays. Invalid input leaves the last validated cache intact.

## 2.0.90 — December 24, 2026

- The calculation cache now builds each channel key once and reuses it for the waveform and output. Compact entries retain both previews, routing and the delta setting.
- Changes to silent inputs keep the current file while refreshing the affected preview.

## 2.0.89 — December 24, 2026

- Switching between Add and Subtract while Level B is zero now keeps the preview and export. The app preserves the selected operation for the next level change.
- Restoring B or muting only A still distinguishes the sign of the second input.

## 2.0.88 — December 24, 2026

- GitHub Actions now checks how quickly the mixer updates with a silent partner, how much worker memory is released and whether unmuting restores the original file byte for byte.
- Browser tests compare all 999,999 values of the repeating output and the subtraction midpoint. Applying paired equal levels must send no new worker requests.

## 2.0.87 — December 24, 2026

- The generator, cache, worker and rounding code share one calculation plan for channel selection, silent inputs and equivalent mixer settings.
- Matching channels reuse their existing identity keys. An active crossfader keeps its original controls even when the result is a direct channel preview.

## 2.0.86 — December 24, 2026

- A muted source keeps its visible preview without a separate raw sample or rounding cache. Muting both channels releases both raw buffers.
- Restoring a level rebuilds the exact source from its current settings. Full-level crossfade stops keep their existing warm-cache behavior for quick return.

## 2.0.85 — December 23, 2026

- A silent channel no longer forces the output to repeat at its own period. Warm level changes can reuse the short cycle of the audible channel even when the other preview contains a long ramp or noise.
- Both previews retain their complete sample sequences. Restoring a channel brings its current waveform back into the mix.

## 2.0.84 — December 23, 2026

- Subtract now reuses a single midpoint result when matching channels have equal levels. Equivalent level changes keep the existing preview and export.
- Independent noise, different gains and changes to either signal still trigger calculation. Delta output retains the rounded first value.

## 2.0.83 — December 23, 2026

- GitHub Actions now holds a real preview beyond its deadline and verifies that the replacement worker exports the latest slider position even after a late reply.
- Browser checks measure memory and data transfers for 999,999 identical samples. They compare the full binary download with a separate single-channel export and require zero new calculations across equivalent mixer modes.

## 2.0.82 — December 23, 2026

- Switching between equivalent full-level mixes, either selected channel and crossfade stops now reuses the pending or completed calculation when the waveforms match. The controls retain the chosen mode.
- A matching 999,999-point waveform crosses the worker boundary once. Equivalent changes send no sample buffers, and enabling delta transfers only the differences.

## 2.0.81 — December 23, 2026

- When both channels describe the same waveform at 100% gain, Average, Minimum, Maximum and a centered Crossfade reuse one rounded preview. The worker skips the raw mixer buffers and the extra output table.
- Changes to noise, phase, gain or the mixing operation still select the full calculation when needed. Delta exports keep their first sample.

## 2.0.80 — December 23, 2026

- The preview queue now manages input delays, replacement and cancellation in a standalone TypeScript module. Slider drags retain the worker cache while typing can interrupt a calculation.
- New tests check that late replies cannot release a newer queue and that closing the app discards pending edits.

## 2.0.79 — December 23, 2026

- A stalled preview now has up to two seconds to finish after a newer slider position arrives. The newest position then runs on a fresh worker without retrying obsolete settings.
- Further edits replace the waiting position without extending the deadline. The normal retry remains available for current calculations.

## 2.0.78 — December 23, 2026

- Browser checks now exercise slider movements at four speeds and five table lengths. Each test holds a real worker response and checks that only the first and final positions are sent, with no worker restart.
- A new performance test verifies the full 999,999-value mix against a nine-sample reference. Browser tests share common controls and timing utilities.

## 2.0.77 — December 23, 2026

- The mixer now stores unrounded samples and packed rounding signs for each input’s own period, even when the other input needs the entire table.
- Constant channels use one cache slot. Changing mixer levels reuses the compact sources while keeping the full chart and download available.

## 2.0.76 — December 23, 2026

- The mixer now calculates one common period for repeating inputs across all seven modes, including fractional levels.
- Full previews are expanded before delta conversion. Changing amplitudes and active noise keep their original sequence and precision.

## 2.0.75 — December 23, 2026

- A new slider position now replaces any waiting preview while the worker finishes the current one. This keeps cached waveforms available during rapid edits.
- Obsolete results and errors remain hidden. Typing, invalid input and closing the app still cancel outstanding work.

## 2.0.74 — December 23, 2026

- The browser now builds the fixed pattern, mixer and export choices once per mounted control. Presets and channel tabs share Svelte snippets.
- Removing the dynamic list reconciler from this fixed interface frees more than 5 KiB within the existing JavaScript budget.

## 2.0.73 — December 23, 2026

- GitHub Actions now checks the performance of constant and repeated waveforms and full-level Minimum and Maximum. Each test compares 999,999 downloaded values with independent channel or period data.
- Automated slider tests verify that small previews refresh during edits, large updates keep the previous drawing visible and the final download matches the selected signal.

## 2.0.72 — December 23, 2026

- Charts keep the last waveform dimmed while an edit is being calculated, including during a resize. The updating state is also announced to screen readers.
- The retained drawing is for orientation only. Statistics, copy and download wait for matching results, and invalid input or a failed calculation clears obsolete data.

## 2.0.71 — December 23, 2026

- Mixer and pattern sliders now schedule previews immediately for tables of up to 8,192 values. Larger tables group rapid edits using delays of 24, 64 or 120 ms.
- Typing into the companion number fields keeps the existing 120 ms delay. Downloads and clipboard actions stay unavailable until the latest calculation finishes.

## 2.0.70 — December 23, 2026

- Constant signals now need only one sample. For steady waveforms the generator calculates one exact digital period and duplicates it directly in the output buffer.
- Changing envelopes and active noise keep their sample order. Delta values are calculated across period boundaries after the absolute table is complete.

## 2.0.69 — December 23, 2026

- Minimum and Maximum now combine the two channel previews directly at 100% gain. Switching between them skips repeated scaling and rounding.
- Fractional gains retain the full precision mixer. Delta output still uses the first absolute sample as its anchor.

## 2.0.68 — December 23, 2026

- Check both crossfade endpoints, a complete delta round trip and oversized file reuse in Chromium for every release.
- Enforce limits on retained worker and renderer storage. Verify all 999,999 absolute values and the exact download bytes after muted edits.

## 2.0.67 — December 23, 2026

- Separate request planning, cache selection and result construction from reactive preview scheduling.
- Share number formatting for canvas labels, controls, validation, file sizes and messages across the application.

## 2.0.66 — December 23, 2026

- Keep the active complete export across muted-channel edits, including files over the 4 MiB history limit.
- Refresh changed previews while requiring matching file settings, output identity and the same immutable output array for direct reuse.

## 2.0.65 — December 23, 2026

- Index the absolute mix during the same interruptible range check that validates a fresh delta table.
- Reuse the prepared extrema on the first switch to absolute output without another full scan in the chart or an extra waveform transfer.

## 2.0.64 — December 23, 2026

- Release unrounded mixer buffers when mixing is disabled, including at a full-level crossfade stop.
- Keep the current waveform, export and worker transfer state when the selected output stays identical.

## 2.0.63 — December 22, 2026

- Enforce performance budgets for validation, queued UI work and frame timing on 999,999-value previews and downloads at normal and fourfold CPU throttling.
- Expand visual regression checks from 12 to 20 desktop and mobile comparisons, including a high-density resize and mixed delta output.

## 2.0.62 — December 22, 2026

- Separate waveform data, coordinate mapping and canvas rendering from the Svelte component.
- Share label formatting across plots while preserving grid lines, gradients, extrema, markers and accessible descriptions.

## 2.0.61 — December 22, 2026

- Combine window and observer resize bursts into one measurement per plot per animation frame.
- Keep the three most recently used plot resolutions per waveform and release obsolete samples while a plot is hidden.

## 2.0.60 — December 22, 2026

- Build plot indexes while checking large waveform ranges and deltas in interruptible slices.
- Commit completed blocks only after validating the waveform and export. Reuse unchanged views without extra worker transfers.

## 2.0.59 — December 22, 2026

- Share exact 128-sample minimum and maximum blocks across large waveform plots and resolutions.
- Keep bucket endpoints and unaligned edges exact, with direct scans for small tables and narrow buckets.

## 2.0.58 — December 22, 2026

- Benchmark mixed Int32 delta previews and downloads at normal speed and with fourfold CPU throttling. Report validation time separately from queued UI work.
- Check large clipboard items against the downloaded C source, including repeated copies, the text fallback and unnecessary decoding. The tests leave the system clipboard untouched.

## 2.0.57 — December 22, 2026

- Share the worker message types and ordered waveform fields between sender and receiver.
- Separate generation reconstruction, sample validation and file verification while retaining the same worker protocol.

## 2.0.56 — December 22, 2026

- Clear obsolete copy progress after a table change and keep the status of a newer action when an older clipboard request finishes.
- Expand tests for complete and cached copies, aborted downloads, browser failures, permission denial and retry.

## 2.0.55 — December 22, 2026

- Keep the editor responsive while checking large waveform ranges, selected channels, delta values and binary files.
- Allow new edits to cancel these checks before any partially verified data becomes available.

## 2.0.54 — December 22, 2026

- Copy large source tables directly from UTF-8 export bytes, including previously completed files. Keep the text fallback for browsers without clipboard items.
- Avoid preparing a full export when clipboard access is unavailable.

## 2.0.53 — December 22, 2026

- Extend release benchmarks to all nine decimal and hexadecimal source formats plus binary at 999,999 values, including the longest uninterrupted validation step.
- Check repeated downloads, cache hits and retained memory on the page and worker. Stress the editor with 3,000 rapid inputs.

## 2.0.52 — December 22, 2026

- Ship the guide, skip link and footer as static HTML. The guide remains available even before JavaScript starts.
- Compare the uncompressed JavaScript size of the whole build with the previous release in the GitHub Actions summary and browser report. Keep the 136 KiB limit.

## 2.0.51 — December 22, 2026

- Keep completed downloads when editing a silent channel changes its preview but leaves the output unchanged.
- Separate waveform previews from the two-file export cache. Changes to delta mode, bounds, active inputs or file encoding still require a matching export.

## 2.0.50 — December 22, 2026

- Check the binary hex preview against the waveform, including byte order, offsets, totals and the truncation message.
- Reject damaged previews before enabling export and support retry with a fresh worker.

## 2.0.49 — December 22, 2026

- Validate large source downloads in short, cancellable steps so the browser can paint and process edits before validation finishes.
- Reuse formatted hexadecimal bytes and track the time spent handling large worker replies in Chromium.

## 2.0.48 — December 22, 2026

- Separate binary, assembly, language, literal, preview and table encoding logic. Use the same preview limits and file sizes in the worker and receiver.
- Enforce a maximum cyclomatic complexity of 15 per function in the application. Split chart drawing, keyboard input and export validation into smaller steps.
- Report the remaining JavaScript budget in GitHub Actions and check worker transfers for shared previews and silent mixer edits.

## 2.0.47 — December 22, 2026

- Separate buffer selection, constant tables, silent mixes, selected channels, active mixing and delta encoding. Prepare exact rounding outside the sample loop.
- Simplify cache refresh and separate worker reference checks, sample validation, metadata, preview and file checks.

## 2.0.46 — December 22, 2026

- Sample equal channels once even with mixing disabled. Reuse an existing preview across both channels when their settings converge.
- Reuse complete binary exports across text number bases. Keep separate entries for different widths, and retain the selected text base for the next source export.

## 2.0.45 — December 22, 2026

- Keep absolute and delta output when a silent channel changes. Refresh its preview and use the latest samples when the level returns.
- Check all seven mixer modes, both channels, reduced crossfade endpoints and the exact transfer size for 999,999 values.

## 2.0.44 — December 22, 2026

- Validate complete text downloads against the calculated samples, including values beyond the 8,192-sample preview. Check standalone previews separately for each format and number base.
- Reject missing, substituted and extra data even if the file ends in a newline and its reported size matches. Compare bounded rows without constructing a second full source string.

## 2.0.43 — December 22, 2026

- Check historical releases with their original bundle layout, JavaScript budget and available browser features. Keep the current checks for new builds.
- Verify the preserved notes and checksums for the two early releases with custom notes. Continue matching newer releases to the tagged changelog.
- Run browser tests with a pinned Playwright image on Ubuntu 24.04 and keep a native installation fallback for setup failures.

## 2.0.42 — December 22, 2026

- Separate waveform sampling, mixer sources and rounding from table assembly. Consolidate generation comparisons and make cache invalidation explicit.
- Separate worker patch checks from sample and file validation. Isolate chart recovery and cancellation handling from the UI scheduler.
- Compare 2,048 successive edits and 4,096 worker deliveries against freshly generated waveforms and exports.

## 2.0.41 — December 22, 2026

- Reuse the midpoint output when either multiplier is zero or both effective mixer levels are zero. Changing an irrelevant level or balance sends no worker request.
- Keep both channel previews, including seeded noise, and use the latest control values when the mix returns to a nonzero amplitude.

## 2.0.40 — December 22, 2026

- Generate only the first 256 bytes for a large binary preview. Build and transfer the complete file on download, while showing the exact file size from the start.
- Keep full range validation for every sample and verify all binary widths at the preview boundary and at 999,999 values.

## 2.0.39 — December 22, 2026

- Retain matching mixer sources while moving through either full-level crossfade stop and reuse existing previews when starting a mix.
- Check the waveform transfer size in the browser at 999,999 samples and compare delta, noise and absolute output with fresh calculations.

## 2.0.38 — December 22, 2026

- Check all 14,175 ordered combinations of 45 waveforms and seven mix modes against the archived SineToy samples and independent extrema.
- Compare 453,600 sample positions across fresh calculation, worker cache, delta output and little-endian binary export on each supported Node.js version.
- Install Ubuntu dependencies separately from the browser downloads so that a retry cannot compete for the same package manager lock.

## 2.0.37 — December 22, 2026

- Build the page and calculation worker together, allowing both to load a single copy of their common modules. Keep all URLs relative for installation in a subdirectory.
- Verify local module imports and the shared worker dependency in both the build and the published ZIP. Lower the uncompressed JavaScript limit from 144 to 136 KiB.

## 2.0.36 — December 22, 2026

- Pack exact rounding information into two bits per sample and share a single source when both mixer inputs are identical.
- Reuse the selected preview at full-level crossfade stops. Keep the two input controls and their stored values independent.
- Exercise cached remixes, channel switches, seeded noise and the worker transfer protocol against fresh calculations.
- Reuse the harmonic sine evaluator for the full sine, consolidate percentage validation and omit the optional Svelte version marker from the browser bundle.

## 2.0.35 — December 22, 2026

- Reuse the calculated waveform when switching between Average and 50% Crossfade or changing the unused level at a Crossfade endpoint. The controls keep their values.
- Check that equivalent settings send no new worker requests and no waveform buffers. Verify that moving the balance away from an endpoint uses the updated levels.

## 2.0.34 — December 22, 2026

- Fix Minimum and Maximum rounding when only one input qualifies for exact scaling. A quieter sine can no longer change rounding of a louder input in Maximum, or conversely in Minimum.
- Check both channel orders, fractional levels, negative values and delta output. Verify the two-sine regressions in the preview and downloaded CSV in all three browser engines.

## 2.0.33 — December 22, 2026

- Benchmark all seven mixer modes with 999,999 values and compare full waveform hashes, worker times and time to Ready with the preceding stable release.
- Sample peak renderer and worker memory during mixer edits. Check cache size and memory retained after switching the mixer off.
- Exercise fractional gain, balance, envelope, clipping and delta rounding against an independent integer reference.
- Retry a stalled browser installation once in both GitHub workflows. Browser checks still fail immediately on a test error.

## 2.0.32 — December 22, 2026

- Separate generator settings validation, calculation identity and the one-generation cache. Keep the public generator API and the worker message format unchanged.
- Reuse identical calculations before allocating mixer state. Keep preview reuse tied to the exact output buffer and test cache changes against independent calculations.

## 2.0.31 — December 22, 2026

- Validate each distinct waveform buffer once and reuse its range on incremental worker updates. Check new samples, delta reconstruction and binary downloads before display.
- Share up to three chart resolutions per immutable waveform across previews. Remove unused module preload support from the single-entry web build.

## 2.0.30 — December 22, 2026

- Reuse unrounded input samples when adjusting mixer levels, balance or mode. An edit to one input resamples only that waveform.
- Keep the two input buffers and rounding information inside the calculation worker. Drop them when mixing is disabled or the range becomes constant. Compare cached results with fresh generation, including noise and delta output.

## 2.0.29 — December 22, 2026

- Make Average and 50% Crossfade agree at every input level. Correct halfway rounding for decimal gains and balances on eligible exact samples in all seven modes.
- Test positive and negative ties, clipping, offset ranges and delta output. Check the original four-sample regression in the preview and downloaded CSV in Chromium, Firefox and WebKit.

## 2.0.28 — December 21, 2026

- Benchmark all ten full downloads at 999,999 values and compare their SHA-256 digests, worker times and download times with the preceding stable release on the same runner.
- Measure retained memory separately in the page and calculation worker over 120 delta changes. Check 600 rapid edits and recover from a damaged binary reply in Chromium.
- Compare twelve full-page views with v2.0.27, including the mixer and error states on desktop and mobile. Add Svelte component tests for all seven mixer modes and waveform recovery.

## 2.0.27 — December 21, 2026

- Check received waveform arrays, delta reconstruction, statistics and export metadata before updating the display or cache. Validate binary file length, element width and every sample.
- Reject malformed previews and truncated downloads. A fresh worker can retry the same settings. Consolidate worker shutdown, timeout and cancellation handling.
- Exercise damaged replies, recovery, deferred downloads and all ten export formats in automated tests.

## 2.0.26 — December 21, 2026

- Stream large text exports to a worker-owned byte buffer in bounded blocks. Each row is formatted once and can be released as soon as its block has been encoded.
- Reuse the preview when requesting a full file. Verify byte-for-byte output for every format, both number bases and multiple element widths, including large Java tables.

## 2.0.25 — December 21, 2026

- Share immutable sample buffers between the selected pattern, absolute waveform and output. A standard 999,999-value table transfers 7,999,992 waveform bytes instead of 15,999,984. The public generator still returns independent arrays.
- Reuse the matching preview on a tab switch and the absolute waveform when turning delta off. Count distinct buffers in the browser checks and test all combinations of mixing, fixed bounds and delta at the maximum table length.

## 2.0.24 — December 21, 2026

- Keep the current waveform, pattern previews and statistics visible when a selected export type cannot hold the generated values, regardless of the order of edits.
- Distinguish export errors from invalid generator input. Copy and Download stay disabled until a compatible type or format is selected. Test both edit orders in all three browser engines.

## 2.0.23 — December 21, 2026

- Open the Mixer below Pattern A and Pattern B. Choose Average, Crossfade, Add, Subtract, Multiply, Minimum or Maximum. Average keeps the previous 50:50 blend and table values.
- Adjust each input level from 0 to 100% and slide between A and B in Crossfade mode. A live plot shows the mixed output alongside the controls. Both input previews stay visible.
- Check all seven modes against reference values and downloaded CSV files in Chromium, Firefox and WebKit, including on the extracted release ZIP. See the [mixer guide](GENERATOR.md#mixer) for the calculation rules.

## 2.0.22 — December 21, 2026

- Track TypeScript test coverage and enforce size limits for the static website and its JavaScript.
- Compare four desktop and mobile screenshots with v2.0.20 in the same browser. Check worker transfers, response times and retained memory with 999,999 values.
- Exercise rapid edits, validation and the final CSV download. Save the measurements, screenshots and coverage report with each GitHub Actions run.

## 2.0.21 — December 21, 2026

- Separate the header, table controls, waveform output, pattern tabs and export panel into Svelte components. Move calculation scheduling and export actions out of the page layout.
- Use typed, immutable settings for queued work. The interface and worker share a single definition of waveform identity, without parsing cache keys back into settings.

## 2.0.20 — December 21, 2026

- Create only the first 8,192 text values for a large preview. Copy and Download request the complete file from the worker on demand. The size appears once the file is ready.
- Reuse the validated output range across formats. Keep up to two large-table exports with a combined 4 MiB budget for bytes and preview text.

## 2.0.19 — December 21, 2026

- Reuse results for equivalent phase offsets such as 0 and 180 while preserving the exact side of phase boundaries.
- Skip redundant work for constant output ranges, muted patterns and single-value envelopes. Original inputs remain visible and subject to validation.

## 2.0.18 — December 21, 2026

- Check incremental worker replies against the requested pattern, output and delta changes. Reject incomplete replies before displaying a graph or enabling its download.
- Restart a silent worker once after 60 seconds. A second timeout offers a manual retry. Cancelling or superseding a request clears its timer.

## 2.0.17 — December 21, 2026

- Test the production build and the downloaded release ZIP in Chromium, Firefox and WebKit. Each run checks the version, calculation worker, validation, keyboard controls, responsive layout and complete CSV and binary downloads.
- Run automated accessibility checks on desktop, with invalid input and at a narrow viewport. Add a [browser benchmark and quality report](VERIFICATION.md) covering response times and worker transfers.

## 2.0.16 — December 21, 2026

- Start idle checkbox, tab and export changes without the fixed 120 ms delay. Keep the delay for rapid numeric input, slider changes and overlapping exports.
- Keep unchanged pattern plots visible while a new result is pending. Withhold the output and download until their settings match.

## 2.0.15 — December 21, 2026

- Reuse the unchanged pattern when editing its partner outside mix mode. Mixing still evaluates the two unrounded signals before rounding the output.
- Format decimal CSV in larger chunks and use native integer joins for Kick Assembler rows. Check both formats against the generic encoder at row and buffer boundaries.

## 2.0.14 — December 21, 2026

- Transfer only changed waveform arrays from the worker. Switching delta mode now sends one array instead of four and changing the active pattern sends two.
- Check the base generation on incremental updates and restart with a full result if the worker and the page lose synchronization.

## 2.0.13 — December 21, 2026

- Separate export settings and range validation from file encoding. Move waveform analysis and the user guide into dedicated modules.
- Check TypeScript, Svelte and JavaScript with ESLint, Knip and Prettier in the [verification workflow](../README.md#development). Remove unused declarations and enforce stricter compiler checks.
- Development tools now require Node.js 22.18+ on the 22.x line or 24.11 and later. The static website still runs entirely in the browser.

## 2.0.12 — December 21, 2026

- Check each published release against its tagged changelog, download the public ZIP, verify its SHA-256 checksum and test the extracted site in Chromium. [Rerun the check](../README.md#checking-a-published-release) for a specific tag from GitHub Actions.

## 2.0.11 — December 21, 2026

- Generate GitHub release notes from the matching version in this changelog and link to documentation at the tagged commit.
- Preview the release notes locally before tagging with the command in the [release guide](../README.md#publishing-a-release).

## 2.0.10 — December 21, 2026

- Publish a ready-to-host ZIP automatically when a new version tag passes the full GitHub Actions checks. The release includes the archive's SHA-256 checksum.
- Show the tagged version in the app, mark pre-release tags accordingly and preserve existing downloads on workflow reruns.
- Add release and [self-hosting instructions](WEB_HOSTING.md#self-hosting). Waveform calculations and export formats are unchanged.

## 2.0.9 — December 21, 2026

- Reuse the two sampled patterns for delta changes, tab selection and leaving mix mode. Entering mix mode still evaluates the unrounded inputs.
- Combine export validation and plot statistics in one pass. Write binary integers in little-endian order and limit preview-only encoding to 256 bytes.
- Update Svelte, Vite, TypeScript, the Svelte plugin and checker, tsx and Node.js type declarations. Configure the Svelte content mapper for TypeScript 7.
- Share validation limits, render the version from package metadata, and consolidate Svelte component test helpers.
- Add a browser check, a reproducible [benchmark](VERIFICATION.md#performance-comparison), weekly Dependabot updates and verified deployment to GitHub Pages.

## 2.0.8 — November 12, 2026

### Noise-field correction

- Keep the noise settings mounted while focus remains inside their group. When noise is disabled, correcting the first valid digit of a seed or amount no longer removes the field before the user can finish typing.
- Preserve the group during child-to-child focus changes. Valid disabled settings hide after focus leaves; invalid fields remain available. Correcting a value never enables noise automatically.

### Equivalent sampled cycles

- Canonicalize valid cycle counts modulo the table length in the shared generation identity. Equivalent counts retain ready or in-flight work and successful clipboard feedback without changing the entered text.
- Reuse the same generation arrays for direct engine callers and subsequent export changes. At 999999 samples, a successful reuse avoids another 15,999,984-byte generation payload.
- Continue validating the original settings before cache lookup. Invalid cycles still fail even when their remainder matches a valid cached result. Changing the sample count or a non-equivalent cycle count recalculates normally.
- Leave numerical formulas, binary64 phase semantics, amplitude rules and seeded-noise sequencing unchanged.

### Large text export work

- Encode large source files in groups of at most 64 Ki characters into one exact-size final UTF-8 buffer. Defer joining the complete source string until a direct caller requests it, while preserving writable/enumerable text and its independence from later input/byte mutation or byte detachment.
- Format limited source previews without allocating encoded preview bytes that would immediately be discarded. Small exports retain the eager path; binary encoding, source syntax and worker payloads are unchanged.
- Preserve all complete outputs against the immutable 2.0.7 baseline. The maximum tested Kick/hex file remains 12,750,012 bytes; its 104,471-character preview no longer creates a separate 104,471-byte encoding.
- Add 15 regression tests, 26 captured export compatibility cases and documented independent comparisons. No dependencies were added. Local timing samples vary; no general speedup or fixed heap reduction is claimed.

See [VERIFICATION.md](VERIFICATION.md) for the 196-test run, 14 real-browser checks, before/after evidence and measurement limits.

## 2.0.7 — November 12, 2026

### Zero-amplitude rounding

- A provably zero-amplitude sample with symmetric raw bounds now contributes its exact, unrounded output midpoint to mixing. With one sample in −100…100, Full sine at phase 17 and 0% amplitude mixed with Square at 9% now rounds the exact result 4.5 to 4 instead of 5.
- Cover zero first/last envelope endpoints, completely zero envelopes and a single sample with a zero start amplitude. Zero amplitude also removes the raw noise contribution. Qualification uses endpoint settings rather than an interpolated floating-point value that might underflow to zero.
- Preserve asymmetric natural-zero mapping and the existing scope for nonzero-amplitude noisy or noneligible samples. Partial envelopes retain their original noise sequence.

### Avoid unused calculation work

- Fully muted patterns calculate their natural-zero mapping once and skip per-sample phase, raw-formula and private-noise work. Validate settings before this shortcut and retain unrounded values for mixing. A 540-case comparison against 2.0.6 across all 45 patterns preserves all 555,120 compared array entries.
- Canonicalize ineffective noise only after raw settings validation. Edits that keep noise disabled or keep its amount at exactly zero preserve the complete App result without a new calculation/export request. Toggling noise at 0% and changing an inactive seed qualify; enabling or disabling nonzero noise recalculates. Entered values remain available when noise becomes active.
- At 999999 samples, each of the three reproduced zero-effect edits previously retransferred four unchanged arrays containing 15,999,984 bytes. The App now sends no new request for those edits. Direct engine callers retain the same generation and omit it from the next transport reply.
- Keep active nonzero noise, active seed changes, waveform changes, invalid-input handling and worker Retry/Reset behavior distinct. No broader setting canonicalization was added.

### Accessible units

- Percentage fields and sliders share an explicit accessible `Unit: percent.` description without changing their visible labels or accessible names.
- Clarify the Reroll tooltip and calculation guide to reflect when a seed affects the output.

See [VERIFICATION.md](VERIFICATION.md) for the 181-test run, numerical qualification, independent review, browser evidence and timing scope.

## 2.0.6 — November 12, 2026

### Phase-boundary correctness

- Preserve the side of a waveform transition when negative normalization or sampled phase addition would otherwise round onto or across it. With four samples and bounds 0…255, Square at phase −1e−14 now gives `0,255,255,0`; Sawtooth at phase 44.99999999999999 gives `255,127,255,127`.
- Check candidates near the existing 32 branch/harmonic axes with exact integer fractions. The phase setting is the stored binary64 Number, combined with the exact rational sample position. Ordinary off-axis calculations are unchanged. The correction cache is capped at 32 entries per pattern, including repeated-axis aliases.
- Apply the negative-normalization correction to direct formula evaluation as well as the generator. Keep the historical raw capture unchanged and explicitly verify its single corrected Square value at `−Number.MIN_VALUE`; the other 7,379 values retain their existing tolerance checks. All 181 generation-reference hashes remain unchanged.
- Document the numerical contract: phase `−0.1` with 1800 samples and one cycle remains just before zero at index 1 because the stored binary Number is slightly below exact `−1/10`. This is separate from canonical-decimal percentage scaling and does not introduce arbitrary-precision waveform arithmetic.

### Phase-slider editing

- Remove decimal display artifacts after keyboard wrapping. ArrowRight from `179.9`, `180.1` and `359.9` now gives `0.4`, `0.6` and `0.4` respectively.
- Preserve typed text before slider interaction and retain the side of nonzero boundary and subnormal values. Regression tests exercise handlers compiled from the actual Svelte component.

### Canvas redraws

- Set each Canvas backing dimension only when its pixel size changes. Keep explicit clearing and restore the grid's line cap and join so drawing state does not leak across redraws.
- Four data-only redraws at unchanged dimensions now require zero additional dimension writes instead of eight. Recording-canvas tests compare effective drawing commands/state with the previous reset-on-every-draw behavior, including empty, compact, resize and DPR transitions. This is an avoided-reset count, not an FPS or total-memory benchmark.

See [VERIFICATION.md](VERIFICATION.md) for the automated results, independent numerical review, diagnostic timing cost and real-browser checks.

## 2.0.5 — November 12, 2026

### Amplitude scaling and mixed rounding

- Corrected floating-point scaling errors at qualified exact waveform values. Square with one sample, bounds 0…100 and amplitude 9% now rounds 54.5 to 54; 15% rounds 57.5 to 58. At bounds 0…1000, 0.3% rounds 501.5 to 502.
- Preserve canonical-decimal percentage fractions through linear amplitude interpolation and final mixing. Both samples must qualify for exact mixed rounding. Pattern previews remain independently rounded and are not averaged to form the final output.
- Qualify values by pattern identity and exact normalized phase, rather than by a floating raw value merely equalling 1. Square qualifies throughout its cycle; Low/High sine at phases 0 and 90; seven other unit-bound patterns at phases 0, 45, 90 and 135. Nonzero noise and noneligible samples retain the existing floating path.
- A near-half check selects candidates for exact evaluation. Integer numerator/remainder comparisons decide the result; no epsilon snaps values to a tie. Canonical numeric settings remain the API contract, without claiming preservation of arbitrary original decimal text.

### Quick export changes

- Allow work for unchanged numerical settings to finish during the existing 120 ms debounce after an export-only edit. A timely completion retains the worker and generation cache for the latest export.
- Keep the original deadline: work still running when the next request starts is cancelled. Numerical changes and invalid input cancel immediately. Late success/error responses cannot restore obsolete exports, and unmount still destroys the worker.
- Added integration coverage that compiles the actual App script and exercises its real Svelte effects and lifecycle with controlled worker responses and debounce timers. The development observation fixture records native worker events without changing their timing.

### English labels

- Single-value charts, copy feedback, source previews and binary metadata now use the correct singular forms: **1 value**, **1 element** and **1 byte**. Exported numeric data is unaffected by this wording correction.

See [VERIFICATION.md](VERIFICATION.md) for current test results, numerical scope and the distinction between deterministic scheduling tests and browser observations.

## 2.0.4 — November 12, 2026

### Calculation efficiency

- Equal minimum and maximum values fill the four independent output arrays directly after validation. Delta output retains the first absolute value and uses zero for subsequent differences.
- When the cycle count is an exact multiple of the sample count, including zero cycles, the raw pattern is evaluated once at the constant sampled phase. Envelopes and each pattern's independent seeded-noise sequence still apply per sample.
- All 181 previously captured complete-output hashes remain unchanged. Targeted checks also cover equal bounds, validation, independent arrays, delta output and constant sampled phases with varying envelopes and noise.

### Export text transport

- Worker replies omit the duplicate complete export string and transfer the export bytes together with the bounded preview. Long text is decoded from UTF-8 only when Copy or another caller accesses the complete text, and the decoded result is cached.
- Small text exports reuse their complete preview text. Binary exports reuse the existing bounded hex preview. The public export API and generated file contents are unchanged.
- In the largest observed example—999999 samples, bounds −999999…999999, Square with 499999 cycles, delta output and hexadecimal Kick Assembler export—the separate complete string containing **12,750,012 characters** is removed from the worker message. The **12,750,012 export bytes** and preview containing **104,471 characters** remain. These figures describe payload sizes; total heap usage and timing were not measured.

### Calculation and export recovery

- Worker startup, runtime and response-reading failures have a distinct error type and offer **Retry calculation** when the current inputs are valid.
- Reset can restart a failed worker calculation even when the settings already equal their defaults.
- Malformed response IDs such as `NaN`, infinity, zero or fractions now report a retryable error instead of leaving a calculation pending indefinitely. Valid older response IDs are still ignored.
- Ordinary export validation failures preserve matching generation caches on both sides of the worker connection. Switching an unsuitable element type back to Automatic or another valid type reuses the cached arrays, avoiding a repeated transfer of four arrays (**15,999,984 bytes** at 999999 samples).
- This extends the successful export-only reuse introduced in 2.0.1 to recovery after a failed export. Copy and Download remain disabled until a matching export succeeds.

See [VERIFICATION.md](VERIFICATION.md) for the current test totals, browser results and verification limits.

## 2.0.3 — November 12, 2026

### Exact input validation

- Whole-number fields now validate the original decimal text before conversion to `Number`. Inputs such as `1.0000000000000001` cannot silently round to an accepted integer.
- Arrow-key editing applies the same whole-number check and leaves invalid text untouched.
- Nonzero decimal inputs that completely underflow, such as `1e-400`, are rejected instead of becoming zero. Genuine zero, supported subnormal values, equivalent whole values such as `256.0` and `2.56e2`, and valid fractional phase inputs remain supported.

### Generator memory use

- Replaced two full-length `Float64Array` working buffers with sample-by-sample evaluation. At the maximum 999999 samples, this removes **15,999,984 bytes** of temporary array allocation. This describes the removed arrays, not a measured reduction in total heap usage or a timing speedup.
- The four output arrays remain compatible with 2.0.2. Hashes captured before the refactor match across 181 deterministic scenarios covering all patterns, noise, mixing, delta output and the maximum sample count.
- These compatibility fixtures verify preservation of previous output; independent mathematical references remain a separate check.

### Preview and export consistency

- Numerical setting changes immediately clear outdated waveforms, statistics and pattern thumbnails.
- Export-only changes preserve a waveform that matches the numerical settings while clearing the old source text, element type, byte count and file extension.
- A valid matching waveform can remain visible after an unsuitable export type is selected. Copy and Download stay disabled until a matching export succeeds.

### Additional export verification

- Added the optional `verification/native-export-audit.mjs` audit and its recorded results. All 20 C/C++ compilation and execution cases and 10 JavaScript execution cases passed, comparing every value across the five element types and both number bases.
- The audit uses installed GCC-compatible compilers with strict warning flags, cleans up its temporary files and is separate from `npm test`. Compiler paths can be set with `BOUNCEME_CC` and `BOUNCEME_CXX`.
- Exporter implementations are unchanged in this release. The 16 Java compilation and execution cases remain evidence from 2.0.2; they were not rerun or counted as new compiler checks.

See [VERIFICATION.md](VERIFICATION.md) for the current test totals, browser results and verification limits.

## 2.0.2 — November 12, 2026

### Harmonic precision

- Extended exact-axis handling to zero-offset sine and cosine harmonics in composite patterns. For four samples in the range 0…253, Rising Waves now produces `126,0,126,253`; Dense function and Splash both produce `126,126,126,126`.
- Axis detection uses exact remainders in the original phase coordinate. Immediately neighboring representable phases retain the original trigonometric expressions and operation order. There is no global rounding epsilon, and the shifted Blunted peak formula remains unchanged.

### Large Java exports

- Corrected Java exports that previously generated `code too large` compiler errors for sufficiently long literal-array initializers.
- Up to 4096 values retain the existing `int[]` literal format. Larger exports allocate the array and populate it in an initializer block from string chunks containing at most 512 integers each, supporting the application's maximum 999999 values.
- Decimal and hexadecimal output use the matching `Integer.parseInt` radix and preserve signed integer values. The snippet can be used inside a method or as a field followed by an instance initializer.
- Large Java tables incur a one-time parsing step when initialized. This keeps the generated initializer compact while respecting the JVM's method and constant-string limits; see the [Java Virtual Machine Specification](https://docs.oracle.com/javase/specs/jvms/se21/html/jvms-4.html).

### Feedback and memory use

- User actions have their own identity. A delayed clipboard result cannot replace feedback from a later download or reset, even when the numerical settings have not changed.
- Downloads use `Blob`'s immutable snapshot directly for an ordinary local `ArrayBuffer` view, avoiding one preliminary copy of the complete exported byte array. Shared or foreign backing stores retain a defensive copy.
- Plot caches release their old source arrays when the preview is cleared, including while a plot is hidden or has not yet been sized.
- The waveform transport reuse introduced in 2.0.1 remains in place; it is separate from this release's download-copy reduction.

### Input controls

- Increased slider interaction areas to 32 pixels while keeping the visible tracks compact.
- Common table-length buttons now use the parsed numeric value for their selected state, so equivalent input such as `256.0` correctly highlights `256`.

See [VERIFICATION.md](VERIFICATION.md) for the current automated, compiler and browser verification results and their scope.

## 2.0.1 — November 12, 2026

### Calculation correctness

- Full sine now returns exact values at normalized phase 0, 45, 90 and 135. This prevents floating-point residue at an analytic zero crossing from changing ties-to-even rounding. For four samples in the range 0…253, the result is `126,253,126,0`.
- Immediately neighboring phases retain their original trigonometric evaluation. The correction is confined to Full sine; no global rounding epsilon is applied.

### Calculation and export efficiency

- Export-only changes reuse the generated waveforms and cached extrema. Worker replies omit the four unchanged waveform arrays: **15,999,984 bytes** of redundant array payload at the maximum 999999 samples.
- Equivalent numeric input, such as `4` and `4.0`, reuses the current result. Switching pattern editor tabs while mixing also avoids unnecessary calculation.
- Obsolete pending updates are cancelled, and stale responses cannot replace the current result.

### Input and feedback

- Typing and arrow-key editing use the same decimal grammar. Unsupported input such as `0x10` stays invalid when an arrow key is pressed.
- The phase slider represents phase modulo 180, including negative and multi-cycle inputs. The number field retains the typed value until the slider is operated. Slider keyboard steps are half a phase unit and wrap across the cycle boundary.
- Late clipboard success or failure feedback cannot overwrite feedback for newer table settings.

### Accessibility and narrow layouts

- Input help and accessibility descriptions are clearer, status updates remain available on narrow screens, and labels have improved contrast.
- Removed minimum-width overflow. Value metrics use two columns below 400 CSS pixels, and the plot has more space for its vertical-axis labels.
- Chrome layout checks cover widths of 320, 390, 768 and 840 CSS pixels using a responsive iframe fixture.

### Verification

- **99/99 automated tests passed**; Svelte/TypeScript reports **0 errors and 0 warnings**.
- Production build and static bundle validation passed.
- The original formula references remain covered, and a separate deterministic audit passed 1080 additional mathematical scenarios.
- Real Chrome checks covered corrected sine output, invalid numeric input, phase wrapping, result reuse, a complete 999999-value clipboard export and an exact binary file download.

See [VERIFICATION.md](VERIFICATION.md) for evidence and platform limits. No timing speedup or untested browser support is claimed.

## 2.0.0 — November 12, 2026

- Migrated BounceMe to a static Svelte 5, TypeScript and Vite application with 45 patterns, local worker calculations, mixing, delta output, deterministic noise and ten export formats.
- Added independent formula reference tests and browser checks for preview, clipboard and downloads.
- Converted the interface, generated code identifiers, validation messages, tests and documentation to English.
