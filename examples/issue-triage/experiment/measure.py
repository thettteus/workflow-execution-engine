"""Scores the Issue Triage baseline on the validation split. Standard library only.

  measure.py label  --wee ./wee --workspace WS          transcribe maintainer labels as dataset reviews
  measure.py kev    --workspace WS --out kev.json       ask a local Kev server about each validation issue
  measure.py score  --workspace WS --report ID [--kev kev.json --csv validation.csv]

issues.csv holds the labels. The test split is refused everywhere.
"""
import argparse, csv, json, math, pathlib, subprocess, tempfile, time, urllib.request

HERE = pathlib.Path(__file__).parent
TYPES = ["bug", "feature", "docs", "other"]
DATASET, WORKER = "issue-triage", "classify-issue@1.0.0"
CRITERIA = {  # the rules of classify-issue.worker.yaml, word for word
    "bug": "something that exists behaves incorrectly, crashes, or regressed.",
    "feature": "a request for new behavior or a change to behavior that works as designed.",
    "docs": "the documentation is missing, wrong, or unclear, and the software itself is not the problem.",
    "other": "a question, a support request, or text too vague to place in the other three.",
}
MAX_ERROR, MIN_COVERAGE = 0.10, 0.50


def labels():
    return {r["url"]: r for r in csv.DictReader(open(HERE / "issues.csv"))}


def artifact(ws, digest):
    return json.loads((ws / "artifacts" / digest).read_bytes())


def manifest(ws):
    return json.loads((ws / "datasets" / DATASET / "versions" / "v1.json").read_text())


def validation(ws):
    want = labels()
    rows = [r for r in manifest(ws)["rows"] if r["split"] == "validation"]
    for r in rows:
        assert want[r["group"]]["split"] == "validation", f"{r['group']} is not a validation issue"
    return rows


def label(args):
    want = labels()
    def wee(*a):
        return subprocess.run([args.wee, "dataset", *a, "--workspace", str(args.workspace)], check=True, capture_output=True, text=True).stdout
    wee("create", DATASET, "--worker", WORKER, "--group-input", "issueUrl")
    corrections = {}
    tmp = pathlib.Path(tempfile.mkdtemp())
    for t in TYPES:
        corrections[t] = tmp / f"{t}.json"
        corrections[t].write_text(json.dumps({"type": t}))
    seen = set()
    for line in wee("examples", DATASET).splitlines():
        parts = line.split()
        url = next(p[6:] for p in parts if p.startswith("group="))
        seen.add(url)
        # Always a correction, even when the model agrees: the label is what the
        # maintainers said, and nobody reviewed the model's answer.
        reason = f"transcribed from the maintainers' GitHub label on {url}"
        wee("review", DATASET, parts[0], "correct", "--reason", reason, "--corrected", str(corrections[want[url]["type"]]))
    print(f"{len(seen)} labeled, {len(set(want) - seen)} without a successful run: {sorted(set(want) - seen)}")


def kev(args):
    out = []
    for r in validation(args.workspace):
        issue = json.loads(artifact(args.workspace, r["inputHashes"][0])["body"])
        body = {"model": "kev-latest", "state": {"title": issue["title"], "body": issue["body"]}, "questions": {"type": {
            "type": "choice", "instructions": "Which one type would a maintainer use to route this GitHub issue?", "criteria": CRITERIA}}}
        req = urllib.request.Request(args.url + "/v1/systemone", json.dumps(body).encode(), {"content-type": "application/json"})
        start = time.time()
        row = {"url": r["group"]}
        try:
            reply = json.load(urllib.request.urlopen(req, timeout=120))
            answer = reply["answers"]["type"]
            row |= {"value": answer["choice"], "probabilities": answer["probabilities"],
                    "inputTokens": reply["usage"]["input_tokens"], "outputTokens": reply["usage"]["output_tokens"]}
        except Exception as e:  # a failed case stays in the denominator
            row["error"] = str(e)
        row["latencyMs"] = round((time.time() - start) * 1000)
        out.append(row)
    pathlib.Path(args.out).write_text(json.dumps(out, indent=1))
    print(len(out), "issues,", sum("error" in r for r in out), "failed")


def wilson(k, n, z=1.96):
    if not n:
        return 0.0, 1.0
    p, d = k / n, 1 + z * z / n
    c, h = (p + z * z / (2 * n)) / d, z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return c - h, c + h


def summary(name, pairs, latencies, tokens):
    """pairs: (label, answer or None when invalid)."""
    n, k = len(pairs), sum(a == b for a, b in pairs)
    lo, hi = wilson(k, n)
    f1s = []
    print(f"\n{name}\n  accuracy {k}/{n} = {k/n:.1%} (95% interval {lo:.1%} to {hi:.1%}), valid answers {sum(b is not None for _, b in pairs)}/{n}")
    print("  label \\ answer " + "".join(f"{t:>9}" for t in TYPES + ["invalid"]) + "   recall  precision")
    for t in TYPES:
        row = [sum(a == t and b == u for a, b in pairs) for u in TYPES + [None]]
        tp, support, said = row[TYPES.index(t)], sum(row), sum(b == t for _, b in pairs)
        f1s.append(2 * tp / (support + said) if support + said else 0)
        print(f"  {t:<14}" + "".join(f"{c:>9}" for c in row) + f"{tp/support:>9.0%}" + (f"{tp/said:>11.0%}" if said else "          -"))
    ls = sorted(latencies)
    print(f"  macro F1 {sum(f1s)/len(f1s):.3f}, latency p50 {ls[len(ls)//2]} ms, p95 {ls[math.ceil(len(ls)*.95)-1]} ms, {sum(tokens)/n:.0f} tokens per issue")


def score(args):
    want = labels()
    group = {(r["executionId"], r["node"]): r["group"] for r in validation(args.workspace)}
    report = json.loads((args.workspace / "evaluations" / f"{args.report}.json").read_text())
    assert report["dataset"]["split"] == "validation", "this report was not measured on validation"
    print(f"dataset {report['dataset']['id']}@v{report['dataset']['version']} digest {report['dataset']['digest']}")
    models, answers = {}, {}
    for r in report["rows"]:
        models.setdefault(f"{r['provider']}:{r['model']}", []).append(r)
    for name, rows in models.items():
        got = {group[r["executionId"], r["node"]]: (r.get("values") or [None])[0] for r in rows}
        answers[name] = got
        summary(name, [(want[u]["type"], a if a in TYPES else None) for u, a in got.items()], [r["latencyMs"] for r in rows], [r["tokens"] for r in rows])
    train = [r["type"] for r in want.values() if r["split"] == "train"]
    majority = max(TYPES, key=train.count)
    n = len(group)
    print(f"\nalways {majority}: {sum(want[u]['type'] == majority for u in group.values())}/{n}")
    if not args.kev:
        return
    rows = json.loads(pathlib.Path(args.kev).read_text())
    summary("kev", [(want[r["url"]]["type"], r.get("value")) for r in rows], [r["latencyMs"] for r in rows],
            [r.get("inputTokens", 0) + r.get("outputTokens", 0) for r in rows])
    ok = [r for r in rows if "probabilities" in r]
    top = [(max(r["probabilities"].values()), r["value"] == want[r["url"]]["type"], r) for r in ok]
    brier = sum(sum((r["probabilities"][t] - (t == want[r["url"]]["type"])) ** 2 for t in TYPES) for r in ok) / len(ok)
    ece, bins = 0, []
    for i in range(5):
        b = [(p, c) for p, c, _ in top if i / 5 <= p and (p < (i + 1) / 5 or i == 4)]
        if b:
            conf, acc = sum(p for p, _ in b) / len(b), sum(c for _, c in b) / len(b)
            ece += len(b) / len(ok) * abs(conf - acc)
            bins.append(f"{i/5:.1f}-{(i+1)/5:.1f}: {len(b)} issues, confidence {conf:.2f}, right {acc:.2f}")
    print(f"  Brier {brier:.3f}, ECE {ece:.3f} over 5 bins ({'; '.join(bins)})")
    top.sort(key=lambda x: -x[0])
    for share in (0.25, 0.5, 0.75, 1):  # the most confident answers first
        kept = [c for _, c, _ in top[:round(share * len(rows))]]
        wrong = len(kept) - sum(kept)
        lo, hi = wilson(wrong, len(kept))
        print(f"  most confident {len(kept):>3}: wrong {wrong} = {wrong/len(kept):.0%} (95% interval {lo:.0%} to {hi:.0%})")
    answers["kev"] = {r["url"]: r.get("value") for r in rows}
    right = {n: {u: a == want[u]["type"] for u, a in got.items()} for n, got in answers.items()}
    for name in models:
        only_kev = sum(right["kev"][u] and not right[name][u] for u in right["kev"])
        only_other = sum(right[name][u] and not right["kev"][u] for u in right["kev"])
        n, d = len(rows), only_kev - only_other
        half = 1.96 * math.sqrt(only_kev + only_other - d * d / n) / n
        print(f"  same issues against {name}: {only_kev} right only in kev, {only_other} right only in the other,"
              f" difference {d/n:+.1%} (paired 95% interval {d/n-half:+.1%} to {d/n+half:+.1%})")
    if args.csv:
        probabilities = {r["url"]: r.get("probabilities", {}) for r in rows}
        with open(args.csv, "w", newline="") as f:
            w = csv.writer(f, lineterminator="\n")
            w.writerow(["url", "label", *answers, *(f"kev p({t})" for t in TYPES)])
            for u in sorted(right["kev"]):
                w.writerow([u, want[u]["type"], *(a.get(u) for a in answers.values()), *(probabilities[u].get(t) for t in TYPES)])
    best = None
    for th in sorted({p for p, _, _ in top}):
        kept = [c for p, c, _ in top if p >= th]
        if 1 - sum(kept) / len(kept) <= MAX_ERROR:
            best = (th, kept)
            break
    if best:
        th, kept = best
        wrong = len(kept) - sum(kept)
        lo, hi = wilson(wrong, len(kept))
        print(f"  deferral at confidence >= {th:.3f}: answers {len(kept)}/{len(rows)} = {len(kept)/len(rows):.0%}, wrong {wrong}/{len(kept)} (95% interval {lo:.0%} to {hi:.0%})"
              f" -> {'meets' if len(kept)/len(rows) >= MIN_COVERAGE else 'misses'} the {MIN_COVERAGE:.0%} coverage rule")
        bugs = [(p, r) for p, _, r in top if want[r["url"]]["type"] == "bug"]
        print(f"  bugs: {sum(p >= th and r['value']=='bug' for p, r in bugs)} right, {sum(p >= th and r['value']!='bug' for p, r in bugs)} wrong, {sum(p < th for p, _ in bugs)} deferred")
    else:
        print(f"  no threshold keeps the error at or below {MAX_ERROR:.0%}")


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("command", choices=["label", "kev", "score"])
    ap.add_argument("--workspace", type=pathlib.Path, required=True)
    ap.add_argument("--wee", default="./wee")
    ap.add_argument("--url", default="http://127.0.0.1:8009")
    ap.add_argument("--out", default="kev.json")
    ap.add_argument("--report")
    ap.add_argument("--kev")
    ap.add_argument("--csv", help="write one row per issue with every answer")
    args = ap.parse_args()
    {"label": label, "kev": kev, "score": score}[args.command](args)
