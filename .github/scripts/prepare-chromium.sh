#!/usr/bin/env bash
set -euo pipefail

# Chromium comparison only. Use the same Linux headless shell that the pinned
# Playwright installation launches by default. Keep the runner cache untouched.
version=161.0.8219.4
digest=5a72bbd73f9031eaca95a604d8e0c2a88286bf35109f2036928ca28c0152a430
root=$(mktemp -d "$RUNNER_TEMP/chromium.XXXXXXXX")
archive="$root/shell.zip"
url="https://storage.googleapis.com/chrome-for-testing-public/$version/linux64/chrome-headless-shell-linux64.zip"
curl --fail --silent --show-error --max-time 20 --output "$archive" "$url"
echo "$digest  $archive" | sha256sum --check --status
unzip -q "$archive" -d "$root/chromium_headless_shell-1260"

# Check host libraries, the exact version and a real download before making
# this installation available to the job. No application measurements here.
PLAYWRIGHT_BROWSERS_PATH="$root" node --input-type=module - "$version" <<'NODE'
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
const browser = await chromium.launch({ args: ['--disable-gpu'] });
try {
  assert.equal(browser.version(), process.argv[2]);
  const page = await browser.newPage();
  await page.setContent('<a download="probe.txt" href="data:text/plain,ready">Download</a>');
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator('a').click()]);
  assert.equal(await readFile(await file.path(), 'utf8'), 'ready');
} finally {
  await browser.close();
}
NODE

echo "PLAYWRIGHT_BROWSERS_PATH=$root" >> "$GITHUB_ENV"
echo "Verified Chromium headless shell $version"
