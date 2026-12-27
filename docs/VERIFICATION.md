# Web application verification

## Export timing checks

The browser quality run and the three browser comparisons measure worker, validation and elapsed time for each export. A timing difference must reach both 8 ms and 5% of the reference. Each pair uses its own reference time. The difference between the two medians must also reach both limits.

1. Three alternating pairs screen all files. Two pairs must reach the limits. A decimal or hexadecimal group uses per-round sums and must also slow down in a majority of its files. Binary is checked separately.
2. Only candidates incur extra work. For a group, repeat every file in that group. On the same runner, measure up to eight fresh pairs per selected file, switching the starting build each time. Verify the bytes and SHA-256 digests again.
3. Only the fresh pairs can confirm a warning. At least seven must be slower and at least five must reach both limits, including at least two in each order. The median and group checks still apply. To guard against highly variable timings, divide each paired difference by its own threshold. The median of these ratios (`effect`) must reach their scaled median absolute deviation (`spread`, 1.4826 × MAD).

Only a full set of eight pairs can trigger a warning. When there are no group candidates, the runner checks after each pair from the second through the seventh whether all signals for a file have become impossible to confirm. It counts every remaining pair as a material slowdown in its scheduled order. After five pairs, for example, one reference-first pair and two current-first pairs remain. A file with no material increase in the reference-first order can no longer reach two in that order. The runner stops only if every signal for that file is ruled out. Neither the median nor the spread is used to stop early.

For group candidates the runner completes two alternating pairs per file across all element types before checking the per-round sums. Every group member continues while any flagged metric for its group can still qualify. Once all group signals are ruled out, files with unresolved individual signals keep running. The group report uses only the rounds shared by every member. The reader recomputes the same sums and rejects a stop if either a group or an individual warning was still possible. The independent WebKit cross-check always takes all eight pairs.

The report records each early stop and the number of completed pairs for that file in `confirmation.stopped`. Each file uses the corresponding prefix of `confirmation.order`. The report reader rechecks the stopping condition from the raw pairs and rejects premature stops, mismatched lengths and undeclared omissions. The summary counts actual additional pairs and reports the savings in `skippedPairs`.

WebKit makes one extra check for a single elapsed-time warning with conflicting evidence. The initial signal must occur in only one execution order, with no worker or validation signal for that file. During confirmation, validation must independently meet the warning criteria and at least double relative to both the initial current build and the confirmation reference. A confirmed worker slowdown or any other warning rules out this check.

After closing the original pages, the same WebKit runner measures only that file in two fresh browser contexts. This adds eight alternating pairs, recorded in `crossCheck` and included in the reported time and pair count. The original measurements remain in the report. The job issues a notice in place of the warning only when all of the following hold.

- At least three of four downloads in each execution order are as fast as the reference or faster. Total elapsed time does not increase across the eight pairs.
- The current elapsed median is at most the lower of the two reference medians from confirmation and the extra check. If any fresh pair still reaches the slowdown threshold, the median must beat that lower reference by at least half the threshold.
- Worker and validation times each have at most two pairs reaching the threshold. Neither median reaches its slowdown threshold. Validation must also recover relative to the original confirmation reference.

An inconclusive result keeps the warning. There is no further retry. The summary shows both sets of medians and the extra time. Other browsers and normal WebKit runs do no additional browser work.

The browser JSON retains the initial measurements and `exportOrder`. When needed, `confirmation` records the new samples and order. The trend report lists `candidates` and `groupCandidates` alongside confirmed `warnings` and `groupWarnings`. The job summary uses the fresh timings. Historical runs provide context only. Missing or inconsistent confirmation data fails verification. Existing correctness checks, hard performance limits and stall reporting stay in force.

The quality run and the three browser comparisons run on four independent GitHub runners. Each pair stays on one runner and executes sequentially. Every comparison records the SHA-256 digest of each site file. Before deployment the consistency job checks the three manifests against the Node.js 24 quality job's site artifact.

The two Node.js 24 runners share the checks. The Chromium comparison runner executes `npm run verify` (including the regular tests, build and build checks) and `npm run test:exports` before installing Chromium. The quality runner builds and checks the deployment site independently, runs the same tests with coverage enabled and keeps the worker profile, browser checks, screenshots and LCOV report together. Deployment still requires both jobs and the cross-browser consistency check to pass.

The pinned Playwright image downloads during `npm run test:coverage` on the quality runner and during `npm run verify` on the Firefox and WebKit runners. Each runner waits for both tasks and preserves a failed check. Browser startup checks and the native installation fallback still run in the installation step. No image download, compilation or other test runs alongside a performance measurement on the same runner. The standalone release check uses the regular installation path.

The independent Chromium runner first tries the Linux x64 headless shell for Playwright 1.66.1. The setup checks the archive's SHA-256 before extraction and verifies the browser version and a real file download before exporting `PLAYWRIGHT_BROWSERS_PATH`. This setup has a 30-second budget. A different Playwright version, missing host libraries or a setup failure selects the existing container and native installation paths. A failed application test never triggers a retry. The runner still builds its own site and executes the full comparison with both builds in the same browser. When changing Playwright, update the version guard, shell revision, download version and archive digest together.

The quality job looks at up to six earlier successful pushes to `main`. Its checkout includes up to seven commits so the job can check each exact commit's `package.json` before downloading the quality archive. It skips archives for the current version because only earlier versions qualify for historical medians. When a commit or its version is unavailable locally, the job still tries the archive. This lookup never changes the measurements or warnings for the current run.

The job summaries report the number of additional pairs (`confirmationPairs`) and their elapsed time (`confirmationMs`), including setup, cache resets, download spacing and hash checks. A file selected by multiple metrics counts once per round. These durations overlap between jobs. To estimate the delay, subtract each job's confirmation time from its finish time and compare the latest adjusted finish with the actual last finish. Summing all four confirmation times measures their combined runner usage.

For each element type, reset both waveforms between repetitions if any selected download can fit in the 4 MiB export history. If all downloads in both builds exceed that budget, switching formats discards the active file. Every timed export still requires a fresh worker response. The browser report records the number of waveform resets in `confirmation.waveformResets`.

The large exports and rechecks share a 250 ms minimum interval across both pages of each batch. The interval starts at batch entry and restarts only after the preceding download has been read and deleted. The runner checks worker replies and hashes and prepares the next case during this interval. It waits for the remaining time and rechecks the clock before starting the next timed export. Boundary tests start their own interval before preparing each preview. All downloads remain sequential.

The browser log records the reduction in scheduled pauses for each regular batch. Rechecks record it in `confirmation.downloadPauseSavedMs` or `crossCheck.downloadPauseSavedMs`. This measures how much of the original 250 ms pause was covered by other work. It excludes skipped pairs and does not predict the duration of a future run.

## Version 2.0.127 · December 26, 2026

Run `npm run verify` on Node.js 22, 24 and 26. The application and tests use the strict application project. The additional `npm run check:tools` step checks all JavaScript modules in `scripts/` and `verification/` with TypeScript, including null checks. It permits inferred JavaScript parameters and ordinary indexed access. The Playwright window declarations are scoped to this project.

Check that full waveform deliveries cannot carry a patch, at compile time and when receiving malformed data. Keep the full, incremental and cached delivery tests. Compare browser measurements with the verified 2.0.126 ZIP and retain the independent 2.0.113 correctness fixtures.

The site and extracted ZIP use the same size checks. Test the warning at 140 KiB, the inclusive 144 KiB limit and the first byte over it. The original 136 KiB limit still applies to versions 2.0.37 through 2.0.126. The site limit stays at 320 KiB.

The release command must fail before producing notes for a missing, empty or duplicate entry. After publication, compare the tagged changelog and links, download the public ZIP, check its SHA-256 against the build artifact and test the extracted site in Chromium, Firefox and WebKit.

## Version 2.0.126 · December 26, 2026

Run `npm run verify` and `npm run test:exports`. Check all 65,536 signed and unsigned 16-bit patterns against the text formatter in the eight supported hexadecimal formats. The receiver builds its own 512-byte uppercase lookup table. Check odd byte offsets, truncated views, repeated entries, MASM padding and suffixes, C long literals and Java chunk boundaries. Repeat comparisons cover the entire separator and literal. Use two four-byte comparisons for spans of four to eight bytes and check other lengths byte by byte. Include three-byte Java entries and nine- and ten-byte signed entries. Stop at row boundaries and 1,024-sample checkpoints.

In Chromium, check the slice count and active validation time from the same round. At least two of the three runs for each hex format must yield or finish within the initial 5 ms budget. Keep the 50 ms responsiveness limits and the tests for cancellation between blocks.

Run `npm run test:quality`, `npm run benchmark:browsers` and `node verification/check-consistency.mjs`. For offline timing comparisons set `BOUNCEME_EXPORT_ARCHIVE` to the verified 2.0.125 ZIP. Compare the eight Int16 hexadecimal downloads from format selection through reading the file in WebKit, Firefox and both Chromium reports. Inspect worker and validation times separately, then check UInt8, Int32 and decimal controls. Retain the 2.0.113 sizes and SHA-256 digests for correctness.

## Version 2.0.125 · December 26, 2026

Run `npm run verify` and `npm run test:exports`. Check repeated Int16 values in all eight decimal formats, including partial rows, changed values and the boundaries of Java chunks and 1,024-sample validation blocks. For 8- and 16-bit values, two overlapping or adjacent four-byte comparisons cover the complete separator and literal for spans of four through eight bytes. The first entry in a row, all other lengths and all Int32 values use the ordinary parser. Truncate the input at each byte and mutate the separator, sign and digits in a nonzero-offset view.

Run `npm run test:quality`, `npm run benchmark:browsers` and `node verification/check-consistency.mjs`. For offline comparisons point `BOUNCEME_EXPORT_ARCHIVE` at the verified 2.0.124 ZIP. Compare elapsed time from format selection through reading the download, then inspect worker and validation times for each decimal width. Check Firefox, WebKit and both Chromium reports. Keep the original 2.0.113 sizes and digests for correctness.

## Version 2.0.124 · December 26, 2026

Test Int16 followed by Int32 and the reverse order in separate WebKit workers. Only 32-bit memory directives reach the general decimal writer. Check ACME, DASM and MASM against the reference as well as signed CSV, C and Kick Assembler literals.

Run `npm run verify` and `npm run test:exports`. Compare all 65,536 bit patterns for both Int16 and UInt16 against the independent formatter in every text format. Exercise short CSV prefixes, interrupted runs and repeated changes of element width in one encoder. The first large 16-bit decimal file in each worker now allocates the same two 98,304-entry tables (768 KiB combined) in every engine, including WebKit. The receiver still verifies the output independently.

Run `npm run test:quality`, `npm run benchmark:browsers` and `node verification/check-consistency.mjs`. For offline timing comparisons set `BOUNCEME_EXPORT_ARCHIVE` to the verified 2.0.123 ZIP. Inspect worker, validation and complete download times separately for all eight Int16 decimal formats in WebKit, Firefox and both Chromium reports. Check the other element widths and keep the original 2.0.113 sizes and digests for correctness.

## Version 2.0.123 · December 26, 2026

Run `npm run verify` and `npm run test:exports`. Compare every signed and unsigned 16-bit value to the independent formatter across all eight text formats. Workers with a Chrome or Firefox user-agent token allocate two 98,304-entry tables (768 KiB combined) on their first large 16-bit decimal export. WebKit and unknown clients keep the general writer. Check short CSV prefixes, repeated rows, alternating values, truncated files and every byte substitution in representative four- and five-digit numbers.

Run `npm run test:quality`, `npm run benchmark:browsers` and `node verification/check-consistency.mjs`. Set `BOUNCEME_EXPORT_ARCHIVE` to the verified 2.0.122 ZIP for an offline comparison. In both Chromium reports, compare the elapsed time for complete Int16 decimal downloads, then inspect worker and validation times separately. Each report measures three rounds per version. Compare the same eight files in Firefox and WebKit. Keep the original 2.0.113 sizes and digests for correctness.

## Version 2.0.122 · December 25, 2026

Run `npm run verify` and `npm run test:exports`. Check the packed decimal writer against the independent formatter for the complete signed and unsigned 16-bit domain, 32-bit extremes and groups with interior zeroes. A three-digit group right at the start of a CSV must fit the exact output buffer. The two fixed tables use 105,536 bytes per module instance.

Run `npm run benchmark:browsers` followed by `node verification/check-consistency.mjs`. For offline runs, set `BOUNCEME_EXPORT_ARCHIVE` to the published 2.0.121 ZIP. Compare worker and complete download times in `totals.decimal` for the eight Int16 and eight Int32 files per engine. Inspect the nine UInt8 controls, per-format samples and warning groups. The independent 2.0.113 digests remain the correctness baseline.

## Version 2.0.121 · December 25, 2026

Check repeated rows of 16, 512 and 4,096 values against the independent formatter. Include a distinct header, changes at either edge of a row and partial tails. The writer compares each value before copying a complete row. The first row is always written separately.

Run `npm run verify` and `npm run test:exports`. The decimal tests exercise the start of the exact-size CSV buffer, every byte literal, signed extremes, interior zeroes and incomplete rows. The independent string formatter and the receiving byte validator remain separate from the packed digit table. The timing report splits the decimal totals into nine UInt8 files, eight Int16 files and eight Int32 files.

Run `npm run benchmark:browsers` followed by `node verification/check-consistency.mjs`. For offline runs, set `BOUNCEME_EXPORT_ARCHIVE` to the original 2.0.120 ZIP. The browser comparison uses this archive for timing and keeps the file sizes and digests in `verification/browser-digests-2.0.113.json` for correctness. Inspect `totals.decimal` in each comparison report. Compare worker time, validation and complete downloads separately across 25 decimal cases at 999,999 values. Check the per-format samples and warning groups as well as the totals. Each pair alternates execution order on the same runner.

## Version 2.0.120 · December 25, 2026

Run `npm run test:browsers` on the production build. With the clipboard destination replaced, hold a text-only write at 8,193 values and a ClipboardItem write at 8,194. Download the same file while the write is pending, compare its contents and require a single full worker request. Check that the download message survives late denial and approval. The published ZIP runs the same checks without touching the system clipboard. Run `npm test` for additional cases covering edits during preparation, duplicate clicks and recovery.

## Version 2.0.119 · December 25, 2026

Exercise independent matching and conflicting preview buffers, midpoint ties, full-level extrema, fractional gains and interrupted or rejected updates. Check all 255 incorrect bytes at each position of an eight-digit hexadecimal literal. Compare both builds in each browser against verification/browser-digests-2.0.113.json. That file records the outputs of the original 2.0.113 archive, verified against all three engines in the 2.0.118 run. Run npm run benchmark:browsers followed by node verification/check-consistency.mjs. Inspect the peak task times and the number of cases crossing 50 ms once or repeatedly. For offline quality checks, pass the 2.0.27 visual baseline as the first positional argument and set BOUNCEME_EXPORT_ARCHIVE to the original 2.0.113 ZIP. GitHub also compares Chromium with the previous release.

## Version 2.0.118 · December 25, 2026

Use npm run profile:worker to sample the same worker functions used by the browser. Ensure all 50 signed file hashes match the archived reference. Exercise odd byte offsets, partial rows and Int32 extrema in both bases. Compare the production ZIP with v2.0.113 across three browsers, 51 large exports, 22 preview boundary downloads and seven mixer modes.

## Version 2.0.117 · December 25, 2026

Measure C, CSV, Java and MASM at 8,191, 8,192, 8,193, 32,768 and 65,536 values, plus Java at 4,096 and 4,097. Require a complete file through 8,192 and one export-only response with no waveform transfer above the limit. Check file sizes, SHA-256, three timing samples and all engines. The Chromium quality run still measures the preceding release separately.

## Version 2.0.116 · December 25, 2026

Compare the number of validation steps before and after consuming a matching preview for C, CSV, Java and MASM in both bases. Exercise changed text, format, base, type and waveform, cancellation and damaged bytes at the beginning, middle and end. Confirm that each full file remains interruptible and completely validated.

## Version 2.0.115 · December 25, 2026

Test repeated increases from 162 to 170.1 ms, 164 to 172.2 ms, the 8 ms floor, and observations one nanosecond either side. Require the same behavior for grouped files and reject unsafe timer values.

## Version 2.0.114 · December 25, 2026

Exercise invalid limits in both text and binary mode. Check one value, partial and exact counts, oversized safe limits, omitted limits and 32-bit binary previews across the byte boundary.

## Version 2.0.113 · December 25, 2026

Run npm run benchmark:browsers and then node verification/check-consistency.mjs. Use three completed reports for this version and the same pinned v2.0.108 archive. Reject missing engines, incomplete reports, mixed versions, changed fixtures and mismatched hashes or file sizes, including differences hidden by a matching engine-specific baseline. Compare performance within each runner. Check that the hexadecimal loop preserves C suffixes, assembler padding and byte-exact results for all three widths. Check that the tag reuses the successful main archive.

## Version 2.0.112 · December 24, 2026

Compare both CSV formats with independently constructed strings at 12,289 signed values. Check separators at the 1,024-value validation, 4,096-value row and 8,192-value preview boundaries. Reject whitespace substitutions, trailing commas, missing newlines and repeated newlines. Keep all 50 archived signed export digests unchanged.

## Version 2.0.111 · December 24, 2026

Exercise signed limits, the unsigned 32-bit maximum and extra digits around row and 1,024-value block boundaries. Confirm that nonzero digits increase the accumulator until it reaches or exceeds the expected magnitude within ten digits. Require the exact delimiter or end of file even after a matching prefix.

## Version 2.0.110 · December 24, 2026

Check three alternating rounds per table width. Unsigned and Int32 batches start with the previous build. Int16 starts with the current build. Both pages process every format before repeating a measurement. Compare all 51 files and seven mixer modes, check page errors, and stop on incomplete rounds.

## Version 2.0.109 · December 24, 2026

Sum the worker, validation and download times for each paired round separately by number base. Flag increases of at least 8 ms and 5% in both the median and most paired rounds only when most files also have higher medians and take longer in most rounds. Exclude binary files from both groups. Exercise outliers and mismatched sample lengths.

## Version 2.0.108 · December 24, 2026

Use npm run benchmark:browsers after building. Each browser runs both builds on the same host. The Node 22, 24 and 26 verification jobs run Firefox, Chromium and WebKit respectively. Each browser records three rounds for 51 downloads per build and verifies file sizes, SHA-256 digests and mixer hashes. The measurements include active validation time for both scheduler.yield and the timer fallback. Compare times within one browser and runner. The existing Chromium quality gates against the preceding release still apply.

## Version 2.0.107 · December 24, 2026

Check signed limits, unsigned directives, C macros, MASM padding and Java chunk boundaries using bytes from the text API. Mutate tokens in the final rows and truncate each file within selected tokens. Recheck all supported formats across multiple validation steps.

## Version 2.0.106 · December 24, 2026

Compare every unsigned 16-bit word from the worker against independently formatted CSV and MASM files. Exercise all supported widths and formats at row boundaries, compiler fixtures, the 50 archived file hashes and the 51 browser comparisons.

## Version 2.0.105 · December 24, 2026

Compare worker, active validation and end-to-end times separately for each of the 51 downloads. A warning requires both a median increase of at least 5% and 8 ms and a majority of paired rounds exceeding that threshold. Use file size and SHA-256 to filter history. Expired artifacts may reduce historical coverage. Test noisy samples, invalid data and damaged file references.

## Version 2.0.104 · December 24, 2026

Reuse a single Int32Array, replace 0 with 300 and check both automatic UInt16 output and rejection of UInt8. Check changes of sign, a changed sample beyond the preview limit and a detached buffer. Re-run the worker download comparisons.

## Version 2.0.103 · December 24, 2026

Compare every four-digit combination with native decimal formatting, including pairs with interior zeroes. Test signed extrema, corrupted headers, line breaks, incomplete rows, trailing bytes and the Java chunk boundary. Re-run the compiler audits and 50 complete file comparisons. Compare all 51 browser download cases with the preceding release and measure the signed exports against 2.0.98.

## Version 2.0.102 · December 24, 2026

Compare full and partial rows for every supported assembler width using an independent unsigned conversion. Reject damaged headers, values and final line endings. Require exact buffer capacity and no intermediate TextEncoder calls for large decimal directives. Verify the 50 complete reference files and all 51 browser download cases.

## Version 2.0.101 · December 24, 2026

Run npm run test:exports with GCC, G++, Node and a JDK. The application worker transfers 8,209 square-wave samples to a Node thread adapter. Compiler fixtures also cover inputs outside the UI range. Recreate export-digests-2.0.98.json by copying verification/benchmark-exports.mjs into a clean v2.0.98 tree and running node --import tsx verification/benchmark-exports.mjs --print. Check all 50 SHA-256 digests with --check. Browser measurements use the previous published build on the same runner.

## Version 2.0.100 · December 24, 2026

Compare existing file fixtures, previews, complete worker downloads and checks at each row boundary. Exercise Java declarations at 4,096 and 4,097 values, signed minima and all assembler widths. Check all 35 browser variants against 2.0.99.

## Version 2.0.99 · December 24, 2026

Check both export paths at 8,191, 8,192, 8,193 and 65,537 samples. Verify transferred bytes and retained text, and compare the uncompressed production scripts with the 138,352 bytes in 2.0.98. Keep the 136 KiB ceiling.

## Version 2.0.98 · December 24, 2026

Regenerate the sample archive in a clean temporary copy of commit 096ef372f86aee2817b87dc0cf3973ddbd703ddb. Copy verification/mixer-reference.mjs, mixer-samples.mjs and mixer-reference-2.0.83.json into its verification directory, then run node --import tsx verification/mixer-reference.mjs --capture using the installed tsx loader. Capture refuses to overwrite an existing archive and requires all 45 original fingerprints to match. Compare the decompressed bytes with mixer-samples-2.0.83.br. Inject a changed preview, anchor, absolute value, delta and exported value to check diagnostics.

Run the browser comparison on both builds with 999,999 values, signed ranges of ±30,000 and ±999,999, and three downloads per setting. The validation time sums active slices and excludes scheduler waits. The comparison retains the existing 50 ms limit on the median longest task and applies the same relative regression budget to validation, encoding and download time.

## Version 2.0.97 · December 24, 2026

Compare raw worker downloads with the text API across all supported element widths, including 8,703, 8,704 and 8,705 entries. Test all 65,536 hex words and high unsigned bits. Check truncation, appended bytes and changed data across multiple validation steps. Re-run the signed benchmarks and compare all 16 digests with 2.0.95.

## Version 2.0.96 · December 24, 2026

Check every single-byte mutation and truncation of signed boundary fixtures and late corruption of a 16,387-value download. Compare SHA-256 digests with 2.0.95 across signed Int16 and Int32 benchmarks. Keep text previews on the existing formatter.

## Version 2.0.95 · December 24, 2026

Run npm run benchmark:exports with Node 24. Each of the 16 cases warms up twice and reports the median of five measurements over 999,999 mixed values. The test reuses a validated waveform and excludes hashing, browser scheduling and disk I/O. Compare byte counts and hashes before interpreting timings.

## Version 2.0.94 · December 24, 2026

Run TypeScript with noUncheckedIndexedAccess, Svelte diagnostics, release fixtures, accessible number controls and the complete waveform suite. Verify that missing array elements are handled without suppressing the new diagnostics.

## Version 2.0.93 · December 24, 2026

Validate the workflows with actionlint. Test concurrent pushes, mismatched versions, failed runs, missing or expired archives and repository or commit mismatches. For this release, check the successful main matrix, the tag lookup and the published ZIP against the original main artifact digest. Confirm the full release check runs on the downloaded ZIP.

## Version 2.0.92 · December 24, 2026

Recreate the 45 SHA-256 fingerprints using the archived 096ef372f86aee2817b87dc0cf3973ddbd703ddb source and compare them with the committed reference. Replay both channel orders, both delta settings, seven modes and eleven transitions per combination on Node 22, 24 and 26.

## Version 2.0.91 · December 24, 2026

Combine an inactive channel edit with delta on and off, release the cached mixer, restore the active level and reject an invalid edit. Verify array identities, independent sample values and preservation of the previously published generation. Keep the existing browser memory and crossfade endpoint checks.

## Version 2.0.90 · December 24, 2026

Profile seven measured batches of 8,192 identity calculations after warm-up over 2,048 mixed, unmixed, noisy and equivalent settings. Compare the equality partitions of all four keys with 2.0.89. The local median CPU time fell from 203 to 125 ms per batch, and the mean combined length from 1,155 to 445 characters. Timings are machine-specific. Test each effective pattern field, property order, routing, silent inputs and bounds.

## Version 2.0.89 · December 24, 2026

At 999,999 samples, compare request keys and output keys for Add and Subtract with B muted. Require one retained generation and zero additional transferred bytes for absolute and delta output. Test the sign after restoring B and with only A muted.

## Version 2.0.88 · December 24, 2026

In Chromium, compare the median of three warm level changes with B active and muted. The muted median must stay below half the active median plus 15 ms, rounded and capped at 350 ms. Require at least 7 MiB freed, storage restored within 1 MiB and byte-identical output after unmuting. Check all 999,999 signed Int32 values of the muted mix and equal subtraction, including four paired level changes.

## Version 2.0.87 · December 24, 2026

Check the calculation plan across UI requests, worker normalization and cache transitions. Cover selected channels, equivalent mixer modes, midpoint results, extrema and regular arithmetic. Compare all patterns and mixer modes with the 2.0.83 implementation at fractional levels, endpoints, muted channels, channel swaps and delta transitions.

## Version 2.0.86 · December 24, 2026

Mute either channel before and after warming the mixer, check its raw cache is absent and compare its restored output with a fresh calculation. Check the full silent preview at 999,999 samples with only three raw samples on the active side. Keep the existing crossfade stop and shutdown memory checks.

## Version 2.0.85 · December 23, 2026

Exercise both channel orders in all seven modes, fractional levels and reduced crossfade endpoints. Compare the output with a short independent period, the silent preview with a direct selection and the restored calculation with uncached generation.

## Version 2.0.84 · December 23, 2026

Test cycle aliases, identical seeded noise, changing envelopes, fractional gains and signed half-integer centers. Check the pending request key, buffer transfers and delta anchor against independent generation, then separate the channels by gain and seed.

## Version 2.0.83 · December 23, 2026

Use the Chromium quality run to hold a preview through the two-second deadline. Check one restart and two requests, then deliver the stale response and compare the file with a direct channel B export. In a separate worker, check a single 3,999,996-byte array, post-GC growth within 1 MiB of that size, four equivalent mode changes without a new request and an independent 999,999-value channel A download. Verify that superseding a retry leaves a later full export alone.

## Version 2.0.82 · December 23, 2026

Exercise a pending request and a ready export while changing equivalent mixer controls. Verify one generation identifier for all matching selections and one 3,999,996-byte waveform across real buffer transfers. Confirm that delta, an effective gain change and a split into different inputs still update the result.

## Version 2.0.81 · December 23, 2026

Compare the worker path against the independent public generator for every pattern with matching cycle aliases, both delta settings, seeded noise and changing envelopes. Check the selected buffer, absent raw caches, graded levels and transitions to different inputs. Keep public arrays independent.

## Version 2.0.80 · December 23, 2026

Exercise the queue with a controlled clock outside Svelte. Replace an active job by typing, queue two edits and finish the cancelled job out of order. Check that clearing during debounce or while waiting sends no work. Repeat the Svelte integration suite and the five browser drag cases.

## Version 2.0.79 · December 23, 2026

Hold an in-flight slider preview, supersede it twice and advance a controlled clock to the original two-second deadline. Check the replacement worker receives only the last position, stale deliveries cannot enable export and no delayed retries appear. Retain the normal retry and fast drag checks.

## Version 2.0.78 · December 23, 2026

Run the slider queue checks in the Chromium quality job. Check worker creation and termination, pending actions and the final signed Int32 download. Compare three warm fractional mixer timings with and without a short joint period. The periodic median must stay below half of the full median plus 15 ms, rounded and capped at 350 ms. Check that shortening each input period independently releases at least 7 MiB of worker backing storage. Retain the previous visual, export, memory and release checks.

## Version 2.0.77 · December 23, 2026

For 999,999 values and input periods of three and nine, assert 96 bytes of raw samples and four bytes of packed signs, excluding previews and object overhead. Check both channel orders against uncached generation for all seven modes with an evolving or noisy partner, including non-aligned sign boundaries and fractional levels.

## Version 2.0.76 · December 23, 2026

Compare joint periods of three and five samples against the original catalogue across all seven modes, at full and fractional gain. Check all delta seams, constant inputs, evolving envelopes, noise and transitions to a longer period with one unchanged channel. Compare public and cached generations to the 2.0.73 source archive.

## Version 2.0.75 · December 23, 2026

Use a controlled worker for 25 edits with an unfinished reply. Verify one initial and one final slider request, a single worker, reuse of transferred channels and byte equality against a fresh calculation. Exercise late errors, invalidation, typed edits and unmounting while a replacement waits.

## Version 2.0.74 · December 23, 2026

Inspect the Vite source map, compare the combined bytes of all uncompressed scripts against 2.0.73 and keep the 136 KiB ceiling. Verify the four catalogues in order, repeated mounts, presets, keyboard controls, all mixer choices and the existing desktop and mobile screenshots.

## Version 2.0.73 · December 23, 2026

The Chromium quality job records worker medians and control timings under `fastPaths` in `coverage/browser.json`. It checks deferred export and single-array transfers, 20 rapid edits at each table size, both export controls, hidden statistics, retained canvas pixels, the completed redraw and clearing after invalid input. A final crossfade to B must reproduce all 999,999 values from the standalone B download. See the [timing limits](../README.md).

## Version 2.0.72 · December 23, 2026

Exercise the real chart component with recorded drawing commands. Verify that pending edits retain the last bitmap without an empty redraw, resizing reuses the correct samples, a new result replaces them and an invalid or failed request releases them. Check that the retained image cannot supply export data or current statistics.

## Version 2.0.71 · December 23, 2026

Exercise both sides of each size threshold, full crossfade stops, both gains and pattern controls. With controlled timers, compare a slider and its typed counterpart, then coalesce 30 successive edits into one worker request and verify that the final level reaches the export.

## Version 2.0.70 · December 23, 2026

Compare the optimized previews with sequential sampling of every index for all 45 patterns, covering coprime counts, uneven repetition counts, large or zero phase counts, subnormal shifts, muted and noisy channels. Check all 999,999 absolute and delta samples of a three-sample period.

## Version 2.0.69 · December 23, 2026

Compare both extrema against independently generated channel previews across all 45 patterns, with signed bounds, noise, inversion and changing amplitudes. Check absolute and delta samples, independent public buffers and transitions to fractional levels and back, including identical channels.

## Version 2.0.68 · December 23, 2026

Measure backing storage after garbage collection separately from timed trials. Require at least 15 MiB released at each mixer stop and at most 2 MiB growth over the idle baseline. Allow one active C file plus 4 MiB overhead and require its release after an audible edit. Check the four maximum-size plot indexes before drawing and compare complete binary outputs across both delta switches.

## Version 2.0.67 · December 23, 2026

Test cache hits against matching and stale generations, cancellation, invalidation and the debounce for a pending export. Check integer grouping, one-decimal displays, precise input limits and chart-only recovery. Compare the rendered labels at both visual reference widths.

## Version 2.0.66 · December 23, 2026

Exercise a hexadecimal C export above the history budget. Require the exact same bytes with the new channel preview, reject chart-only recovery data, replaced arrays, changed number bases and audible gain edits, and confirm the oversized file never enters history.

## Version 2.0.65 · December 23, 2026

Check all four indexes, including the initially hidden absolute mix, after validation. Reject incomplete deliveries and test a round trip from delta to absolute and back. The additional index costs at most 62,496 bytes for 999,999 values and is shared by all plot resolutions.

## Version 2.0.64 · December 23, 2026

Switch the mixer off at both crossfade endpoints with the corresponding channel selected. Verify that the worker receives a cache release, produces no additional calculation reply and can still reuse the current waveform.

## Version 2.0.63 · December 22, 2026

Gate the median of three trials per scenario. The longest active step including UI work must stay below 50 ms. From reply receipt through two animation frames, the limits are 200 ms at normal speed and 400 ms at fourfold throttling. Test the boundaries and incomplete measurements. Compare the new single-point, flat negative, maximum-size mix and resized square-wave delta states against the same fixed v2.0.27 reference and check canvas dimensions.

## Version 2.0.62 · December 22, 2026

Test coordinates without a browser for compact and main plots, the full signed delta span, collapsed bounds, empty data, single points and constant signals. Replay the drawing-command tests with and without forced bitmap resets and compare the application with the fixed visual reference.

## Version 2.0.61 · December 22, 2026

Simulate twenty overlapping window and observer notifications, unchanged sizes, hidden source replacements and unmounting before paint. Require one final resize and no orphaned callbacks. Exercise eviction and reuse across mounted plots, including views with identical contents.

## Version 2.0.60 · December 22, 2026

Interrupt validation mid-scan and reject a malformed preview after scanning. Neither may publish partial indexes. Check every indexed block against its original samples, reject corruption on both sides of 128- and 16,384-value boundaries and reuse all three plotted indexes on a full download.

## Version 2.0.59 · December 22, 2026

Compare every bucket and the global range against a full scan at nine resolutions for eight table sizes up to 999,999 values. Include signed 32-bit spikes, partial blocks, overlapping views and the 62,496-byte index limit at maximum length.

## Version 2.0.58 · December 22, 2026

Chromium runs three fresh 999,999-value previews and full binary downloads at each CPU setting. Each variant must keep the median longest validation step under 50 ms, preserve the SHA-256 digest and avoid redundant waveform transfers. The report also includes the longest step with queued UI work. A separate 12 MB hexadecimal C export checks four native clipboard items and one text fallback against the complete download. Only the fallback may decode the full source. Clipboard timings measure preparation up to the item becoming available, excluding the operating system and permission prompts.

## Version 2.0.57 · December 22, 2026

Protocol tests compare the field list with an actual generated table and remove each array in turn. They reject invalid generation IDs and conflicting patch references, then accept the correct patch against the same prior state. The browser audit checks transferred byte counts, complete files and waveform hashes against the preceding release.

## Version 2.0.56 · December 22, 2026

The export action tests exercise real engine results with in-memory browser APIs. They check exact source, filenames, cleanup, failure messages and successful retry, including out-of-order permission decisions and late worker failures. The tests never access the system clipboard.

## Version 2.0.55 · December 22, 2026

The receiver checks its existing 5 ms time budget between blocks of 16,384 samples. Tests cover mutations on both sides of a block boundary, the final partial block, cached waveforms, all three binary widths and cancellation during preview validation.

## Version 2.0.54 · December 22, 2026

Clipboard mocks verify that the browser receives the write during the original click, consumes only the requested byte range and never reads the lazy text getter on the byte path. A separate test checks the text fallback and unavailable clipboard handling.

## Version 2.0.53 · December 22, 2026

The Chromium audit compares three complete downloads per format and base with the previous release, checks SHA-256 equality, and gates the median longest validation task at 50 ms. Five alternating cycles of uncached C hex and cached binary downloads must yield nine cache hits and stay within the existing 8 MiB retained-growth limit per thread after garbage collection. Thirty bursts of 100 rapid inputs check preview contents, invalidation and recovery.

## Version 2.0.52 · December 22, 2026

The page mounts the interactive workbench before the native details element. The browser audit opens and closes the guide and compares twelve desktop and mobile captures. The size report includes every JavaScript file from the downloaded reference site and the current build, including the worker and shared code.

## Version 2.0.51 · December 22, 2026

Request tests distinguish the displayed channels from the effective output. History tests require current generation data, reject stale previews and retain the two-entry and 4 MiB limits. A browser test downloads 999,999 values twice across a muted phase edit and checks byte equality, one preview transfer and no second full export.

## Version 2.0.50 · December 22, 2026

The transfer tests exercise 8-, 16- and 32-bit files at the 256-byte boundary, one element beyond it and up to 999,999 values. They alter the first and last displayed bytes and metadata without changing string length. Browser recovery covers a truncated file and a corrupted deferred preview, followed by a fresh worker and successful download.

## Version 2.0.49 · December 22, 2026

A controlled worker test supersedes a paused validation and sends a duplicate reply. The existing corruption cases exercise the same validation iterator to completion. The browser audit measures synchronous receipt separately from end-to-end downloads and requires the median initial task to stay below 50 ms for each large source format.

## Version 2.0.48 · December 22, 2026

ESLint checks every application TypeScript and Svelte file during npm run verify on Node.js 22, 24 and 26. The existing 136 KiB limit includes every JavaScript file before compression. Build and ZIP checks report remaining bytes. Regression tests exercise short, deferred and complete outputs for every dialect, number base and supported width.

## Version 2.0.47 · December 22, 2026

Check selected channels, constant tables, zero levels, independent rounding and all seven mixing modes against the existing reference vectors. Rerun the worker delivery sequences with shared and distinct channel buffers. The pure generator continues to return independent arrays.

## Version 2.0.46 · December 22, 2026

At 999,999 values, identical unblended channels without delta transfer a single 3,999,996-byte table. Tests merge and split seeded previews in both directions, reject stale references, verify independent public arrays and exercise the binary history just above its 256-byte preview limit.

## Version 2.0.45 · December 22, 2026

The browser changes the phase of a muted channel with delta enabled. Only its 3,999,996-byte preview may cross the worker boundary. Structured-clone tests verify restored levels against fresh samples. A new range, length or audible channel still invalidates the output.

## Version 2.0.44 · December 22, 2026

Exercise the 8,192-value boundary, 999,999-value CSV files, decimal and hexadecimal exports, altered previews and damaged rows. The receiver checks the exact contents using the full table’s selected width. Long Java programs and other previews have their own closing syntax.

## Version 2.0.43 · December 22, 2026

The browser jobs run on Ubuntu 24.04 with a 20-minute limit. Setup first checks the Playwright package version, pulls the matching image pinned by digest and launches each browser once. If setup is unavailable, the job uses the native installation from 2.0.38. The browser test commands run once, and assertion failures fail the workflow.

Historical checks use the requested release version. Versions 2.0.9 through 2.0.36 have a separate page and worker with a 144 KiB JavaScript limit. From 2.0.37 the shared module and 136 KiB limit are required. The browser suite tests features from their introduction, including the mixer in 2.0.23, export recovery in 2.0.24, decimal mixing in 2.0.29 and independent channel rounding in 2.0.34. Version 2.0.9 keeps its handwritten notes and original ZIP digest. Version 2.0.10 also checks its release-specific changelog and embedded checksum. No archived release is modified.

## Version 2.0.42 · December 22, 2026

A single session switches repeatedly between mixer modes, endpoints, muted levels, identical and separate channels, delta, seeded noise, phase aliases, formats and table lengths. Each edit passes a preview and a complete result through structured cloning with transferable buffers. The receiving side validates every delivery against a fresh table and the corresponding export.

## Version 2.0.41 · December 22, 2026

The browser exercises a zero multiplier, both gains at zero and changes to the mode and crossfade position with zero levels. The worker request count must remain unchanged. Unit tests cover signed output ranges, ties to even, independent preview changes, delta anchors and restoring a nonzero mix.

## Version 2.0.40 · December 22, 2026

The worker validates the complete table before choosing the element type. For a binary file larger than 256 bytes it renders the hex prefix and sends no file buffer contents during preview. Tests cover 8-, 16- and 32-bit files below, at and above the cutoff, little-endian output, and a range violation beyond the visible prefix. The browser comparison checks both preview transfers and the full download.

## Version 2.0.39 · December 22, 2026

After moving away from either full-level crossfade stop, Chromium must receive a single 3,999,996-byte waveform for 999,999 samples with delta off. Warm sources keep their unrounded values, while a cold mix can reuse existing chart arrays. A change to either input invalidates that source independently.

## Version 2.0.38 · December 22, 2026

The GitHub jobs allow six minutes for the Ubuntu dependencies and run that installation only once. The browser downloads have two attempts of up to three minutes each. This prevents a second package manager from contending with the first on slow mirrors. Both jobs have a 15-minute limit. A failed browser assertion still fails the job.

`tests/mixer-catalog.test.ts` covers all 2,025 ordered input pairs, including each pattern paired with itself. For every pair it checks seven modes at 32 points, giving 14,175 cases and 453,600 sample positions. It uses the archived raw samples in `tests/reference/pattern-reference.json` and the independently calculated bounds in `extrema-reference.json`. The oracle computes normalized amplitudes, inversion, gain, mixing and clipping separately from the generator.

The test uses different phase sequences, fractional envelopes and gains, 37.1% crossfade and an output interval of −743 to 1,267. Every case checks fresh and cached results, the first absolute value, signed deltas and their little-endian 32-bit binary encoding. The floating reference fails if a case is too close to a rounding boundary. The separate integer tests cover exact halfway values. The matrix covers the catalog for this deterministic configuration. Other tests cover noise, control extremes and larger tables.

## Version 2.0.37 · December 22, 2026

The page and its module worker now import a shared file from the same directory. The generator and file encoders stay in the worker bundle. The local production build contains 135,071 bytes of JavaScript across three files, down from 147,376 bytes across two files in 2.0.36. The comparison uses uncompressed sizes. Each JavaScript context still evaluates its own imports.

`scripts/check-build.mjs` parses the modules with Vite, resolves imports and re-exports within the site, and checks that the page links to the worker and both use the same local dependency. These checks run again on the extracted release. The browser checks serve the site below a path prefix to exercise relative URLs.

## Version 2.0.36 · December 22, 2026

At 999,999 samples the two unrounded Float64 sources with exact rounding information occupy 16,499,984 bytes, down from 17,999,982 bytes. Each four-sample group takes one byte for the signs. An identical pair shares one source (8,249,992 bytes), including its noise sequence. These figures exclude chart previews, output arrays and runtime overhead.

The tests merge and separate the inputs in either order, including seeded noise and equivalent phase counts. They compare the worker delivery with an independent fresh generation through all seven modes. A full-level crossfade stop selects an existing preview, which requires no waveform transfer when both previews are already available and delta is off.

## Version 2.0.35 · December 22, 2026

Chromium switches between Average and 50% Crossfade in both directions. It also moves the B level at the A endpoint and the A level at the B endpoint. These four edits must produce zero worker requests. A separate 999,999-sample test checks the transfer list and compares subsequent balance changes with a fresh calculation.

## Version 2.0.34 · December 22, 2026

The browser checks mix two full sines between −100 and 100. A starts at phase 45 with a constant 9% envelope and a 50% level. For Maximum with B at phase 125 the first CSV value must be 4. For Minimum with A inverted and B at phase 35 it must be −4. Both are halfway cases. The unit tests swap the channels and cover adjacent gains and delta mode.

## Version 2.0.33 · December 22, 2026

The Chromium comparison now exercises all seven mixer modes at 999,999 values. Each mode changes Level A to 51.3%, 33.7% and 80.4% with Level B at 70.7%. Crossfade uses 36.3% B. Each change must transfer only one output array and a bounded CSV preview. The median worker time and time from slider input to observing Ready must each stay within twice the reference median plus 150 ms. After the third edit, the test hashes the entire output array outside the timed interval. All seven hashes must match the preceding release.

An independent integer reference checks 64 combinations per mode, each with nine samples. The 4,032 sample positions cover varying decimal envelopes, gains, balance, clipping, signed offsets and delta reconstruction. The suite compares fresh generation, cached absolute values and little-endian binary output.

In a separate memory exercise, the page enables the mixer, switches mode, moves the crossfade control, edits one phase and restores the original settings. Chromium samples the renderer and the worker during the exercise, pausing 25 ms between consecutive reads. The peak is the highest observed V8 heap plus backing storage in each target. Shorter spikes and memory outside those targets may be missed. The budget is 256 MiB per target, 32 MiB of additional worker memory while mixing and 8 MiB of growth per target after switching back. Only retained-memory measurements force collection. See `mixer`, `comparison` and `mixerMemory` in `coverage/browser.json`.

This version limited Playwright setup to two attempts of three minutes each. Version 2.0.38 separates the system dependencies from that retry.

## Version 2.0.32 · December 22, 2026

The generator and the worker validate original values in `core/settings.ts`. The user interface shares the generator limits. `generation-identity.ts` defines equivalent settings and the arrays that must change on an edit. `generation-cache.ts` owns the current samples, while `engine-task.ts` coordinates exports and preview reuse. Tests check field-order independence, failed edits, transitions between cached and fresh data and byte equality of the exported formats.

## Version 2.0.31 · December 22, 2026

For 999,999 values, a local Node comparison replayed the same worker replies against v2.0.30 and v2.0.31. After five warm-ups, eleven alternating measurements gave the following medians for the receiver's validation and result reconstruction. They exclude worker computation, transport and painting.

| Reply | v2.0.30 | v2.0.31 |
| --- | ---: | ---: |
| First absolute table | 43.04 ms | 16.85 ms |
| Delta on | 51.95 ms | 30.60 ms |
| Delta off | 40.42 ms | 0.04 ms |

Only immutable buffers from the preceding validated delivery can carry their extrema forward. The bounds are checked against the new request. Replacement arrays, including unexpected replacements during a delta edit, are scanned. The chart cache uses weak keys and retains at most three resolutions per source. Tests exercise replacement arrays, extreme values near either end of a chart and eviction during resizing.

## Version 2.0.30 · December 22, 2026

With the two default waves, 999,999 values and mixing enabled, a local headless Edge comparison changed the crossfade from 30% through 35%. After the first change, the median of the next five edits fell from 1,247 ms to 133 ms of worker computation and from 1,881 ms to 331 ms from input to Ready. These measurements compare successive local builds of v2.0.29 and v2.0.30 on one machine. Other devices and workloads will differ.

The worker holds two unrounded Float64 inputs and one optional Int8 sign array per input while mixing. At maximum length these add at most 17,999,982 bytes (17.17 MiB) to the live cache. The existing previews are shared. The cache holds one pair and releases replaced inputs for garbage collection. It is never sent to the page. Tests compare all 45 patterns and seven modes with fresh calculations after level, phase, polarity, range and length edits.

## Version 2.0.29 · December 22, 2026

The independent integer reference covers all seven modes with decimal gains, asymmetric bounds, clipping and positive and negative ties. The browser suite verifies both Average and 50% Crossfade at levels 2.2% and 5.2% with opposite square waves in the range −100 to 100. In both modes the four preview values and CSV must read `-2,-2,2,2`.

## Version 2.0.28 · December 21, 2026

The Node.js 24 job saves the LCOV report, `browser.json` and screenshot pairs as **BounceMe-Quality**. The report identifies the two reference builds and their SHA-256 digests. Measurements and screenshots stay outside the release ZIP.

| Check | What must pass before publication |
| --- | --- |
| Visual comparison | The full page matches v2.0.27 at 1440 × 1000 and 375 × 812 for the initial screen, square-wave CSV, crossfade, binary delta, invalid count and incompatible export. Only the displayed version and computation time are normalized. |
| Complete exports | Chromium downloads each of the ten formats three times for 999,999 values. A fresh worker reply must supply the entire file each time. File sizes must match the reply and the SHA-256 digest must match across repetitions and versions. |
| Performance | Compare five-run interaction medians, three-run worker medians and three-run times from format selection through reading the download. Each median must stay within twice the preceding release's median plus 150 ms. Time to Ready must also stay within 200 ms at 256 values and 750 ms at 999,999 values for repeated changes. |
| Worker data | At 999,999 values, the initial unmixed absolute output transfers two waveform buffers, a delta change one and a format change none. Large text previews transfer no complete file. Four equivalent phase edits trigger no worker requests. |
| Memory | After a fresh load, sample the renderer and dedicated worker separately at the same UI state every 20 changes, including 0 and 120. Force garbage collection, then sum the V8 heap in use and backing storage. Each final measurement may exceed its initial value by at most 8 MiB. This does not measure total process memory or rule out slower leaks. |
| Stress and recovery | Check the last input and square-wave preview after each of 30 bursts of 20 edits, then verify the complete corrected CSV. In a separate page, truncate one binary worker reply. Download must be disabled until Retry restores the expected 256-byte file. |

The Svelte rendering tests exercise the collapsed mixer, all seven modes, balance, pending output and both retryable and invalid input states. The TypeScript coverage percentages exclude component markup. The browser checks exercise the interactive controls.

A separate local comparison between v2.0.23 and v2.0.28 matched all 1,128 cases across 45 patterns and ten formats. Arrays, minima, maxima, previews, source text and exported bytes were identical in these cases.

### Run the additional checks

After `npm ci`, `npm run verify` and `npx playwright install chromium --only-shell`, run the following with Node.js 24 and Python 3 available.

```sh
npm run test:coverage
npm run test:quality
```

The visual check uses curl to download the [v2.0.27 ZIP](https://github.com/mburgst/BounceMe/releases/download/v2.0.27/BounceMe-Web-2.0.27.zip). Run `npm run test:quality -- /path/to/BounceMe-Web-2.0.27.zip` to use an existing copy. Both paths verify the pinned SHA-256 before extraction. Both builds run in the same Chromium instance. For a planned redesign, review the screenshot pairs in `coverage/` before updating the reference and digest in `verification/reference-site.mjs`.

Local performance tests use the same reference by default. In the main GitHub repository, Actions saves the 100 most recent releases in a JSON file and sets `BOUNCEME_RELEASES` to that file's path. The test selects the highest published stable version below the build version and verifies the Web ZIP against GitHub's asset digest. To reproduce this locally, save the output of `gh api 'repos/mburgst/BounceMe/releases?per_page=100'` and set the same variable. An unexpected change in a reference file or exported data fails the check.

## Version 2.0.27 · December 21, 2026

The worker recovery tests inject malformed replies and retry with a fresh worker. They cover stale references, incomplete patches, invalid aliases, inconsistent samples, incorrect ranges and damaged exports. Each successful reply must match the requested format, element type, preview bounds and reported byte length. Binary downloads are checked sample by sample. Text downloads are checked for size and line ending, and the complete text must match the preview when it fits. The tests also pass all supported formats through the same validation path.

## Version 2.0.26 · December 21, 2026

Two dedicated workers in headless Edge generated 999,999 values using the default waveform. Each format ran once to warm up and then five times per version in alternating order. These local medians measure worker computation for the complete file after a preview request. They exclude browser download and disk time.

| Decimal output | v2.0.25 | v2.0.26 | Bytes |
| --- | ---: | ---: | ---: |
| CSV | 60.8 ms | 38.7 ms | 3,243,182 |
| Kick Assembler | 129.8 ms | 71.5 ms | 5,493,205 |
| JavaScript | 152.7 ms | 149.4 ms | 4,493,203 |
| Java | 74.3 ms | 69.8 ms | 3,265,073 |

Timings depend on the machine and runtime. In a separate Node.js comparison the source arrays and resulting files matched byte for byte. Node timings varied with load and did not consistently improve.

## Version 2.0.25 · December 21, 2026

The browser benchmark warms up the delta switch, then measures five changes and starts the large table in absolute mode. It counts unique transferred arrays. At 999,999 samples, two distinct Int32 buffers occupy 7,999,992 bytes. Mixing adds one buffer for the absolute result and delta adds one for differences. Equal bounds need only one constant buffer plus optional differences. The export file is counted separately.

The engine treats its arrays as immutable. The worker copies each distinct array once and transfers only these copies, keeping its own cache intact. A tab switch can reference a previously delivered preview. Switching delta off restores the matching absolute buffer without another waveform transfer. The standalone `generate()` API continues to return four independent arrays.

## Version 2.0.24 · December 21, 2026

The three browser engines test an incompatible UInt8 export in both edit orders. Whether the user sets the maximum to 1,023 first or selects UInt8 first, the chart must show the new waveform and the maximum must read 1,023. Copy and Download stay disabled until a compatible type is selected.

## Version 2.0.23 · December 21, 2026

The [mixer](GENERATOR.md#mixer) has seven modes. The browser check uses two square waves offset by a quarter cycle, a signed range of −100 to 100 and independent levels of 80% and 40%. For every mode it checks the preview and downloaded CSV against four hand-calculated values. It also checks the two synchronized switches, the crossfade endpoints by keyboard, the level reset and the application reset. These checks run in Chromium, Firefox and WebKit on the build and on the extracted release.

The Node tests cover signed and offset output ranges, clipping, fractional balance, delta reconstruction, fixed bounds, cache invalidation and all ten export formats. A local comparison against v2.0.22 matched all 1,128 legacy cases, including arrays, source text, exported bytes, previews and extrema.

An additional local stress test used 999,999 samples, full sine at one and two cycles, levels of 72.4% and 89.3%, and a balance of 35.8% B for Crossfade. In every mode the full CSV matched the generated table and summing the signed 32-bit binary deltas reconstructed every sample. All values stayed within −999,999 to 999,999.

The v2.0.20 visual reference predates the new mixer row. For the four legacy comparisons, only that new row is removed from the current layout in addition to the existing version and timer normalization. **BounceMe-Quality** also contains the full layouts with the mixer collapsed and expanded at both viewport sizes. The expanded check verifies that the output canvas has a nonzero size and the panel fits horizontally. The functional checks include an accessibility scan with Crossfade open.

## Version 2.0.22 · December 21, 2026

### Results and scope

The local comparison with v2.0.17 matched all 1,128 cases for generated arrays, exported bytes and text, previews and extrema. This covered 45 patterns, 10 formats, two number bases, mixing, delta mode and tables of up to 999,999 values. The uncompressed Windows build measured 288,480 bytes, including 131,316 bytes of JavaScript. Deliberately oversized test bundles failed both size checks.

| Local run on Windows | Result |
| --- | --- |
| Node.js 24.24.0 with source maps | 225 tests passed. Coverage was 97.56% of lines, 96.35% of branches and 98.28% of functions in the measured modules. |
| Headless Edge 159 | All four screenshots matched v2.0.20. Four equivalent phase edits sent zero worker requests. |
| 999,999 values, median delta change | 29.0 ms for binary, 22.5 ms for the CSV preview and 34.4 ms for the Kick Assembler preview. These timings end before full text encoding on download. |
| Retained memory | Growth of 249,826 bytes over 30 delta changes, including 226 bytes of backing storage |
| Rapid edits | All 240 edits completed in 12 bursts. The final CSV matched all 8,401 values. |

The Node.js 24 job saves the LCOV report, browser measurements and both sets of screenshots as **BounceMe-Quality**. These files stay outside the release ZIP. The following limits apply before publication.

| Check | What the job requires |
| --- | --- |
| Build | Up to 320 KiB for the whole site and 144 KiB for all JavaScript including the worker, measured before compression. Warn at 140 KiB of JavaScript |
| Node test coverage | At least 95% lines, 90% branches and 95% functions in the TypeScript modules loaded from `src/`. Source maps are enabled. This excludes Svelte templates, dynamically compiled Svelte modules and browser interactions. |
| Visual comparison | Identical full-page screenshots at 1440 × 1000 and 375 × 812 for the initial screen and a 512-value square wave with CSV output. Only the displayed version and computation time are replaced. |
| Time to Ready | Median of five interactions up to 200 ms for a delta change at 256 values and 750 ms for format or delta changes at 999,999 values. The first generation is recorded separately. |
| Worker data | At 999,999 values the initial result transfers four waveform arrays, a delta change one, and a format change none. Large text previews transfer no complete file. Four equivalent phase edits trigger no worker requests. |
| Memory | At most 8 MiB growth after 30 delta changes at 999,999 values. Chromium measures the page's JS heap and backing storage after forced collection every ten changes. This excludes the worker heap and browser process overhead. |
| Rapid edits | The count and square-wave preview must match the final input in each of 12 bursts of 20 edits. Invalid input must disable download. The subsequent 8,401-value CSV must match in full. |

These are regression checks on a shared runner. Timings depend on the machine. A short memory test cannot rule out every long-running leak. The functional checks continue to run on Chromium, Firefox and WebKit, including on the extracted public ZIP.

## Version 2.0.17 · December 21, 2026

### Release checks

The [tag workflow](https://github.com/mburgst/BounceMe/actions/workflows/verify.yml) runs static analysis, tests and a build on Node.js 22, 24 and 26. The Node.js 24 job also exercises generated source code and runs Playwright. The [release check](../.github/workflows/check-release.yml) downloads the public ZIP, verifies its SHA-256 against the published metadata and notes, and tests the extracted site in all three browser engines. A fresh upload must also match the build artifact.

| Local check | Result on Windows with Node.js 24.24.0 |
| --- | --- |
| ESLint, Knip, Prettier, Svelte and TypeScript | Passed with no errors or warnings from the checkers |
| Regression suite | 215 tests and 1,080 additional boundary scenarios passed |
| Comparison against the v2.0.12 source | 1,128 cases matched for generated arrays, exported bytes and text, previews and extrema |
| Browser tests | Edge 159, Firefox 162 and Playwright WebKit 27.2 passed |
| Automated accessibility | axe-core in Edge reported zero violations on the initial screen, with an invalid count and at 375 CSS pixels |

The comparison exercised all 45 patterns, 10 formats, both number bases, selected pattern and mix changes, delta output and three exports with 999,999 values. The browser test checks the displayed version, worker, keyboard navigation, validation, 8,193-value CSV and binary downloads, reset and horizontal fit. The accessibility checks use the WCAG A and AA tags through WCAG 2.2. Manual screen reader testing, physical phones and Safari on Apple hardware remain outside this coverage.

### Browser measurements

Run `node verification/benchmark-browser.mjs` after building, or pass an extracted site directory to compare releases. The table shows the range of two local medians, each based on five delta switches per case in headless Edge 159, from input dispatch until the status returns to Ready. The builds ran in both orders. Timings include the scheduling delay. Host load affects timings, so these measurements are informational.

| Table and format | v2.0.12 | v2.0.17 |
| --- | ---: | ---: |
| 256 values, Kick Assembler | 138.3–145.5 ms | 15.5–21.7 ms |
| 999,999 values, binary | 147.8–180.0 ms | 28.8–31.7 ms |
| 999,999 values, CSV | 231.3–361.2 ms | 64.6–67.8 ms |
| 999,999 values, Kick Assembler | 264.2–363.4 ms | 125.6–140.3 ms |

At 999,999 values, a delta switch transferred 3,999,996 bytes of waveform arrays, down from 15,999,984 bytes. The separately transferred export file is excluded. The initial result still transfers four arrays. The one-off initial calculation is excluded from the timing comparison.

### Reproduce the checks

```sh
npm ci
npm run verify
npx playwright install chromium firefox webkit --only-shell
npm run test:browsers
npm run test:exports
node verification/benchmark-browser.mjs
```

`npm run test:browsers -- --site path/to/extracted/site 2.0.17` checks a downloaded site without a rebuild. The export checks require GCC, G++ and a JDK.

## Version 2.0.9 · December 21, 2026

The local Windows run used Node.js 24.24.0, npm 12.2.3, Svelte 5.63.0, Vite 8.4.5 and TypeScript 7.1.2. The Svelte checker labels its TypeScript 7 support experimental. The project includes the Svelte content mapper, and warnings fail the check.

| Check | Local result |
| --- | --- |
| `npm ci` and `npm audit` | Clean lockfile install, zero reported vulnerabilities at the time of the check |
| `npm run verify` | 0 errors or warnings, 199 passing Node tests, 1,080 additional boundary scenarios, production build and bundle checks passed |
| `npm run test:browser` | Edge 159, headless on Windows, production files under `/BounceMe/` |
| `npm run test:exports` | 20 C/C++ cases with GCC and G++ 16.2, 10 JavaScript cases and 16 Java cases with JDK 27, including 999,999 values |
| Node.js matrix, Linux and Chromium | See [GitHub Actions](https://github.com/mburgst/BounceMe/actions/workflows/verify.yml) for the outcome on each commit |

The browser check loads the module worker and verifies the catalog, keyboard tab selection, invalid inputs, the 8,192-value preview, a complete 8,193-value CSV download, the signed little-endian delta download, reset and horizontal fit at 375 CSS pixels. Clipboard tests use controlled mocks. This run covers desktop Chromium with two viewport widths. Physical mobile devices, Firefox, Safari, screen readers and assemblers are outside its scope.

### Reproduce the local checks

```sh
npm ci
npm run verify
npx playwright install chromium --only-shell
npm run test:browser
npm run test:exports
node --import tsx verification/benchmark.mjs
```

The browser check accepts a live URL as an optional argument, as in `npm run test:browser -- https://mburgst.github.io/BounceMe/`. For a local run against Edge, set `BOUNCEME_BROWSER_CHANNEL` to `msedge`. The export checks require `gcc`, `g++` and a JDK. Override paths with `BOUNCEME_CC`, `BOUNCEME_CXX` and `BOUNCEME_JAVA`. They write ignored `*.local.json` reports in `verification/` so rerunning them preserves the original reports.

### Performance comparison

The same [benchmark](../verification/benchmark.mjs) ran against the imported 2.0.8 source and the 2.0.9 source. It uses a seeded, mixed 999,999-value table. Each figure is the median of seven timed operations after two warm-ups. SHA-256 digests of the nine concatenated outputs matched across versions for each row.

| Operation | 2.0.8 | 2.0.9 |
| --- | ---: | ---: |
| Switch delta mode on a cached table and export Int32 | 1,387.09 ms | 25.65 ms |
| Encode Int32 binary | 36.80 ms | 14.09 ms |
| Encode Int16 binary | 22.52 ms | 15.82 ms |
| Format the binary preview alone | 42.74 ms | 8.01 ms |

These local measurements cover synchronous engine and export calls. The first calculation, UI debounce, worker transfer, display and download time are excluded. Results vary with host load and runtime. Functional tests check the arrays and file contents independently of timings.

## Earlier verification through 2.0.8

The following archived results, screenshots and logs describe the original releases and hosting environment. Current deployment uses GitHub Pages. Use the commands above to verify today's source.

Release: **2.0.8**. Report date: **November 12, 2026**. Verified with Node.js 24.22.1, Svelte 5.57.3, Vite 8.3.8 and TypeScript 6.0.3. The build consists of static files; the browser does not require a .NET or WebAssembly runtime. Native compiler results below are historical; no C/C++, Java compiler or assembler audit was rerun for this release.

## Version 2.0.8 automated checks

| Check | Result |
| --- | --- |
| Svelte / TypeScript across the entire project | 0 errors, 0 warnings |
| Complete Node test run | **196/196 tests passed**, 0 failures, no skipped tests |
| Mathematical core and harmonic precision | 26 tests: 22 core and 4 harmonic tests |
| Phase-boundary correctness | 6 tests, including 29,376 independent binary-rational comparisons |
| Qualified exact scaling, envelopes and mixing | 6 tests, including the independent 1980-table rational oracle |
| Zero-amplitude midpoint and muted samplers | 6 tests, including 444 exact-rational catalog cases |
| Streaming generator compatibility | 1 test covering 181 baseline scenarios |
| Constant-output and constant-phase optimization | 3 tests |
| Export formats and bounded source encoding | 34 tests, including 26 captured pre-refactor outputs |
| Browser I/O with controlled mocks | 15 tests |
| Worker coordination and consistent result/export processing | 22 tests |
| Equivalent sampled-cycle identity | 4 tests |
| Worker failure and paired-cache recovery | 10 tests |
| Raw text input validation | 12 tests |
| Numeric input and phase-slider behavior | 7 tests |
| Actual Svelte numeric handlers and accessible unit descriptions | 4 tests |
| Actual Svelte noise-field focus state and rendered visibility | 4 tests |
| Actual Canvas drawing script and state | 3 tests |
| Clipboard and user-action state | 6 tests |
| Current waveform and export selection | 4 tests |
| Export text transport and deferred reconstruction | 5 tests |
| Actual Svelte calculation effects, lifecycle and clipboard state | 18 tests |
| Production build | Successful |
| Static bundle | HTML and worker references resolve; no .NET or WASM files |

The core tests include the unchanged capture of **7380 original JavaScript reference values**, **368640 raw range samples**, **360 generator scenarios**, six independently calculated PRNG golden vectors and a calculation with **999999 samples**. Of the raw capture values, **7379 still match** within the existing tolerance. Exactly one named exception corrects Square at `−Number.MIN_VALUE` from historical `+1` to `−1`; the test also pins the original source hash and normalization text. These figures describe coverage within the 22 core tests. The four additional harmonic tests verify exact sine/cosine axes, immediately neighboring representable phases, composite-pattern rounding and preservation of the shifted Blunted peak expression.

The reference values originate from the embedded original STYLE JavaScript. They were generated before the TypeScript port. Trigonometric floating-point values use the documented absolute tolerance of `3e-12`. Bounds and the earlier high-precision numerical results are preserved with provenance notes in `tests/reference`. The 90-digit search for extrema was not rerun for this port; the TypeScript bounds were taken from the verified catalog and sampled again.

The export tests compare fixed reference text and binary bytes, check all type boundaries and execute the generated JavaScript arrays. Java unit tests cover the transition from literal arrays to chunked initializers and the preservation of signed values in both bases. Previous C# checks using external compilers and assemblers are not counted as new compiler runs for the TypeScript port. The real C/C++ checks from 2.0.3 and Java compiler checks from 2.0.2 are retained in the historical sections below.

The streaming generator regression compares **181 deterministic scenarios** against fixtures captured from version 2.0.2 before the refactor. All of those baseline hashes remain unchanged in 2.0.8; no historical fixture was edited. SHA-256 digests cover all four result arrays as explicitly serialized little-endian Int32 values. The scenarios cover all 45 patterns, seeded noise, mixing, delta output and the maximum 999999 samples. They verify bit-for-bit compatibility for that specific matrix, which does not contain every newly corrected scaling or phase-boundary case. They are not an independent mathematical proof. Provenance is recorded in `tests/reference/README.md` and `tests/reference/generator-streaming-reference.json`.

The three constant-calculation tests verify equal bounds, separate output buffers, correctly anchored deltas and validation before optimization. They also check that zero cycles and integer multiples of the sample count reuse only the raw phase calculation: amplitude envelopes and independently seeded noise still vary by sample. All 45 patterns are included in the constant-phase/noise equivalence cases.

The streaming refactor introduced in 2.0.3 continues to avoid two full-length temporary Float64 arrays, eliminating **15,999,984 bytes** of temporary array allocation at 999999 samples. This allocation reduction is separate from worker transfer savings. No measured total-heap reduction or timing-speedup claim is made.

The engine tests retain coverage of the optimization introduced in 2.0.1: generation identity reuse, cached extrema, cancellation and export-only replies that omit unchanged waveform arrays. At 999999 samples, those four Int32 arrays contain **15,999,984 bytes** that do not need to be copied back on a successful export-only update. Version 2.0.4 extends this reuse to recovery from an ordinary calculation/export rejection when the numerical generation remains unchanged. Tests run the actual worker entry point with controlled message delivery and real structured cloning and buffer transfers. They verify that both sides retain the same last-delivered generation, that changed numerical settings require a new complete generation, and that an initial error cannot create a reusable generation. Fatal failures, malformed replies and cancellation of unfinished work still discard the worker and its caches. The recovery saving is an avoided retransmission, not a claim about total heap usage or elapsed time.

The ten recovery tests distinguish typed worker/transport failures from ordinary input and export-range rejections. They cover constructor and `postMessage` exceptions, worker `error` and `messageerror` events, malformed replies, fresh-worker retries with unchanged settings and ignored events from older workers. Response IDs of `NaN`, `Infinity`, a fractional value and zero reject with a retryable error instead of leaving a request pending; only different positive safe-integer IDs are ignored as stale. The browser checks below separately exercise the actual Retry and Reset controls.

The five transport-text tests cover **20 format/base combinations** within one of those tests, plus deferred UTF-8 reconstruction, bounded previews and the maximum-size source export. Worker responses omit the duplicate full source string while transferring the complete byte buffer. Small text exports reuse their complete preview, and binary exports reuse their hexdump. For a large text export, the full string is decoded and cached only when the public `exported.text` property is accessed, such as by Copy; preview display, metadata and Download do not require that decode. The maximum tested Kick Assembler hexadecimal export has **12,750,012 characters** and an **8192-value, 104,471-character preview**. The full bytes and values remain available. The transport behavior introduced in 2.0.4 remains unchanged. Version 2.0.8 also avoids eagerly joining the complete worker-side source and encoding discarded preview bytes, as described below. A full clipboard copy still needs a complete string. These 20 combinations are transport assertions within the 196 Node tests, not new native compiler runs or an additional 20-test suite. No measured heap reduction is claimed.

The current browser I/O tests separately cover `Blob` byte snapshots and avoiding a preliminary full copy of an ordinary local buffer.

User-action tests cover late success and failure feedback, independent action identities and invalidation after a newer action or reset. This closes the case where a reset leaves the numerical settings unchanged but must still clear an earlier action's feedback.

The four result-selection tests cover matching results, canonical mixed-tab selections, export-only changes, numerical edits, rapid reversion, failures and invalid inputs. They verify that only a matching waveform remains visible and that stale source text and export metadata stay unavailable until the complete request succeeds. Graph identity remains intact during export-only updates.

The separate deterministic audit in `verification/core-boundary-audit.mjs` passed **1080 additional scenarios** when rerun for 2.0.8. The numerical generator is unchanged in this release. It covers all 45 patterns with extreme finite and subnormal phase shifts, zero and randomized valid cycle counts, amplitude envelopes, seeded noise, inversion, mixing and exact delta reconstruction. Its recorded result is `verification/core-boundary-audit.json`. This supplemental audit does not prove every possible parameter combination.

## Current release: correcting disabled noise fields

The baseline 2.0.7 interface was reproduced in real Chrome: enable noise, enter seed text `1.0000000000000001`, disable noise, select the seed and begin typing `42`. The first valid digit `4` cleared the error and removed the entire group. The seed field count became zero and browser focus moved to `BODY`, preventing completion of the intended value.

The group now remains mounted while focus is within it. Moving between child controls keeps it visible; leaving a valid group hides it when noise is disabled. Invalid controls remain visible after blur, and enabled noise retains its normal visibility. The fix never enables noise automatically.

Four new tests execute the actual compiled Svelte handler and reactive visibility state, plus actual SSR markup. They cover empty and partially corrected values, seed and noise-amount correction, child/outside/null focus targets and enabled/invalid visibility. These tests do not claim to simulate a browser DOM. Six real Chrome checks separately confirm multi-character `42` and fractional `37.5` entry, retained focus, child transitions, valid blur, invalid export blocking and keyboard checkbox behavior.

## Current release: equivalent sampled cycles

Four new cycle tests and three new actual-App lifecycle tests verify that valid counts with the same remainder modulo the sample count share the generation identity. The application validates the original form text before constructing a canonical request; direct engine calls validate their supplied settings before a cache lookup. The numerical generator is unchanged, and the canonical copy does not alter form strings such as `2.57e2` or `514.0`.

The sampling identity is exact for the supported integer ranges: `((phases % N) * i) % N` equals `(phases * i) % N`. All products stay below `10^12`. Per-index envelopes and seeded noise, both previews, mixing and deltas are therefore unchanged. Phase-shift normalization and numerical formulas were not modified.

The tests cover ready and in-flight retention, export-only reuse, count-change cancellation, different residues, invalid original cycles including `1000000`, equal bounds, invalid-input recovery and one/maximum-count endpoints. Clipboard feedback retention is checked separately in the browser. Three recorded before/after cases use active noise, mixed patterns, changing envelopes and delta output:

| Samples | Cycle change | Clean 2.0.7 baseline | Current result |
| ---: | --- | --- | --- |
| 256 | 1 → 257 | Different keys and new, numerically identical arrays | Same key and generation object |
| 1 | 0 → 999999 | Different keys and new, numerically identical arrays | Same key and generation object |
| 999999 | 0 → 999999 | Different keys and new, numerically identical arrays | Same key and generation object |

`verification/cycle-identity-audit.json` records the immutable baseline commit, exact settings and current array/binary hashes. All four arrays also match direct generation with the original cycle values. A subsequent prepared reply omits the generation and transfers only export bytes. At maximum count, the four unchanged arrays contain **15,999,984 bytes**. Actual App tests and ready-state browser checks additionally verify that an equivalent edit sends no new request at all. This is avoided work and payload, not a timing or heap measurement.

## Current release: bounded export encoding

Large text exports retain the existing literal and row formatting, allocate one exact-size final UTF-8 buffer, then encode whole-row groups of at most **65536 characters** with `encodeInto`. Small sources retain the eager string path. The limited text preview shares the formatter without creating encoded preview bytes. The worker payload and receiver's existing lazy decoding are unchanged.

The direct `ExportResult.text` API lazily joins retained immutable row strings on its first read. This keeps text independent of later sample mutation, byte mutation and byte-buffer detachment, preserving the previous direct-API behavior. Text remains enumerable and writable; a first read or assignment releases the row references. Formatting still creates rows, and a caller requesting the entire text still needs the complete string. This is bounded encoding, not constant-memory streaming of every stage.

| Maximum Kick/hex case | 2.0.7 baseline | 2.0.8 |
| --- | ---: | ---: |
| Eager complete source string | 12,750,012 characters | Deferred until requested |
| Complete output | 12,750,012 bytes | 12,750,012 bytes |
| Discarded encoded preview | 104,471 bytes | None |
| Full-output/preview `TextEncoder.encode` calls | 2 | 0 |
| Bounded `encodeInto` calls | 0 | 195 |
| Largest `encodeInto` input | Not used | 65,507 characters |

Complete bytes and the 104,471-character preview retain their original hashes. The four new export tests include **26 pre-refactor fixtures** from immutable 2.0.7 covering all ten formats/both bases at 8193 signed-byte samples, plus wider C and Java boundary cases. They also test preview validation without encoding, deferred text mutation/detachment independence, cached reads, assignments and synthetic multibyte/malformed-surrogate UTF-8 input. Normal target-language output remains ASCII; the synthetic case checks encoding correctness, not language syntax.

An independent read-only review compared **90 text exports**: nine text formats × two bases × counts 16, 17, 4096, 4097 and 20000. It used explicit Int8 output and deterministic samples `(i * 73) % 256 - 128`. Complete text, bytes, metadata and text-only formatting all matched the immutable baseline, and final buffers had no unused capacity. Eighteen cases exercised the large lazy path. These are supplemental comparisons, not additional Node tests or compiler runs.

The evidence in `verification/export-encoding-review.json` also compares maximum Kick, CSV and Java outputs and a 256-value case. All complete outputs and metadata match. Three alternating-order local Node timing samples per case vary, including a slower CSV sample. The first direct full-text read now incurs the deferred join, which is measured separately. Generation was prepared outside timing; browser rendering and transport were excluded. No general speedup, fixed total-heap reduction or peak-heap reduction is claimed.

## Current release: Chrome browser checks

**14 focused checks passed** in real Chrome. Their record is `verification/quality-review-2.0.8.json`, including the reproduced focus-loss baseline. Native worker counters observe requests and transferred generation bytes without changing timing.

| Scope | Observed result |
| --- | --- |
| Six focus/visibility checks | Seeds and fractional amounts can be corrected fully with noise off; focus moves safely within the group; valid fields hide on blur; invalid fields remain and block export; keyboard toggling retains values and checkbox focus. |
| 256-value alias | Changing cycles 1 → 257 leaves requests, replies, generation bytes, preview and successful Copy feedback unchanged. The input still displays 257. |
| Invalid alias and a real change | `1000193` remains invalid even though its remainder matches cached cycle 1. Correcting it to non-equivalent 258 generates a changed result. These are two checks. |
| Maximum-count alias | At 999999 samples, changing cycles 0 → 999999 retains a mixed, enveloped, nonzero-noise delta result with no additional request or generation bytes. |
| Count change and one-sample alias | Reducing the count recalculates. With one sample, changing cycles 999999 → 0 retains the result and counters. |
| Complete maximum text copy | The actual clipboard contains 12,750,012 characters and all 999999 independently expected Square delta values. The preview remains limited to 8192 values and 104,471 characters. |
| Actual maximum text download | The 12,750,012 downloaded bytes match both the clipboard and original file SHA-256 `b625302f5c237cb64973b13a555ef8d577c3723b55feb9781870cd5c665f4148`. |
| Actual maximum binary download | Switching to Binary reuses the same generation arrays and downloads 3,999,996 bytes. Every one of the 999999 little-endian signed Int32 values matches the independent delta sequence. Copy stays disabled for binary data. |

The independent Square sequence is first 999999, then zero, then alternating −1999998 and 1999998. The binary SHA-256 is `3b2482556d5414911282700c25a84813a3523bcd106e1d3fae5fed01e4ed382e`.

These checks use the managed Vite development preview. In-flight alias retention is established by deterministic tests of the actual App script, not by uncontrolled browser timing. The production bundle is built and checked separately, and publication is confirmed by the hosting service. No new responsive-layout, physical-device, Firefox, Safari, screen-reader, native compiler, Java compiler or assembler run was performed for 2.0.8. The screenshot `verification/BounceMe-Web-2.0.8.jpg` shows the actual ready application with a corrected seed retaining focus while noise remains disabled.

## Historical 2.0.7: zero-amplitude midpoint and unused work

Six new tests cover exact midpoint mixing, zero envelope endpoints, a single sample with an unused end amplitude, positive subnormal amplitudes, noisy positive-amplitude exclusions, asymmetric mappings and validation before the constant-sampler shortcut. A rational oracle covers **444 cases across all 37 symmetric-bound patterns**, including nonzero noise, inversion, swapped pattern positions and delta output. An odd-range case verifies that mixing uses midpoint 127.5 rather than its rounded preview 128. A varying partner verifies that the muted sampler still advances the exact mixed-expression index.

Qualification comes from the endpoint settings: the active sample must be provably zero, and the raw bounds must be symmetric. An interpolated percentage that rounds or underflows to zero does not qualify on that basis. Nonzero-amplitude noisy samples retain their existing precision scope. Partial envelopes retain all original noise draws; only a completely unused private sequence is skipped. The historical phase and percentage contracts are unchanged.

When every active amplitude is zero, the sampler evaluates the natural-zero mapping once and avoids per-sample phase and raw-formula work. Asymmetric bounds retain their original constant offset, including its dependence on noise-expanded bounds. For example, muted Molar Tooth retains preview/mixed values of −78/−34, or −39/−15 with 100% noise, in the recorded −100…100 case. It is not forced to the midpoint.

A separate **540-case comparison against immutable 2.0.6 commit `994e9375cf6becc5683dfd01f063d3ceb9c79a87`** covers all 45 patterns, three noise amounts, inversion and mixing. All **555,120 compared array entries** are unchanged in that preservation matrix. Its partner is a nonzero noisy Blunted peak, preserving the existing floating mixed path; the newly corrected eligible mixed ties are verified separately. The report is `verification/muted-pattern-audit.json`.

For one maximum-size case with two fully muted noisy patterns, the shortcut removes **1,999,998 raw evaluations and private noise draws**. Three local Node generation-only runs measured approximately **311–323 ms before** and **77–91 ms after**. Every output array matched. These observations describe that configuration and exclude export, worker transport and rendering; they are not a general browser speed guarantee or a total-memory measurement.

The independent review in `verification/muted-pattern-review.json` checks **30 muted/single-sample oracle cases**, **2 odd-range midpoint cases**, **2 varying-partner cases**, **5 partial/subnormal/noise-scope guards**, **12 asymmetric baseline comparisons** and **5 invalid muted settings**. It also checks the canonical-noise identity and validation described below. These supplemental review cases are separate from the 181 Node tests.

## Historical 2.0.7: ineffective noise and accessible units

A shared canonical settings helper gives disabled noise and exactly-zero noise the same generation identity. App request identity uses the same helper after raw form validation, so changing ineffective noise does not dispatch another calculation or export request. Raw field text, stored amounts and seeds remain intact. Active nonzero noise, active seed changes and other waveform changes still invalidate the result. The helper does not canonicalize other algebraic coincidences or positive subnormal amounts.

Four new engine tests cover identity, input preservation, paired transport reuse and validation before cache lookup. Six new integration tests execute the actual compiled App script, checking ready and in-flight results, retained clipboard feedback, invalid inactive settings, export errors and worker Retry/Reset. At 999999 values, the direct engine reproduction preserves the same generation object and transfers zero generation bytes instead of another **15,999,984 bytes**; actual App tests additionally establish that no request/export computation occurs for these edits.

The independent review verifies **6 noise-identity equivalences**, **6 invalid inactive inputs**, distinct active-seed/subnormal identities and a real `structuredClone` transfer pair. The first reply transfers five buffers; the reuse reply transfers only the export buffer while retaining the generation ID and arrays. This is a bounded cache/transport check, not a heap or timing benchmark.

One new SSR test renders the actual numeric control and verifies that both the text input and slider reference a shared **Unit: percent.** description, alongside existing help/error references. Visible labels and accessible names are unchanged. Browser checks resolve those references for all six percentage controls. No separate screen-reader application was run.

## Historical 2.0.7: Chrome browser checks

**18 focused checks passed** in real Chrome. The complete record is `verification/quality-review-2.0.7.json`, including the reproduced 2.0.6 baseline. The worker observation fixture uses native workers and records requests and transferred generation bytes without altering timing.

| Scope | Observed result |
| --- | --- |
| Three ineffective-noise edits at 999999 values | Enabling noise at 0%, changing its seed and disabling it keep request/reply/byte counters unchanged. Preview and successful Copy feedback remain available. Each baseline edit had added a full 15,999,984-byte generation reply. |
| Active-noise controls | Enabling 25% uses the retained seed 2 and changes the output; changing the active seed to 3 generates another result. Disabling and reenabling restores the retained amount/seed and the corresponding outputs. |
| Inactive validation and recovery | Seed text `1.0000000000000001` remains invalid after noise is disabled; Copy and Download stay disabled. Correcting it restores the valid result. |
| Accessible percentage units | Start amplitude, End amplitude and Noise amount each expose a resolved percent description for both text and slider controls. |
| Three corrected single-sample mixes | Muted Full sine at phase 17, muted Dense function, and one-sample Full sine with start 0/end 61 and 100% noise all produce 4 when mixed with Square at 9% in −100…100. All three gave 5 on 2.0.6. |
| Zero endpoints with nonzero noise | For the recorded three-sample envelopes, the zero first endpoint gives 4 in `4,2,-42`; the zero last endpoint gives 4 in `29,2,4`. |
| Positive/negative mixed ties | A fully muted Full sine mixed with a four-sample Square at 9% gives exactly `4,4,-4,-4` followed by LF. |
| Delta preview and actual clipboard | Both contain exactly `4,0,-8,0` followed by LF. |
| Actual binary download | Four Int8 bytes are exactly `04 00 F8 00`; SHA-256 is `ecb5f0519efca0fdd6d9829470c0431fda4604522cc2cbab90a6739855875670`. |

These checks use the managed Vite development preview. The production bundle is built and checked separately, and deployment is confirmed by the hosting service. The existing private sign-in gate remains in place. No new responsive-layout, physical mobile-device, Firefox, Safari, native compiler, Java compiler or assembler run was performed for 2.0.7.

## Historical 2.0.6: phase boundaries and independent review

Six regression tests introduced in 2.0.6 remain in the current suite and exercise both sides and exact positions of the existing 32 branch/harmonic axes with **29,376 independent binary-rational comparisons**. They also cover signed subnormal shifts, extreme finite phases, positive wrap residuals, direct formula calls, inversion, deltas, constant phases and a repeated-axis alias at 999998 samples and 499999 cycles. The alias test checks every output sample. The original raw capture remains unchanged with the single explicit correction described above.

The implementation verifies the stored binary64 Number phase plus the exact rational cycle position. A small band only selects candidates for exact integer comparisons; it does not snap neighboring phases to an axis. If an exact position cannot be represented without becoming an axis, its proven side is retained with the adjacent representable phase. At most 32 phase corrections are cached per pattern; storage does not grow with the table length. Ordinary off-axis waveform evaluation remains on the existing floating-point path.

This contract intentionally differs from canonical-decimal percentage scaling. The stored Number `−0.1` is slightly below exact `−1/10`; at index 1 of a table with 1800 samples and one cycle, adding the exact offset `180/1800` remains just before zero. Square therefore returns the low value at that sample. The correction does not recover arbitrary original decimal text. General waveform evaluation still has floating-point limits: for example, an extremely small positive Sawtooth phase can underflow during raw division/scaling even when its phase side is preserved.

An independent review using Python 3.12.14 `Fraction.from_float` checked **11,822 direct/sample phase classifications**, **510 exact-period aliases** and **3 wrap-residual cases**. All four reported waveform corrections and their delta reconstructions match. It additionally found a direct Sawtooth normalization inconsistency, which was corrected and rechecked. Four near-maximum generation scenarios were each run twice with complete output checks. The report is `verification/phase-boundary-review.json`; these are supplemental review cases, not additional Node test totals.

Exact verification adds work in boundary-heavy tables. In the repeated-axis diagnostic, the corrected generator took **209–245 ms**, compared with **168–173 ms** on the previous generator. The other observed timing ranges overlap. These are generation-only observations from two local runs per scenario, excluding export, worker transport and rendering. They show the precision tradeoff and are not browser benchmarks or performance guarantees. The report records the settings, baseline commit, source hashes and measurement method.

## Historical 2.0.6: phase editing and Canvas redraws

Three integration tests introduced in 2.0.6 remain in the current suite and compile the actual `NumberControl.svelte` script and exercise its real handlers. Together with the existing numeric-input tests, they verify keyboard wrapping without decimal display artifacts, text preservation until interaction, half-unit steps and nonzero boundary/subnormal positions. Real Chrome checks below confirm the visible values.

Three Canvas tests compile the actual `WavePlot.svelte` script. A recording context compares effective drawing commands and state against a reference that forces the old reset-on-every-draw behavior. Cases include numerical datasets, single samples, empty/compact/normal/color transitions, width-only and height-only resizing, DPR changes and the existing DPR cap, hidden clearing and unmount cleanup. Every redraw still explicitly clears the plot, and the grid restores its line cap and join.

For four data-only redraws at unchanged dimensions, the implementation performs **zero additional Canvas dimension writes**, versus **eight** previously. This count describes avoided context/bitmap resets. It is not a measured heap reduction or FPS gain. The browser checks additionally inspect the actual visible plots at normal and narrow widths.

## Historical 2.0.6: Chrome browser checks

**17 focused checks passed** against the actual application in the managed development preview for 2.0.6. They are not counted as new browser runs. The complete historical record, including baseline reproduction on 2.0.5, is `verification/quality-review-2.0.6.json`.

| Scope | Observed result |
| --- | --- |
| Four corrected waveform cases | Square: `0` for one sample at −1e−14; `0,255,255,0` for four samples at −1e−14; `255,0` for two samples at 89.99999999999999. Sawtooth: `255,127,255,127` for four samples at 44.99999999999999. All use bounds 0…255, one cycle and 100% amplitude. |
| Three phase keyboard wraps | ArrowRight from 179.9, 180.1 and 359.9 gives 0.4, 0.6 and 0.4, with typed text preserved before interaction. |
| Typed precision | `000405.2500` remains unchanged before interaction, projects to slider position 45.25, then becomes 45.75 after ArrowRight. |
| Negative subnormal phase | Square with one sample and phase −5e−324 gives 0. |
| Stored Number phase contract | Square at −0.1 with 1800 samples starts `0,0,255,255`, including the expected low value at index 1. |
| Delta preview and actual clipboard | Corrected four-sample Square output gives exactly `0,255,0,-255` followed by LF in both places. |
| Actual binary download | Four Int16 elements produce exactly `00 00 FF 00 00 00 01 FF`; SHA-256 is `05174fd213ab3fb398e2b4f8fe336b492d1783ab2113d382bdb74e6d9149ba9d`. |
| Empty and recovered plots | Invalid count clears the waveform, thumbnails and metrics and disables export; a valid count restores the corrected waveform and CSV. |
| Resizing | At iframe widths 320 and 390 CSS pixels, client/scroll widths are 305/305 and 375/375 respectively. The main Canvas changes from 245 to 315 pixels wide and redraws correctly. |

The responsive fixture uses sized iframes in real Chrome. These are CSS layout and visible Canvas checks, not tests on physical touch devices. No Firefox, Safari, native compiler, Java compiler or assembler run was performed for 2.0.6. The production bundle is built and checked separately; publication is confirmed through the hosting service, and the existing private sign-in gate remains in place.

## Historical 2.0.5: exact scaling and independent review

The six regression tests introduced in 2.0.5 remain in the current suite. They cover exact percentage half ties, adjacent representable percentages, the ten eligible pattern/phase rules, inversion, nonzero-noise exclusion, decimal envelopes with both slope directions, delta reconstruction and mixing before quantization. They also cover mixed decimal denominators and the case where previews 54 and 56 correctly produce final mixed output 56 rather than their integer average 55.

An independent BigInt rational oracle evaluates **1980 tables with 33000 sample positions**, comparing all four result arrays: **132000 entries**. It constructs Square signs and weighted integer-percentage envelopes directly, then applies independent magnitude-based ties-to-even rounding. Against immutable 2.0.4 commit `c466513f035150e6e8da6ce276a9d1baf859aed4`, it found 644 differing final output values, 644 absolute values and 1116 values in each pattern preview. With the correction, all four discrepancy counts are zero. The complete matrix and baseline provenance are recorded in `verification/exact-scaling-audit.json`, and the current oracle runs in `tests/generator-rounding.test.ts`.

The correction is deliberately qualified by pattern identity, exact normalized phase and disabled or zero noise. Square qualifies throughout its cycle; Low/High sine at 0 and 90; Full sine, Rising Waves, Whatever, Sunglasses, Ivory Tower, Triangle and Sawtooth at 0, 45, 90 and 135. These cases have exact raw values of −1, 0 or 1 and bounds −1…1. Mixing requires both samples to qualify. A near-half band only selects candidates; exact numerator comparisons determine the rounded result. Other samples retain the existing floating path.

Percentage fractions represent the canonical decimal of the parsed Number. For example, `0.3` is three tenths in this path, while its distinct neighboring representable settings remain separate. Original text such as `0.29999999999999999` already parses to Number `0.3` and cannot be recovered without additional input metadata. This is not arbitrary-precision interpretation of every entered decimal or every transcendental waveform value.

A separate review recorded **288 analytic-axis cases**, **9 adjacent-percentage cases**, **480 envelope/mixed/delta sample positions across 36 tables**, and **5 baseline-preservation cases**. Seven maximum-count scenarios were each checked twice against independently derived expected values at every one of their 999999 positions. These supplemental checks are recorded in `verification/exact-scaling-review.json`; they are not additional Node test totals or compiler runs.

Exact correction adds arithmetic work. Each sampler retains at most three affine expressions and the mixer at most nine; a decimal expression caches one exact half-integer crossing, so state does not grow with the table. In two local Node runs per scenario, the nearly constant `0.3 → 0.30000000000000004` maximum-length case took about 112–117 ms, compared with 88–98 ms on the old generator. More demanding decimal envelopes crossing many different half integers took about 238–325 ms, compared with 55–85 ms previously. These are diagnostic generation-only timings from one Linux/x64 environment, excluding export, worker transport and rendering. They show the cost of the precision fix; they are not browser benchmarks or performance guarantees.

## Retained calculation scheduling checks

The nine scheduling integration tests introduced in 2.0.5 compile the actual `App.svelte` script with the installed Svelte compiler and execute its real client effects and lifecycle. Controlled worker responses and debounce timers make completion order deterministic; scheduling logic is not copied into a test implementation. These tests verify application state and worker behavior, not rendered markup.

They cover completion within the existing 120 ms debounce, completion of an initial generation while its export changes, cancellation at the original deadline, immediate cancellation after numerical changes or invalid input, late errors, rapid numerical reversion, equivalent settings/mixed tabs and unmount. The in-flight export can finish and retain its generated arrays for a new format without enabling stale output. If it remains unfinished at the deadline, the next update still cancels it. There is no additional queue or waiting period.

Successful reuse avoids regeneration and another transfer of four Int32 arrays, up to **15999984 bytes** at 999999 samples. This is a conditional avoided transfer, not a guaranteed saving on every format change, total-heap measurement or timing claim. The real Chrome runs below exercised the deadline branch; the successful grace branch is verified by the deterministic Svelte integration tests.

## Historical 2.0.5: Chrome browser checks

Thirteen focused checks passed against the actual application in the managed development preview for 2.0.5. They are grouped below; the historical record is `verification/quality-review-2.0.5.json`. They are not counted as new browser runs.

| Scope | Observed result |
| --- | --- |
| Four Square scaling cases | 9% in 0…100 gives 54; 15% gives 58; 80% at phase 90 in 0…255 gives 26; 0.3% in 0…1000 gives 502 |
| Three adjacent Full sine phases | At 0.3% in 0…1000, phases 44.99999999999999, 45 and 45.00000000000001 give 501, 502 and 501 respectively |
| One-sample mixing | Positive Square at 10% and negative Square at 72% in 0…100 give the exact mixed rounded value 34 |
| Seven-sample mixed envelope | The independently expected CSV is `-28,-16,64,60,-57,-53,-50` |
| Delta and actual clipboard | The same table gives exactly `-28,12,80,-4,-117,4,3` followed by LF in both preview and clipboard |
| Actual binary download | Seven Int8 bytes are exactly `E4 0C 50 FC 8B 04 03`; SHA-256 is `fb986ee4f8991ed0776ca1674fd513b95a956a5ccbf013a5dff6e82d00ff9fa2` |
| English singular labels | A corrected single value copies `54` followed by LF, with `1 value` in feedback/chart descriptions and `1 element` / `1 byte` in the binary preview |
| Native worker observation | A maximum-length hexadecimal Kick export that remained unfinished was cancelled, and the latest Binary request completed successfully |

The observation fixture wraps native workers to expose requests, responses and generation byte counts; it adds no delays or scripted setting changes. Native timing did not establish the within-debounce reuse branch in this run. That branch and the precise 120 ms deadline are verified separately by the controlled Svelte tests. The maximum-count baseline on 2.0.4 showed an extra worker and a repeated 15999984-byte generation transfer after an export change.

No new native compiler, Java compiler, assembler, responsive layout, Firefox, Safari or physical-device run was performed for 2.0.5. The production build and static bundle were checked independently; private publication is verified separately through the hosting service.

## Historical 2.0.4: Chrome browser checks

Nine focused checks passed against the actual application in the managed development preview for 2.0.4. Their historical record is `verification/quality-review-2.0.4.json`; they are not counted as new browser runs.

1. After a controlled, one-time Worker constructor failure, **Retry calculation** recovers the unchanged default request using the restored native browser worker. The result contains 256 values, with minimum 0, maximum 255 and first value 255. Copy and Download become available, and the Retry button disappears.
2. After the same controlled failure, **Reset** also recovers when the settings already equal the defaults. The count remains 256 and both export actions become available. The baseline using the immutable 2.0.3 production bundle retained the error and disabled exports after Reset; it was tested separately to exclude development hot-reload effects.
3. The actual clipboard contains all **999999 values** of the Square delta table with bounds −999999…999999, 499999 cycles and Kick Assembler hexadecimal output. All tokens are compared with independently expected values: first 999999, then zero, then alternating −1999998 and 1999998. The clipboard has **12,750,012 characters**, while the source preview has 104,471 characters.
4. The actual download of that complete source contains **12,750,012 bytes** and has the same SHA-256 digest as the clipboard: `b625302f5c237cb64973b13a555ef8d577c3723b55feb9781870cd5c665f4148`.
5. Full sine with five values, bounds −100…100, zero cycles, phase shift 45 and amplitude increasing from 0% to 100% produces exactly `0,25,50,75,100\n` as CSV. A constant raw phase does not freeze the amplitude envelope.
6. Changing that cycle count to 10, an integer multiple of the five samples, produces the same CSV.
7. An unsuitable UInt8 export for the negative table with phase shift 135 shows an input/export error, disables Copy and Download and offers no Retry button. Selecting Automatic recovers exactly `0,-25,-50,-75,-100\n` as CSV.
8. With 17 values, equal bounds of −12, mixing enabled and delta output, the result is exactly −12 followed by 16 zeros. The noise checkbox is enabled but its amount remains 0%; nonzero seeded noise is covered by the automated constant-calculation tests.
9. The actual binary download of that constant-output delta table has 17 bytes: `F4` followed by 16 `00` bytes.

The recovery fixture injects exactly one Worker constructor failure and immediately restores the native Worker before loading the actual application. This is a controlled integration check, not an observed hosting outage. Array identity, paired-cache retention, malformed worker responses and transport payloads are checked by automated tests; these browser checks verify visible recovery and actual clipboard/download behavior. No new native compiler, Java compiler, assembler, responsive layout, Firefox, Safari or physical-device run was performed for 2.0.4. The production build and static bundle are checked independently, and publication status is verified separately through the hosting service.

## Historical 2.0.3: real C/C++ and JavaScript export audit

During release 2.0.3, the optional audit in `verification/native-export-audit.mjs` passed **20 actual C/C++ compilation and execution cases**, plus **10 JavaScript execution cases**:

- C99 with GCC 14.2.0 and C++11 with G++ 14.2.0.
- `-pedantic -Wall -Wextra -Werror` for every native compilation.
- Five element types: UInt8, Int8, UInt16, Int16 and Int32.
- Decimal and hexadecimal output, including independently specified type-boundary fixtures.

Every compiled native program was executed, and every resulting value was compared with its input fixture. The JavaScript declarations were executed and compared in the same way. Results are stored in `verification/native-export-audit.json`. These cases were separate from that release's **119 Node tests**. They were not rerun for later releases through 2.0.8 and are retained as historical evidence.

The native audit uses the available host compilers and architecture; it does not establish compatibility with every cross-compiler or target ABI. It checks boundary values rather than maximum-length tables. No assembler or Java compiler was run as part of this audit.

## Historical 2.0.3: Chrome browser checks

Nine focused checks passed against the managed development preview for 2.0.3. Their historical record is `verification/quality-review-2.0.3.json`; they are not counted as new browser runs.

1. Entering `1.0000000000000001` for the table length and pressing ArrowUp keeps the original text invalid. Copy and Download remain disabled.
2. The exact whole-number input `2.56e2` produces 256 values and keeps the `256` preset selected with `aria-pressed="true"`.
3. A phase input of `1e-400` is rejected instead of silently becoming zero, and export stays disabled.
4. The streaming generator completes with 999999 samples. The preview reports 8192 of 999999 values.
5. Switching that table from CSV to Binary data immediately replaces the old source with `// Preparing table …` and clears the element type, size and extension. The matching graph and statistics remain visible, while Copy and Download are disabled until the export is ready.
6. Enabling delta values immediately clears the previous graph, thumbnails, statistics and source. The completed maximum-length delta table then reports a minimum of −1, maximum of 255 and first value of 255 for the default Low sine settings.
7. Selecting UInt8 for an eight-value Full sine table in the range −100…100 shows an export range error and disables both export actions. The matching graph and statistics remain available.
8. Selecting Automatic recovers exactly `0,71,100,71,0,-71,-100,-71\n` as CSV.
9. An actual binary download of that signed table contains exactly eight bytes: `00 47 64 47 00 B9 9C B9`.

Those pending-state checks used ordinary UI actions and read-only DOM observations during the existing 120 ms debounce. No worker internals or timing controls were injected in those 2.0.3 checks. No responsive layout or physical-device run was performed for that release. The production bundle was built and checked independently, and private publication status was confirmed by the hosting service.

## Historical 2.0.2: real Java compiler audit

During release 2.0.2, the optional audit in `verification/java-export-audit.mjs` compiled and executed **16/16 cases successfully** with OpenJDK 21.0.13:

- Lengths: **4096, 4097, 12000 and 999999** values.
- Bases: decimal and hexadecimal.
- Contexts: a method-local declaration and an instance field with its initializer.

The cases cover both sides of the literal/chunked transition, the previously failing large-literal size and the application's maximum length. Test data includes signed Int32 endpoints. Each executed Java program serializes the resulting integers as big-endian Int32 bytes and produces a SHA-256 digest; the audit compares that digest with an independently constructed digest covering every original value.

Results are stored in `verification/java-export-audit.json`. These 16 compiler cases were separate from that release's **110 Node tests**. They were not rerun for later releases through 2.0.8 and are retained as historical evidence. A JDK compiler is an optional verification dependency and is not needed by the application or the standard test suite.

## Historical 2.0.2: Chrome browser checks

The following checks were completed against the managed development preview for 2.0.2. Their historical record is `verification/quality-review-2.0.2.json`; they are not counted as new browser runs.

1. Four samples in the range 0…253 produce `126,0,126,253` for Rising Waves, `126,253,126,0` for Whatever, and `126,126,126,126` for both Dense function and Splash.
2. Slider elements have a measured height of 32 CSS pixels. An actual pointer click inside the expanded interaction area, about 12 pixels above the visible track, changes the phase to 90.
3. Entering `2.56e2` for the table length keeps the `256` preset selected and its `aria-pressed` state true.
4. Reset clears previous successful Copy feedback even when the settings are already numerically equal to the defaults.
5. An actual binary download of four Rising Waves samples in the range 0…253 contains exactly `7E 00 7E FD`.
6. Java hexadecimal export with 12000 values copies all 12000 integer tokens to the actual clipboard, while the source preview contains 8192 values. The chunked initializer uses radix 16.
7. Chrome responsive iframes at widths of 320 and 390 CSS pixels have matching client/document widths of 305/305 and 375/375 pixels respectively. The sliders retain their 32-pixel height, Pattern B retains its lime control tint, and the status remains visible.

The responsive fixture uses sized iframes in Chrome. These are CSS layout and pointer-interaction checks, not tests on physical touch devices. The production bundle is built and checked independently, and publication status is confirmed by the hosting service.

## Historical 2.0.1: Chrome browser checks

The following checks were completed against the managed development preview for 2.0.1. Their record is `verification/improvements-qa.json`; they are retained as historical evidence rather than counted as new browser runs.

1. Full sine with four samples in the range 0…253 produces exactly `126,253,126,0` as CSV.
2. Entering `0x10` and pressing ArrowUp keeps the input invalid and export disabled; arrow keys cannot turn unsupported hexadecimal text into accepted decimal input.
3. A typed phase of `-45` remains in the number field while the slider shows `135`. A typed phase of `405.25` remains in the field while the slider shows `45.25`. From `179.5`, ArrowRight wraps the slider and input to `0`.
4. Changing `4` to the equivalent input `4.0`, or switching pattern editor tabs while mixing, preserves the result and successful Copy feedback.
5. With 999999 samples, the source preview contains 8192 values and the actual clipboard contains all 999999 values.
6. An unsigned type for a signed table shows a range error; selecting Automatic recovers. A real binary download of four Full sine samples in the range −100…100 contains exactly `00 64 00 9C`.
7. A Chrome responsive fixture at CSS widths of 320, 390, 768 and 840 pixels shows no document or value-metric overflow, and the status remains visible.
8. Activating the keyboard skip link moves focus to the main generator element.

The responsive fixture uses sized iframes in Chrome. It verifies layout at those CSS widths; physical phones, Firefox and Safari were not separately exercised. The production bundle is built and checked independently, and publication status is confirmed by the hosting service.

## Historical 2.0.0: initial web migration

The application was opened and operated in **Chrome** through the standard Sites preview during the initial web migration on November 12, 2026. These ten successful browser checks were performed before the subsequent English interface update; they are retained here as the migration's verification record:

1. Eight complete sine samples in the range −100…100 produce `0,71,100,71,0,-71,-100,-71`.
2. Entering a phase value updates the slider; changing the slider from 45 to 45.5 using the keyboard updates the number field.
3. Clearing the sample count removes the valid preview and disables Copy and Download.
4. Mixing Square and inverted Square in the range 10…20 produces `15,15,15,15`.
5. Enabling delta output for that result produces `15,0,0,0`.
6. The actual browser clipboard content is exactly `15,0,0,0\n`.
7. An actual browser download completes. The downloaded file contains exactly four bytes: `0F 00 00 00`.
8. With 10000 samples, the text preview shows 8192 values and the actual clipboard contains all 10000 values.
9. A single sample in the range 0…0 is calculated and displayed.
10. The corrected Battlements on High pattern remains in the range 0…255 with 256 samples.

The browser log is stored in `verification/browser-qa.json`. These checks ran against the Vite development server. The separately generated production bundle was built and checked for valid local references; its actual deployment status is additionally confirmed by the hosting service.

## Historical 2.0.0: English interface update

The complete 82-test suite, Svelte/TypeScript check, production build and static bundle check were rerun successfully after the English update. The formulas and generated numeric values were unchanged. Generated source identifiers are now `sineTable`, and numeric inputs require a decimal point without grouping separators.

The following focused checks were completed in the real Chrome browser against the managed development preview:

1. The document language is `en`. Labels, help, formula details, noise controls, accessibility descriptions and statuses are English.
2. Entering `1,000` in the sample count shows an English validation error, clears the valid preview and disables Copy and Download.
3. Eight Full sine samples in the range −100…100 still produce exactly `0,71,100,71,0,-71,-100,-71\n` as CSV.
4. Choosing UInt8 for that signed table reports an English range error and disables export. Selecting Automatic recovers successfully.
5. A phase input of `45.5` synchronizes with the slider; ArrowRight changes both the slider and number field to `46`.
6. JavaScript export uses `const sineTable`. The actual browser clipboard matches the complete preview exactly.
7. The browser downloads `bounceme-full-sine-8.js`; the downloaded 62-byte UTF-8 file matches the expected JavaScript source exactly. The download status is English.

These historical results are recorded in `verification/english-ui-qa.json`. The production address retains its existing private sign-in gate; production deployment success is verified through the hosting service, while the interactive checks use the managed preview.

## Scope and limitations

The real browser checks used the available Chrome environment. Firefox, Safari and physical mobile devices were not run separately. Layout evidence remains the historical 320/390 CSS-pixel iframe checks from 2.0.6 and earlier explicitly listed widths. No new layout or physical-touch result is implied for 2.0.8. The 2.0.7 unit-description check verifies browser accessibility relationships, not an actual screen-reader application. Earlier keyboard and skip-link checks are identified in the historical sections.

Browser API unit tests use mocks. The separate real clipboard and download checks above additionally test the integrated browser features. Worker coordination is tested for cancellation, stale responses, proxy snapshots, errors and reuse. Calculation failures therefore cannot silently enable an older export.

## Historical checks and development fixtures

```bash
npm ci
npm run verify
node --import tsx verification/core-boundary-audit.mjs
```

To repeat the historical native integration audit with GCC-compatible C and C++ compilers:

```bash
node --import tsx verification/native-export-audit.mjs
```

The audit uses `gcc` and `g++` from `PATH`; set `BOUNCEME_CC` and `BOUNCEME_CXX` to executable paths when needed.

To repeat the historical Java audit, use a JDK that provides `com.sun.tools.javac.Main`:

```bash
node --import tsx verification/java-export-audit.mjs
```

The Java audit uses `java` from `PATH`; set `BOUNCEME_JAVA` to an executable path when needed. The standard `npm test` suite runs with Node and does not require Java or native compilers.

For the controlled worker-recovery integration check, start the development server:

```bash
npm run dev
```

Open `/verification/worker-recovery-preview.html` on the development server's URL. The fixture loads the actual application after arranging one constructor failure. Click **Retry calculation** and verify that the default table becomes ready. Reload the fixture, then click **Reset** to verify recovery at unchanged defaults. The native browser worker is restored immediately after the one-time failure. This fixture is for development verification and is not included in the production bundle.

For native worker observation, open `/verification/export-reuse-preview.html` on the same development server. It loads the actual application and displays worker starts, terminations, requests, replies, complete-generation byte counts and elapsed event timestamps. Generate a large table, then change export formats while an export is running. Whether work finishes inside the existing debounce depends on the machine and export size; the fixture does not alter timing. Both completion orders are covered deterministically by `tests/app-calculation.test.ts`. This fixture is also excluded from the production bundle.

`verification/typecheck.log`, `verification/tests.log`, `verification/production-build.log` and `verification/bundle-check.log` contain the release verification logs. `verification/build-summary.json` records the exit codes. The Node loader command `node --import tsx --test` avoids the separate tsx CLI's IPC server, which is unnecessary for running these tests.
