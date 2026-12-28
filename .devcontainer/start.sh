#!/usr/bin/env bash
# Starts WEE with the example templates, and leaves it running.
set -euo pipefail
cd "$(dirname "$0")/.."

args=(--templates examples/templates --ui-dir ui/dist)
# GitHub Codespaces gives the port an address of its own.
if [ -n "${CODESPACE_NAME:-}" ]; then
  args+=(--public-url "https://$CODESPACE_NAME-7676.$GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN")
fi

# Codespaces puts a token of the repository in the environment. No step gets it.
unset GITHUB_TOKEN
mkdir -p .workflow
nohup ./wee serve "${args[@]}" > .workflow/serve.log 2>&1 &

for _ in $(seq 50); do
  if curl -fso /dev/null http://127.0.0.1:7676/; then
    echo "WEE is running. If no page opened, choose the WEE port in the Ports tab."
    exit 0
  fi
  sleep 0.2
done
cat .workflow/serve.log
exit 1
