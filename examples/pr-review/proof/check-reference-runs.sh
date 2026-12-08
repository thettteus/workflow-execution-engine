#!/usr/bin/env bash
# Checks the reference runs behind a `wee eval` scorecard (M2.14 proof): enough
# pr-review runs answered by the reference model finished on distinct pull
# requests with a real diff, their recorded spend stays within the cap, and
# `wee replay` verifies every hash chain. Needs jq and a built wee.
#
#   check-reference-runs.sh [--workspace proof/workspace] \
#     [--reference openai:gpt-4.1] [--min 15] [--max-cost 0.40]
#
# Exit 0 when every check passes, 1 when one fails, 3 on bad arguments.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
ws=${PROOF_DIR:-$here}/workspace ref=openai:gpt-4.1 min=15 max=0.40 wee=${WEE:-$here/../../../wee}
while [ $# -gt 0 ]; do
  case $1 in
    --workspace) ws=$2 ;;
    --reference) ref=$2 ;;
    --min) min=$2 ;;
    --max-cost) max=$2 ;;
    *) echo "unknown argument: $1" >&2; exit 3 ;;
  esac
  [ $# -ge 2 ] || { echo "$1 needs a value" >&2; exit 3; }
  shift 2
done
command -v jq >/dev/null || { echo "jq is required" >&2; exit 3; }
[ -d "$ws/executions" ] || { echo "no executions under $ws" >&2; exit 3; }

# One line per pr-review run whose review step was answered (or failed) on $ref:
# id, pull request, final state, fetch-diff HTTP status, review input hashes, spend.
summarize='
  (map(select(.nodeId == "review" and (.type == "WorkerFinished" or .type == "Failure")))
     | last | .payload // {}) as $review
  # The event names the model; a run stopped before the call falls back to the
  # model its snapshot recorded for the step, as wee eval does.
  | (if $review.model then "\($review.provider // "openai"):\($review.model)" else $planned end) as $model
  | select(.[0].payload.workflow == "pr-review" and $model == $ref)
  | [ .[0].executionId,
      $pr,
      (map(select(.type == "ExecutionFinished")) | last | .payload.state // "unfinished"),
      (map(select(.type == "ToolResult" and .nodeId == "fetch-diff")) | last | .payload.output.status // "none" | tostring),
      ($review.contextHashes // [] | join(",") | if . == "" then "none" else . end),
      (map(select(.type == "WorkerFinished" or .type == "Failure") | .payload.costUsd // 0) | add // 0) ]
  | @tsv'

rows=$(for dir in "$ws"/executions/*/; do
  [ -f "$dir/events.jsonl" ] || continue
  # owner/repo#N, whichever GitHub URL form the run was given.
  pr=$(jq -r '.inputs.prUrl // ""' "$dir/snapshot.json" 2>/dev/null |
    sed -nE 's#^https://(api\.)?github\.com/(repos/)?([^/]+)/([^/]+)/pulls?/([0-9]+).*#\3/\4\#\5#p' | tr 'A-Z' 'a-z')
  planned=$(jq -r '(.workflow.nodes[] | select(.id == "review") | .worker) as $w
    | .workers[$w].model | "\(.provider // "openai"):\(.model)"' "$dir/snapshot.json" 2>/dev/null || true)
  jq -rs --arg ref "$ref" --arg pr "${pr:-unknown}" --arg planned "$planned" "$summarize" "$dir/events.jsonl"
done)

[ -n "$rows" ] || { echo "no pr-review runs answered by $ref under $ws" >&2; exit 1; }

printf '%-40s %-36s %-10s %-5s %-10s %s\n' EXECUTION "PULL REQUEST" STATE HTTP COST CHAIN
broken=0
while IFS=$'\t' read -r id pr state status input cost; do
  if "$wee" replay "$id" --workspace "$ws" 2>&1 | grep -q 'integrity: hash chain verified'; then
    chain=verified
  else
    chain=FAILED; broken=$((broken + 1))
  fi
  printf '%-40s %-36s %-10s %-5s %-10.6f %s\n' "$id" "$pr" "$state" "$status" "$cost" "$chain"
done <<<"$rows"

# A run counts when it succeeded on a real diff; spend counts every run.
read -r runs ok prs inputs total < <(awk -F'\t' '
  { n++; total += $6 }
  $3 == "succeeded" && $4 == "200" { ok++; prs[$2]; if ($5 != "none") inputs[$5] }
  END { printf "%d %d %d %d %.8f\n", n, ok, length(prs), length(inputs), total }' <<<"$rows")

echo
echo "reference:        $ref"
echo "runs:             $runs ($ok succeeded on a fetched diff)"
echo "pull requests:    $prs distinct (need $min)"
echo "review inputs:    $inputs distinct"
echo "recorded spend:   US\$ $total (cap US\$ $max)"
echo "hash chains:      $((runs - broken)) of $runs verified"

fail=0
[ "$prs" -ge "$min" ] || { echo "FAIL: $prs distinct pull requests, need $min"; fail=1; }
awk -v t="$total" -v m="$max" 'BEGIN { exit !(t <= m) }' || { echo "FAIL: spend over the cap"; fail=1; }
[ "$broken" -eq 0 ] || { echo "FAIL: $broken hash chain(s) did not verify"; fail=1; }
[ "$fail" -eq 0 ] && echo "PASS"
exit "$fail"
