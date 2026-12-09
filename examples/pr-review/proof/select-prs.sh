#!/usr/bin/env bash
# Picks the proof's pull requests from repos.txt and writes prs.tsv with every
# PR it looked at, whether it was included, and why. No model is called.
#
#   select-prs.sh [--per-repo 2] [--min-lines 0] [--max-lines 300] [--max-files 6] [--scan 30] [--max-total 0] [--any-language]
#
# A PR is included when it is merged, not a draft, not opened by a bot, changes
# only .go files (any file with --any-language), and changes between --min-lines and --max-lines (additions
# plus deletions) in at most --max-files files. Each repository contributes at most --per-repo PRs, newest first
# among its last --scan closed PRs, and selection stops once --max-total PRs
# are included (0: no total limit), taking repositories in repos.txt order. Set GITHUB_AUTH_HEADER ("Bearer <token>")
# to raise GitHub's anonymous limit of 60 requests an hour. PROOF_DIR names the
# folder holding repos.txt and prs.tsv (default: this one).
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
dir=${PROOF_DIR:-$here}
per_repo=2 min_lines=0 max_lines=300 max_files=6 scan=30 max_total=0 ext=.go
while [ $# -gt 0 ]; do
  [ "$1" = --any-language ] && { ext=""; shift; continue; }
  [ $# -ge 2 ] || { echo "$1 needs a value" >&2; exit 3; }
  case $1 in
    --per-repo) per_repo=$2 ;;
    --min-lines) min_lines=$2 ;;
    --max-lines) max_lines=$2 ;;
    --max-files) max_files=$2 ;;
    --scan) scan=$2 ;;
    --max-total) max_total=$2 ;;
    *) echo "unknown argument: $1" >&2; exit 3 ;;
  esac
  shift 2
done
command -v jq >/dev/null || { echo "jq is required" >&2; exit 3; }
[ -f "$dir/repos.txt" ] || { echo "write $dir/repos.txt first: one owner/repo per line" >&2; exit 3; }

api() {
  local auth=()
  [ -n "${GITHUB_AUTH_HEADER:-}" ] && auth=(-H "Authorization: $GITHUB_AUTH_HEADER")
  curl -sSf ${auth[@]+"${auth[@]}"} -H 'Accept: application/vnd.github+json' "https://api.github.com/$1" ||
    { echo "GitHub request failed: $1 (rate limit? set GITHUB_AUTH_HEADER)" >&2; exit 1; }
}

out=$dir/prs.tsv
{
  echo "# Selected $(date -u +%Y-%m-%dT%H:%M:%SZ) by select-prs.sh --per-repo $per_repo --min-lines $min_lines --max-lines $max_lines --max-files $max_files --scan $scan --max-total $max_total$([ -z "$ext" ] && echo " --any-language")"
  printf 'decision\treason\tpr\turl\tfiles\tlines\tmerged_at\tmerge_sha\n'
  total=0
  grep -vE '^\s*(#|$)' "$dir/repos.txt" | while read -r repo; do
    [ "$max_total" -eq 0 ] || [ "$total" -lt "$max_total" ] || break
    taken=0
    # GitHub caps one page at 100. Fetch enough pages to honor --scan instead
    # of silently examining only the newest page (which can contain mostly
    # unmerged PRs in a busy repository).
    pages=$(( (scan + 99) / 100 ))
    closed=$(for page in $(seq 1 "$pages"); do
      api "repos/$repo/pulls?state=closed&per_page=100&page=$page"
    done | jq -s --argjson scan "$scan" 'add | .[0:$scan]')
    while IFS=$'\t' read -r n url merged draft bot sha; do
      [ "$taken" -lt "$per_repo" ] || break
      [ "$max_total" -eq 0 ] || [ "$total" -lt "$max_total" ] || break
      pr="$repo#$n" reason=""
      if [ "$merged" = "-" ]; then reason="not merged"
      elif [ "$draft" = "true" ]; then reason="draft"
      elif [ "$bot" = "Bot" ]; then reason="opened by a bot"
      fi
      if [ -n "$reason" ]; then
        printf 'exclude\t%s\t%s\t%s\t-\t-\t%s\t%s\n' "$reason" "$pr" "$url" "$merged" "$sha"
        continue
      fi
      changed=$(api "repos/$repo/pulls/$n/files?per_page=100")
      read -r files lines other < <(jq -r '[length, (map(.additions + .deletions) | add // 0),
                (map(.filename | select($ext != "" and (endswith($ext) | not))) | join(",") | if . == "" then "-" else . end)] | @tsv' --arg ext "$ext" <<<"$changed")
      if [ "$other" != "-" ]; then reason="changes files other than $ext: $other"
      elif [ "$files" -gt "$max_files" ]; then reason="$files files > $max_files"
      elif [ "$lines" -gt "$max_lines" ]; then reason="$lines lines > $max_lines"
      elif [ "$lines" -eq 0 ]; then reason="empty diff"
      elif [ "$lines" -lt "$min_lines" ]; then reason="$lines lines < $min_lines"
      fi
      if [ -n "$reason" ]; then
        printf 'exclude\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$reason" "$pr" "$url" "$files" "$lines" "$merged" "$sha"
      else
        printf 'include\t-\t%s\t%s\t%s\t%s\t%s\t%s\n' "$pr" "$url" "$files" "$lines" "$merged" "$sha"
        taken=$((taken + 1)) total=$((total + 1))
      fi
    done < <(jq -r '.[] | [.number, .html_url, (.merged_at // "-"), .draft, .user.type, (.merge_commit_sha // "-")] | @tsv' <<<"$closed")
    [ "$taken" -ge "$per_repo" ] || [ "$total" -eq "$max_total" ] || echo "note: $repo has only $taken eligible PRs in its last $scan" >&2
  done
} >"$out"

echo "wrote $out: $(grep -c '^include' "$out") included, $(grep -c '^exclude' "$out") excluded"
