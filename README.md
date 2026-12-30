# BounceMe Web

[![Verify and publish](https://github.com/mburgst/BounceMe/actions/workflows/verify.yml/badge.svg)](https://github.com/mburgst/BounceMe/actions/workflows/verify.yml)

**[Open BounceMe](https://mburgst.github.io/BounceMe/)** · [Download the latest release](https://github.com/mburgst/BounceMe/releases/latest) · [Project gallery](https://mburgst.github.io/) · [Generator reference](docs/GENERATOR.md) · [Changelog](docs/CHANGELOG.md) · [Verification](docs/VERIFICATION.md)

Build sine and pattern tables for demos, games and retro hardware. Choose from 45 waveforms, mix two signals, adjust the amplitude envelope and add reproducible noise. Preview and export up to 999,999 values. A Web Worker calculates the table locally in your browser.

<details><summary>Animated example · Blending a sine wave and its third harmonic</summary>

![Blending a sine wave and its third harmonic (illustration)](https://mburgst.github.io/images/BounceMe-demo.gif)

</details>


## Stable reference

The project is complete at **[v2.0.127](https://github.com/mburgst/BounceMe/releases/tag/v2.0.127)**. Use [commit `22f8d57`](https://github.com/mburgst/BounceMe/commit/22f8d575f7efa5c196707106e016d2c9c494e66f) as the reference for future maintenance and regression checks.

The [verified build](https://github.com/mburgst/BounceMe/actions/runs/51992709627) produced [BounceMe-Web-2.0.127.zip](https://github.com/mburgst/BounceMe/releases/download/v2.0.127/BounceMe-Web-2.0.127.zip). The [release check](https://github.com/mburgst/BounceMe/actions/runs/51994457802) verified the public download and tested the extracted site in Chromium, Firefox and WebKit.

ZIP SHA-256 `ef4b20ad11ddcf2d1559d987d1f57f13cf5dfe16407f177af6d71565216163be`

![BounceMe showing the Oscilloscope waveform and hexadecimal Kick Assembler output](docs/bounceme.png)

## Try a table

1. Set **Number of values** to 256 and the range to 0–255.
2. Select **Full sine** in Pattern A. Change **Cycles** to repeat the wave or **Phase shift** to move its starting point. A full cycle spans 180 phase units.
3. Choose a format, number base and element type. **Automatic** picks a type that fits the entire table.
4. Use **Copy** for source text or **Download** for a complete file. Above 8,192 values, full text and its file size are calculated on demand. Binary previews show up to 256 bytes and the exact download size. Larger binary files are encoded on download.

The ten formats cover Kick Assembler, Turbo Assembler, ACME, DASM, TASM/MASM, C/C++, Java, JavaScript, CSV and little-endian binary. The [reference](docs/GENERATOR.md) explains signed values, rounding and delta reconstruction.

## Blend two waveforms

1. Select **Full sine** in both tabs. Set **Cycles** to 1 in Pattern A and 2 in Pattern B.
2. Turn on **Mixer** below the pattern previews. The **Mix A + B** checkbox in Table controls the same switch.
3. Choose **Crossfade**. Try 35% B, then adjust **Level A** and **Level B**. The mixer graph and export follow the result. You can switch tabs to edit either wave while the mixer stays on.

**Average** retains the original equal blend. The initial Low sine and High sine nearly cancel at equal levels. For other combinations try Add, Subtract, Multiply, Minimum and Maximum. See the [mixer guide](docs/GENERATOR.md#mixer).

## Development

Use Node.js 24.11+ with npm. The lint tooling also supports Node.js 22.18+ on the 22.x line. Direct dependency versions and the npm lockfile are committed.

```sh
git clone https://github.com/mburgst/BounceMe.git
cd BounceMe
npm ci
npm run dev
```

Open the local address printed by Vite. Add `-- --host 0.0.0.0` to the development command if you need to test on another device on your network.

To catch ESLint errors before pushing to `main` or publishing a version tag, run `git config --local core.hooksPath .githooks` in a clone without custom hooks. The hook checks committed TypeScript and Svelte sources in `src/` using the local ESLint setup. It checks changed files for updates and all source files for new refs. GitHub Actions still runs the full checks.

| Command | What it does |
| --- | --- |
| `npm run lint` | Run ESLint and Knip. Application functions in `src/` have a cyclomatic complexity limit of 15 |
| `npm run format` | Format source files, scripts and tests with Prettier |
| `npm run check:tools` | Check the JavaScript release and verification tools with TypeScript and the Playwright probe declarations |
| `npm run verify` | Run lint and formatting checks, check Svelte, TypeScript and the tools, run Node tests and mathematical boundary cases, build and inspect the static site |
| `npm run build` | Generate the website in `dist/` |
| `npm run preview` | Serve the built website locally |
| `npm run test:browser` | Test the built site in Chromium, including automated accessibility checks |
| `npm run test:browsers` | Run the functional checks in Chromium, Firefox and WebKit |
| `npm run test:coverage` | Check coverage of TypeScript modules exercised by the Node tests and write `coverage/lcov.info` |
| `npm run test:quality` | Compare screenshots, seven mixer outputs, interaction times and 51 download variants in Chromium. Check validation, cache reuse, memory, 3,000 edits, retry, throttled Int32 exports and clipboard preparation. Requires Python 3 and curl. For offline use pass the 2.0.27 ZIP after `--` and set `BOUNCEME_EXPORT_ARCHIVE` to the 2.0.126 ZIP. See [verification](docs/VERIFICATION.md) |
| `npm run benchmark:browsers` | Compare the production build against the verified 2.0.126 ZIP in Chromium, Firefox and WebKit. Each engine measures 51 large downloads, 22 preview boundary downloads, seven mixer modes and interaction times. Pass `-- firefox` to select one engine, or set `BOUNCEME_EXPORT_ARCHIVE` to use the original ZIP offline. See `coverage/comparison-*.json`. |
| `node verification/check-consistency.mjs` | Check each engine and both builds against the pinned cases and hashes, including all 22 boundary downloads. Verify the raw rounds, medians, order and totals. See `coverage/consistency.json` for matching digests and per-engine peak task times, including isolated and repeated stalls. |
| `node verification/record-trends.mjs` | Analyze the browser quality report. Three paired rounds select possible slowdowns. Only changes confirmed in eight fresh, alternating pairs trigger timing warnings. See [export timing checks](docs/VERIFICATION.md#export-timing-checks). GitHub Actions also lists medians for identical exports from up to three prior successful main builds in `coverage/export-trends.json`. |
| `node verification/benchmark-browser.mjs` | Measure time to Ready and worker payload sizes in Chromium |
| `npm run profile:worker` | Sample Node CPU time for preview and export work on 50 verified signed fixtures. The per-file medians cover full generation reuse, encoding and reply preparation. Inspect `coverage/worker-profile.json` in the quality artifact. |
| `npm run benchmark:exports` | Compare worker and validation time for 50 signed Int8, Int16 and Int32 text exports of 999,999 values. Each row includes the exact byte count and SHA-256 digest. |
| `npm run test:exports` | Run C, C++, JavaScript and Java worker downloads through GCC, G++, Node and a JDK. Check 50 large text files against the hashes from v2.0.98 |
| `npm run test:temp -- <executable> [arguments...]` | Run an additional test or release check with its own temporary directory |

### Temporary test files

The Node and browser tests, compiler audits and release comparisons clean up their temporary directories on success and failure. Each run owns a new directory. Existing tools in `bounceme-tools` and reports in `coverage/` stay in place.

For a custom batch, run `node scripts/test-temp.mjs pwsh -NoProfile -File ./check.ps1` with your own script. Store downloads, logs and other scratch files under `$env:BOUNCEME_TEST_DIR`. The child process also receives this directory as `TEMP`, `TMP` and `TMPDIR`. Wait for child tasks to finish before the script exits. A forced shutdown of the wrapper can interrupt cleanup.

For all browser checks, run `npx playwright install chromium firefox webkit --only-shell` after installing dependencies. For Chromium alone, use `npx playwright install chromium --only-shell` or set `BOUNCEME_BROWSER_CHANNEL=msedge` to use an installed Microsoft Edge. See the [verification report](docs/VERIFICATION.md) for the test and benchmark scope.

## Hosting and updates

[GitHub Actions](https://github.com/mburgst/BounceMe/actions/workflows/verify.yml) checks pull requests and pushes to `main` on Node.js 22, 24 and 26. The Node.js 24 quality job runs coverage and browser checks. A second Node.js 24 runner verifies the project and tests the generated code before the Chromium comparison. Firefox and WebKit each run their comparison on a separate runner. Download **BounceMe-Quality** for reports and screenshots or **BounceMe-Web-Static** for the ready-to-host site. The **BounceMe-Consistency** check verifies all three comparison builds against the site artifact and compares the browser results from the same run. Only builds from `main` that pass this check and the full matrix deploy to GitHub Pages. A tag can reuse that verified archive or run the same checks from scratch.

The build and published ZIP checks warn at 140 KiB of JavaScript and fail above 144 KiB. This leaves 4 KiB to respond to a warning while keeping the entire site within 320 KiB. The limit includes the page, shared modules and worker before compression. GitHub Actions also compares the total with the preceding release. The quality report measures how many bytes the worker transfers when a silent channel changes or two previews become identical. It checks all nine text formats in decimal and hexadecimal plus the binary file, each with 999,999 values.

The browser comparison records three alternating rounds for C, CSV, Java and MASM at 8,191, 8,192, 8,193, 32,768 and 65,536 values. Java also runs at 4,096 and 4,097. The boundaries section separates the preview from any later worker request. A zero file validation time for a complete preview means that the bytes were already verified during preview generation. The elapsed download time starts at the button click and includes reading the saved file.

In `coverage/browser.json`, `largeTables` reports the median of three mixed Int32 delta previews and downloads at normal speed and with fourfold CPU throttling. Both validation and the longest step including queued UI updates must stay below 50 ms. From worker reply to the second animation frame after the update, the limits are 200 ms and 400 ms respectively. This second measurement includes scheduler waits and a paint opportunity. It excludes worker computation and does not measure physical display latency.

The `fastPaths` section compares five worker timings per shortcut with three control runs in the same browser. Constant and repeated previews must take less than 20% of the sequential median plus 15 ms. Minimum and Maximum at full level must take less than 50% of the fractional Minimum median plus 15 ms. Both limits are rounded to milliseconds and capped at 350 ms. The test compares complete signed Int32 downloads with a short reference period or direct channel downloads. Two 20-edit slider sequences check responsiveness, redraws and export availability at 256 and 999,999 values.

The `sliderQueue` report holds a real worker reply while inputs arrive at 8, 16, 30 and 140 ms intervals. At 256, 8,192, 8,193, 65,536 and 999,999 values, each trial expects one worker, zero terminations and exactly two requests for the initial and final edit. It also checks the final download against channel B and compares the mixer’s nine-sample period to all 999,999 expanded values. Each switch from a full-length channel to a short period must also free at least 7 MiB of worker backing storage after garbage collection.

The `mixerRecovery` report holds a superseded preview beyond its two-second deadline. One replacement worker must produce the final file, even when the stale reply arrives later. For identical channels at 100% gain, Average, Minimum, Maximum and a centered Crossfade share one waveform. At 999,999 points the test checks a 3,999,996-byte transfer, worker buffer growth within 1 MiB of that size, zero requests when switching equivalent modes and a byte-for-byte match with a separately downloaded single channel.

The `mutedMix` report compares three warm Level A changes with a full-length partner and with Level B at zero. The active input repeats every three samples. Muting B must release at least 7 MiB of worker backing storage and restoring B must return within 1 MiB of the original measurement. The test checks all 999,999 values against a short reference and verifies that applying matching subtraction levels together leaves the midpoint unchanged without another worker request.

The visual check compares 20 full-page screenshots against the fixed v2.0.27 reference at desktop and mobile widths. It includes a single point, a flat negative signal, 999,999 mixed delta values and a high-density square-wave delta plot after resizing.

The `cacheTransitions` report checks both crossfade endpoints, a delta round trip and a hexadecimal C file over 12 MB. At 999,999 samples, disabling the mixer must free at least 15 MiB and leave the worker within 2 MiB of its initial buffer usage. The active file may use its byte length plus 4 MiB above the preview baseline. After an audible edit only the 4 MiB allowance remains. These limits apply to V8 backing storage after garbage collection in Chromium.

The clipboard test passes a real `ClipboardItem` to an in-memory destination. It compares all bytes with the downloaded file and leaves the system clipboard untouched. Browser permission prompts require separate manual testing.

To self-host, serve the contents of `dist/` over HTTP(S). Relative paths work in subdirectories. Clipboard access requires HTTPS or localhost. See [hosting instructions](docs/WEB_HOSTING.md).

Dependabot checks npm packages and GitHub Actions weekly. The Node.js type declarations follow the primary build version. Review major upgrades separately and keep the lockfile and any changed attribution files in sync.

### Mixer regression reference

`npm run test:reference` runs offline as part of `npm run verify`. It replays 13,860 calculations in one session, including level changes, channel swaps, noise, delta and crossfade endpoints. The check compares both previews, the absolute and final tables, the delta anchor and all signed Int32 export bytes with one SHA-256 fingerprint per pattern.

The compressed sample reference also identifies the first differing index, expected and actual values, mixer settings and channel order. It contains only the two previews and the absolute table from v2.0.83. The check derives the signed differences and inspects every little-endian Int32 in the export independently. These fixtures never enter the web build.

The [reference data](verification/mixer-reference-2.0.83.json) came from [v2.0.83](https://github.com/mburgst/BounceMe/tree/096ef372f86aee2817b87dc0cf3973ddbd703ddb). To reproduce it, extract that commit's `src/lib` and `package.json` into a separate directory and copy the current `verification/mixer-reference.mjs` there under `verification/`. From the current checkout, run `node --import tsx <directory>/verification/mixer-reference.mjs --print`. The command prints fingerprints without replacing the checked-in reference.

## Publishing a release

In [docs/CHANGELOG.md](docs/CHANGELOG.md), rename `## Unreleased` to a heading such as `## 2.1.0 — December 21, 2026` and commit the entry before tagging. Preview the release text locally with `node scripts/release-notes.mjs v2.1.0`.

Push a new tag such as `v2.1.0` or `2.1.0`. After all checks pass, GitHub Actions creates a [release](https://github.com/mburgst/BounceMe/releases) with the matching changelog section, the verified **BounceMe-Web-2.1.0.zip** and its SHA-256 checksum. Tags such as `v2.1.0-rc.1` produce pre-releases and use their own exact entry. The tagged build displays the tag version without changing files on `main`.

The workflow reads the changelog at the tagged commit and resolves relative documentation links against that tag. A missing, empty or duplicate entry stops publication before the ZIP upload. The local preview command and the final release check enforce the same rule.

For a matching package version, a tag can reuse the static ZIP from a successful push of the exact same commit to `main` in this repository. The tag job waits up to ten minutes for an ongoing build and links to the source run in its summary. A different version, missing build, expired artifact or unavailable lookup runs the complete verification matrix on the tag.

Before publication the workflow rechecks the run, artifact ID, SHA-256 digest and tag commit. A changed artifact stops publication. The release check always downloads the public ZIP, compares notes and digest and tests the extracted app in Chromium, Firefox and WebKit.

To keep the package version, GitHub Pages and the release in sync, start on a clean, up-to-date `main` branch and run these commands for a patch release.

```sh
npm version patch
git push origin main --follow-tags
```

If a check fails, fix the cause and rerun the workflow for the same tag when appropriate. Reruns preserve existing ZIP files. For changed source code, publish a new version.

### Checking a published release

The tag workflow calls [Check published release](https://github.com/mburgst/BounceMe/actions/workflows/check-release.yml) after publishing. Manually published releases and pre-releases also trigger this read-only check.

To recheck an archive, run **Check published release** on `main` and enter its original tag, for example `v2.0.36`. The workflow verifies the public ZIP against the published SHA-256 digest and applies the [checks for that version](docs/VERIFICATION.md). It leaves the notes and attachments unchanged.

1. Compare the published notes, links and checksum with the changelog at the tagged commit and the GitHub asset digest.
2. Download the ZIP anonymously from the link in the notes. Verify its size and SHA-256 against GitHub and, on a fresh upload, the original build artifact.
3. Extract the downloaded ZIP on a clean runner, validate its files and run the [browser and accessibility tests](docs/VERIFICATION.md) against that directory under `/BounceMe/`. The displayed version must match the tag in Chromium, Firefox and WebKit.

The run summary records the verified checksum. A failure marks the run red and leaves the published release intact. To repeat the check, select **Run workflow** on `main` and enter the exact tag, or run `gh workflow run check-release.yml --ref main -f tag=v2.0.11`. The checker expects the release notes format introduced in v2.0.11.

## Source layout

| Path | Responsibility |
| --- | --- |
| `src/lib/core` | 45 formulas, bounds, parameter validation, generator and PRNG |
| `src/lib/export` | Target-language syntax, data types and binary output |
| `src/lib/engine.ts`, `engine.worker.ts` and `engine-task.ts` | Worker lifecycle, calculation session and bounded previews |
| `src/lib/engine-protocol.ts` and `engine-transport.ts` | Message definitions, incremental updates and transferable buffers |
| `src/lib/engine-generation.ts`, `engine-samples.ts` and `engine-validation.ts` | Reconstruct the waveform, check samples and verify the exported file before accepting a reply |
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

Existing rights to the original project remain unchanged. See [third-party notices](THIRD_PARTY_NOTICES.md) for further details.

## Related projects

- [Fluxelier](https://github.com/mburgst/Fluxelier) — Mix video for the stage.
- [TrainerMenuKit](https://github.com/mburgst/TrainerMenuKit) — Build a joystick-driven menu.
