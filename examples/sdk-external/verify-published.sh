#!/bin/sh
# Runs the SDK quickstart against a published version from an empty directory:
# no checkout, no replace directive, no go.work, no credentials (REQ-SDK-10).
# Usage: verify-published.sh v0.1.0
set -eu
version=${1:?usage: verify-published.sh <version>}
module=github.com/thettteus/workflow-execution-engine
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
cd "$dir"
export GOWORK=off GOFLAGS=-mod=mod
unset OPENAI_API_KEY ANTHROPIC_API_KEY

start=$(date +%s)
go mod init example.com/wee-quickstart
curl -fsSLO "https://raw.githubusercontent.com/thettteus/workflow-execution-engine/$version/examples/sdk-external/main.go"
go get "$module@$version"
go mod tidy
go run . -approve | tee run.log
end=$(date +%s)

grep -q '^classification: bug$' run.log
grep -q '^succeeded: ' run.log
if grep -q '^replace' go.mod; then echo "go.mod has a replace directive" >&2; exit 1; fi
resolved=$(go list -m -f '{{.Version}}' "$module")
case $version in v*) [ "$resolved" = "$version" ] || { echo "resolved $resolved, want $version" >&2; exit 1; } ;; esac
echo "verified $module@$resolved with $(go version) in $((end - start))s"
