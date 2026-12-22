#!/usr/bin/env bash
set -euo pipefail

# The image contains matching browser engines and system libraries. Keep the
# runner's project, Node version and downloaded release. Pass no GitHub tokens.
if [[ -z "${BOUNCEME_PLAYWRIGHT_IMAGE:-}" ]]; then
  exec node "$@"
fi
mounts=(-v "$PWD:$PWD" -v "$(command -v node):/usr/local/bin/node:ro")
# Only verify extracts reference ZIPs in the container. Both sides use
# Ubuntu 24.04, so the runner can supply its system Python read-only.
if [[ "${GITHUB_JOB:-verify}" == verify ]]; then
  python=$(readlink -f /usr/bin/python3)
  stdlib=$("$python" -c 'import sysconfig; print(sysconfig.get_path("stdlib"))')
  mounts+=(-v "$python:/usr/bin/python3:ro" -v "$stdlib:$stdlib:ro" -e PYTHONDONTWRITEBYTECODE=1)
fi
if [[ -n "${BOUNCEME_RELEASES:-}" ]]; then
  mounts+=(-v "$BOUNCEME_RELEASES:$BOUNCEME_RELEASES:ro" -e BOUNCEME_RELEASES)
fi
if [[ -d "$RUNNER_TEMP/site" ]]; then
  mounts+=(-v "$RUNNER_TEMP/site:$RUNNER_TEMP/site:ro")
fi

exec docker run --rm --init --shm-size=1g --user "$(id -u):$(id -g)" -e HOME=/tmp \
  -w "$PWD" "${mounts[@]}" "$BOUNCEME_PLAYWRIGHT_IMAGE" /usr/local/bin/node "$@"
