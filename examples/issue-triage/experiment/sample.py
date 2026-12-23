"""Draws issues.csv from public GitHub issues. Standard library only, no credentials.

  sample.py --cache raw.json --out issues.csv

The search results are saved to --cache and reused when that file exists. GitHub returns the
newest 100 issues per label, so a new search gives a different sample; issues.csv is the record.
"""
import argparse, collections, csv, json, pathlib, random, re, time, urllib.parse, urllib.request

LABELS = {  # repository: {type: maintainer label}
    "cli/cli": {"bug": "bug", "feature": "enhancement", "docs": "docs"},
    "junegunn/fzf": {"bug": "bug", "feature": "enhancement", "other": "question"},
    "BurntSushi/ripgrep": {"bug": "bug", "feature": "enhancement", "docs": "doc", "other": "question"},
    "astral-sh/ruff": {"bug": "bug", "docs": "documentation", "other": "question"},
    "spf13/cobra": {"bug": "kind/bug", "feature": "kind/feature", "docs": "kind/documentation", "other": "kind/support"},
    "gohugoio/hugo": {"bug": "Bug", "feature": "Enhancement", "docs": "Docs", "other": "Question"},
}
TYPE = {label.lower(): t for by_type in LABELS.values() for t, label in by_type.items()}
DROP = re.compile(r"duplicate|invalid|spam|slop|suspect|triage|bot:|auto-bugfix|needs", re.I)
WANT = {"train": 60, "validation": 30, "test": 30}  # per type
SEED = 17


def fetch():
    out = {}
    for repo, by_type in LABELS.items():
        for label in by_type.values():
            query = {"q": f'repo:{repo} is:issue label:"{label}"', "sort": "created", "order": "desc", "per_page": 100}
            req = urllib.request.Request("https://api.github.com/search/issues?" + urllib.parse.urlencode(query),
                                         headers={"User-Agent": "wee-experiment", "Accept": "application/vnd.github+json"})
            for x in json.load(urllib.request.urlopen(req, timeout=30))["items"]:
                out[x["html_url"]] = {"title": x["title"], "body": x["body"], "created_at": x["created_at"],
                                      "labels": [l["name"] for l in x["labels"]],
                                      "user_type": x["user"]["type"] if x["user"] else None}
            time.sleep(6.5)  # the search API allows 10 requests a minute without credentials
    return out


def usable(raw):
    seen = set()
    for url, x in raw.items():
        types = {TYPE[l.lower()] for l in x["labels"] if l.lower() in TYPE}
        body, title = (x["body"] or "").strip(), re.sub(r"\W+", " ", x["title"].lower()).strip()
        if (len(types) != 1 or any(DROP.search(l) for l in x["labels"]) or x["user_type"] != "User"
                or len(body) < 40 or len(x["title"]) + len(body) > 8000 or title in seen):
            continue
        seen.add(title)
        yield x["created_at"], url, types.pop()


def mentions(raw, url):
    text, repo = raw[url]["title"] + " " + (raw[url]["body"] or ""), "/".join(url.split("/")[3:5])
    return ({f"https://github.com/{repo}/issues/{n}" for n in re.findall(r"(?<![\w/&])#(\d+)\b", text)}
            | set(re.findall(r"https://github\.com/[\w.-]+/[\w.-]+/issues/\d+", text)))


def split(opened):
    return "train" if opened < "2024" else "validation" if opened < "2026" else "test"


def pick(raw):
    rnd, pool = random.Random(SEED), collections.defaultdict(lambda: collections.defaultdict(list))
    for opened, url, t in usable(raw):
        pool[split(opened), t][url.split("/")[4]].append((opened, url, t))
    picked, chosen, mentioned = [], set(), set()
    for key in sorted(pool):
        repos, got = pool[key], 0
        for r in sorted(repos):
            rnd.shuffle(repos[r])
        while got < WANT[key[0]] and any(repos.values()):
            for r in sorted(repos):
                while repos[r]:
                    issue = repos[r].pop()
                    refs = mentions(raw, issue[1])
                    if issue[1] in mentioned or refs & chosen:
                        continue
                    chosen.add(issue[1])
                    mentioned |= refs - {issue[1]}
                    picked.append((issue[1], issue[0], issue[2], key[0]))
                    got += 1
                    break
                if got == WANT[key[0]]:
                    break
    return sorted(picked, key=lambda p: (p[1], p[0]))


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--cache", type=pathlib.Path, default="raw.json")
    ap.add_argument("--out", default="issues.csv")
    args = ap.parse_args()
    if not args.cache.exists():
        args.cache.write_text(json.dumps(fetch()))
    rows = pick(json.loads(args.cache.read_text()))
    with open(args.out, "w", newline="") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(["url", "opened", "type", "split"])
        w.writerows(rows)
    print(len(rows), "issues")
