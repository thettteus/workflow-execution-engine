#!/usr/bin/env bash
# Writes REPORT.md from a kept `wee eval` report, the PR selection, the
# integrity check, and saved ground-truth annotations. Calls no model.
#
#   render-report.sh [REPORT.json] [--workspace DIR] [--prs FILE] [--out FILE] [-- CHECK_ARGS...]
#
# Without REPORT.json it uses the newest scorecard in the workspace. Arguments
# after -- go to check-reference-runs.sh, such as --reference or --min.
# PROOF_DIR names the folder holding the proof's data (default: this one).
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../../.." && pwd)
dir=${PROOF_DIR:-$here}
ws=$dir/workspace prs=$dir/prs.tsv out=$dir/REPORT.md notes=$dir/annotations.tsv report="" check_args=()
while [ $# -gt 0 ]; do
  case $1 in
    --workspace) ws=${2:?}; shift ;;
    --prs) prs=${2:?}; shift ;;
    --out) out=${2:?}; shift ;;
    --) shift; check_args=("$@"); break ;;
    -*) echo "unknown argument: $1" >&2; exit 3 ;;
    *) report=$1 ;;
  esac
  shift
done
command -v jq >/dev/null || { echo "jq is required" >&2; exit 3; }
if [ -z "$report" ]; then
  reports=("$ws"/evaluations/*.json)
  if [ -f "${reports[0]}" ]; then
    report=$(jq -nr '[inputs | select(type == "object" and has("rows") and has("scores")) | .id as $id
      | {createdAt, canonical: (input_filename | endswith("/" + $id + ".json")), path: input_filename}]
      | sort_by(.createdAt, .canonical) | last | .path // empty' "${reports[@]}")
  fi
fi
[ -f "${report:-}" ] || { echo "no eval report under $ws/evaluations: run wee eval first" >&2; exit 3; }

# rel PATH BASE: links in REPORT.md are relative to it; commands, to the repo root.
rel() { python3 -c 'import os,sys; print(os.path.relpath(sys.argv[1], sys.argv[2]))' "$1" "$2"; }

outputs=$(jq -r '.rows[] | .referenceHash, (.outputHash // empty)' "$report" | sort -u | while read -r h; do
  printf '%s\t' "$h"; jq -c . "$ws/artifacts/$h"
done | jq -Rs 'split("\n") | map(select(. != "") | split("\t") | {(.[0]): (.[1] | fromjson)}) | add // {}')

# executionId -> owner/repo#N, normalized as check-reference-runs.sh does.
prmap=$(for dir in "$ws"/executions/*/; do
  printf '%s\t' "$(basename "$dir")"
  jq -r '.inputs.prUrl // ""' "$dir/snapshot.json" |
    sed -nE 's#^https://(api\.)?github\.com/(repos/)?([^/]+)/([^/]+)/pulls?/([0-9]+).*#\3/\4\#\5#p' | tr 'A-Z' 'a-z'
  echo
done | jq -Rs 'split("\n") | map(select(. != "") | split("\t") | select(.[1] != "") | {(.[0]): .[1]}) | add // {}')

selection=$(jq -Rs 'split("\n") as $l
  | ($l | map(select(startswith("include\t") or startswith("exclude\t")) | split("\t"))) as $r
  | { header: ($l | map(select(startswith("# "))) | first // ""),
      included: ($r | map(select(.[0] == "include")) | length),
      excluded: ($r | map(select(.[0] == "exclude")) | length),
      reasons: ($r | map(select(.[0] == "exclude") | .[1] | sub(": .*"; "") | sub("^[0-9]+ files > .*"; "too many files")
                   | sub("^[0-9]+ lines > .*"; "too many lines") | sub("^[0-9]+ lines < .*"; "too few lines"))
                   | group_by(.) | map({(.[0]): length}) | add // {}),
      urls: ($r | map({(.[2] | ascii_downcase): .[3]}) | add // {}) }' "$prs")

# Canonical annotations take precedence over the legacy TSV.
annotations='{}'
report_id=$(jq -r '.id' "$report")
saved_notes="$ws/evaluations/annotations/$report_id.json"
if [ -f "$saved_notes" ]; then
  annotations=$(jq 'map({
    ([.executionId, .node] | join("/")): {
      verdict: ({A: "approve", B: "comment", C: "request-changes"}[.expected] // .expected),
      provenance: .source,
      note: .reason
    }
  }) | add // {}' "$saved_notes")
elif [ -f "$notes" ]; then
  annotations=$(jq -Rs 'split("\n") | map(select(test("^\\s*(#|$)") | not) | split("\t")
    | {(.[0]): {verdict: (.[1] // ""), provenance: (.[2] // ""), note: (.[3] // "")}}) | add // {}' "$notes")
fi

set +e
check=$(WEE=${WEE:-$root/wee} "$here/check-reference-runs.sh" --workspace "$ws" ${check_args[@]+"${check_args[@]}"} 2>&1)
check_ok=$?
set -e

commit=$(git -C "$root" rev-parse --short HEAD)
git -C "$root" diff --quiet HEAD -- core cli || commit="$commit (with uncommitted changes)"

jq -n --argjson report "$(cat "$report")" --argjson outputs "$outputs" --argjson prs "$prmap" \
  --argjson selection "$selection" --argjson annotations "$annotations" \
  --arg check "$check" --argjson ok "$([ $check_ok -eq 0 ] && echo true || echo false)" \
  --arg commit "$commit" --arg reportPath "$(rel "$report" "$(dirname "$out")")" --arg workspace "$(rel "$ws" "$root")" \
  '{report: $report, outputs: $outputs, prs: $prs, urls: $selection.urls, selection: $selection,
    annotations: $annotations, check: {text: $check, ok: $ok}, commit: $commit,
    reportPath: $reportPath, workspace: $workspace}' | jq -r -f "$here/report.jq" >"$out"
echo "wrote $out from $(rel "$report" "$root")"
