#!/usr/bin/env bash
# Runs pr-review on every PR prs.tsv includes, with the reference model, into
# this proof's own workspace. A PR that already has a succeeded run is skipped,
# so the script can be re-run after an interruption. Without --yes it prints the
# plan and spends nothing.
#
#   run-reference.sh [--reference openai:gpt-4.1] [--max-cost 0.40] [--workspace DIR] [--prs FILE] [--yes]
#
# Spend guard: a run starts only while recorded spend plus the workflow's own
# per-run budget (maxCostUsd) stays within --max-cost. PROOF_DIR names the
# folder holding prs.tsv and workspace/ (default: this one).
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../../.." && pwd)
dir=${PROOF_DIR:-$here}
ws=$dir/workspace prs=$dir/prs.tsv ref=openai:gpt-4.1 cap=0.40 yes=0 wee=${WEE:-$root/wee}
while [ $# -gt 0 ]; do
  case $1 in
    --yes) yes=1; shift; continue ;;
    --reference) ref=${2:?} ;;
    --max-cost) cap=${2:?} ;;
    --workspace) ws=${2:?} ;;
    --prs) prs=${2:?} ;;
    *) echo "unknown argument: $1" >&2; exit 3 ;;
  esac
  shift 2
done
command -v jq >/dev/null || { echo "jq is required" >&2; exit 3; }
[ -x "$wee" ] || { echo "no wee binary at $wee: run make build at the repo root, or set WEE" >&2; exit 3; }
workflow=$here/../workflow.yaml
per_run=$(awk '/maxCostUsd:/ { print $2 }' "$workflow")

spent() {
  { find "$ws/executions" -name events.jsonl -exec cat {} + 2>/dev/null || true; } |
    jq -rs '[.[] | select(.type == "WorkerFinished" or .type == "Failure") | .payload.costUsd // 0] | add // 0'
}
# URLs with a succeeded run in this workspace.
done_urls() {
  for dir in "$ws"/executions/*/; do
    [ -f "$dir/events.jsonl" ] || continue
    grep -q '"state":"succeeded"' "$dir/events.jsonl" && jq -r '.inputs.prUrl' "$dir/snapshot.json"
  done
}

todo=$(comm -23 <(awk -F'\t' '$1 == "include" { print $4 }' "$prs" | sort -u) <(done_urls | sort -u))
n=$(grep -c . <<<"$todo" || true)
echo "reference $ref, workspace $ws"
echo "$n PRs to run, US\$ $(spent) already recorded, cap US\$ $cap, up to US\$ $per_run per run"
[ "$yes" -eq 1 ] || { echo "nothing run: pass --yes to spend"; exit 0; }
[ "$n" -gt 0 ] || exit 0

mkdir -p "$ws"
for url in $todo; do
  s=$(spent)
  if awk -v s="$s" -v p="$per_run" -v c="$cap" 'BEGIN { exit !(s + p > c) }'; then
    echo "stopped: US\$ $s spent, another run could pass the US\$ $cap cap"
    exit 2
  fi
  echo "== $url"
  "$wee" run "$workflow" --workspace "$ws" --cache off --model "$ref" --input "prUrl=$url" ||
    echo "   run failed (exit $?); it stays recorded and is retried next time"
done
echo "recorded spend now US\$ $(spent)"
