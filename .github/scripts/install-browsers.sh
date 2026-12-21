#!/usr/bin/env bash
set -euo pipefail

# Reserve time for the actual tests if an Ubuntu mirror or browser download stalls.
install_browsers() {
  timeout --kill-after=15s 180s npx playwright install --with-deps chromium firefox webkit --only-shell
}

if ! install_browsers; then
  echo "::warning::Browser installation failed or timed out. Retrying once."
  sleep 5
  install_browsers
fi
