# Mathematical references and compatibility fixtures

`pattern-reference.json` contains **7,380 raw waveform values** for all 45
patterns, evaluated with Node.js from the original STYLE SineToy JavaScript
catalog retained in BounceMe's original source. It includes the source hash and
the Node version used for generation. The JSON contains numerical data and
provenance, not the original third-party formula source.

Formula/name attribution: [STYLE SineToy](https://sinetoy.c64.style/), also
identified by the [archived page](https://web.archive.org/web/20201112033150/https://sinetoy.c64.style/).

The 164 phases per pattern include regular samples, noninteger phases, negative
and large values, and the adjacent representable values around 0, 45, 90, 135
and 180 phase units. The input is normalized into `[0,180)` before evaluating the
original expression, matching the public generator contract. The tests compare
the current TypeScript formulas with these independent values using an absolute
tolerance of `3e-12`.

Version 2.0.6 deliberately corrects one captured boundary value. The historical
normalization rounded `−Number.MIN_VALUE` to phase 180, so Square returned `+1`.
The current normalization preserves the negative side before the wrap and
returns `−1`. The original JSON remains unchanged: 7,379 values still match
within the existing tolerance, and `core.test.ts` names and verifies exactly this
one exception while pinning the original source hash and normalization text.
This distinguishes a corrected historical artifact from a changed reference.

Phase-boundary verification interprets the parsed phase as its stored binary64
Number and the integer cycle position as an exact rational offset. It does not
recover original decimal input text or provide arbitrary-precision waveform
evaluation. See `tests/phase.test.ts` and `verification/phase-boundary-review.json`
for the targeted checks and their independent oracle.

`extrema-reference.json` records the previously verified continuous raw bounds:
90-digit arithmetic, independently spaced scans with 1,440 and 1,537 intervals,
and outward rounding to twelve decimal places. Elementary/piecewise patterns use
analytic bounds. This is numerical verification rather than a formal
interval-arithmetic proof. The web tests also sample all raw functions at 8,192
points per period and check output ranges across 360 generator scenarios.

The deterministic-noise golden vectors in `core.test.ts` were independently
computed using arbitrary-precision integer arithmetic with explicit uint32
masking and exact rational ties-to-even rounding. They cover zero, positive,
negative and extreme signed 32-bit seeds, and the historical Ivory noise ordering.

## Generator compatibility fixtures

`generator-streaming-reference.json` was captured **before** the sample-by-sample
generator refactor, using version 2.0.2 at commit
`12ef5e59ed32d3e273a6a2c32b7950fa29da53c8`. Its 181 deterministic scenarios cover
all 45 patterns, seeded noise, mixing, delta output and the maximum 999999 samples.
Each SHA-256 digest covers `values`, `absoluteValues`, `pattern1Values` and
`pattern2Values`, serialized in that order as little-endian signed Int32 values.
The regression test verifies that the new generator preserves the previous
outputs bit for bit. These are compatibility fixtures from the previous
implementation, not an independent mathematical proof of those outputs.

## Export compatibility fixtures

`export-streaming-reference.json` was captured before the bounded text-encoding
refactor from version 2.0.7 at commit
`da2406b5104ecff48c6b5d488038b6f9b997e2b4`. Its 26 cases cover all ten formats and
both number bases at 8193 signed-byte samples, plus Java Int32 at 4097 samples
and C UInt16/Int32 at 8193 samples. The file records deterministic sample recipes,
complete source/byte hashes, limited-preview hashes and export metadata.

`export-streaming.test.ts` checks these immutable outputs alongside direct API
mutation/detachment behavior and UTF-8 encoding. These fixtures prove preservation
of the captured output, not independent correctness of every target-language
syntax. Historical compiler checks retain their original release scope in
`docs/VERIFICATION.md`.

The normal test command is `npm test`. All application code and tests run with
JavaScript/TypeScript and Node. There is no .NET, Python, backend server or WebAssembly
dependency.
