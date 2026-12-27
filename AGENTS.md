# BounceMe test files

- For one-off release checks, benchmarks and test series, run the whole batch with `node scripts/test-temp.mjs <executable> [arguments...]`. In JavaScript use `withTestDirectory` from `scripts/test-temp.mjs`.
- Put temporary archives, downloads, logs, browser installations and extracted sites under the supplied directory (`BOUNCEME_TEST_DIR` for commands). Wait for all jobs and close browsers before returning. Use one directory per run.
- Preserve `coverage/` and the existing `bounceme-tools` folder in the user's temp directory. Resolve any shared tools before starting the wrapper. Keep permanent reports outside the temporary directory.
- Never clean up by scanning for names or prefixes. The wrapper removes its own directory after success or failure.
