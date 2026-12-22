#!/usr/bin/env bash
set -euo pipefail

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
