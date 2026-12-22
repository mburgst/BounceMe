#!/usr/bin/env bash
set -euo pipefail

# The prebuilt image avoids a long apt transaction on each fresh runner.
# Fall back to the installed Playwright CLI if the version changes or the
# registry is unavailable. Test failures are never retried here.
version=$(node -p "require('playwright/package.json').version")
image='mcr.microsoft.com/playwright:v1.66.1-noble@sha256:6e51ecafc37cbc4a35e851b5610767561f89e7f0de7d2e91032b74a24f854199'
if [[ "$version" == 1.66.1 && -n "${GITHUB_ENV:-}" ]] && command -v docker >/dev/null &&
   timeout --kill-after=10s 150s docker pull "$image" &&
   BOUNCEME_PLAYWRIGHT_IMAGE="$image" timeout --kill-after=10s 60s bash .github/scripts/run-browser-tests.sh \
     --input-type=module -e '
       import { chromium, firefox, webkit } from "playwright";
       import { execFileSync } from "node:child_process";
       // Only the performance job downloads and extracts reference builds.
       if (process.argv[1] === "verify") {
         execFileSync("curl", ["--version"]);
         execFileSync("python3", ["-c", "import zipfile, zlib"]);
       }
       for (const engine of [chromium, firefox, webkit]) {
         const browser = await engine.launch();
         await browser.close();
       }
     ' "${GITHUB_JOB:-verify}"; then
  echo "BOUNCEME_PLAYWRIGHT_IMAGE=$image" >> "$GITHUB_ENV"
  echo "Using preinstalled Playwright $version browsers"
  exit 0
fi
echo "::notice::Using native Playwright setup"

# The privileged package manager may outlive a timed-out npx process. Give it
# its own budget and never start a second apt transaction on the same runner.
timeout --kill-after=15s 360s npx playwright install-deps chromium firefox webkit

install_browsers() {
  timeout --kill-after=15s 180s npx playwright install chromium firefox webkit --only-shell
}

if ! install_browsers; then
  echo "::warning::Browser installation failed or timed out. Retrying once."
  sleep 5
  install_browsers
fi
