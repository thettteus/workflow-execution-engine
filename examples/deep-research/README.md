# Deep Research

Give it a question and get a short report from published papers, with papers for and against and an address for each one.
A model that answers alone can invent a paper. Here every source comes from a search that you can open, and a second AI
step reads the abstracts again and takes out what they do not support.

```text
               ┌→ Search for ───────┐
Plan searches ─┼→ Search against ───┼→ Synthesize → Review → Write report
               └→ Search preprints ─┘
```

- **Plan searches** (AI) turns the question into three searches, one of them for papers that disagree.
- **The three searches** run at the same time: two in [Crossref](https://www.crossref.org) and one in
  [arXiv](https://arxiv.org). They need no key.
- **Synthesize** (AI) keeps the papers that answer the question and quotes the sentence of each one.
- **Review** (AI) did not write the findings. It keeps, corrects or removes each one, and says how strong the evidence is.
- **Write report** (AI) uses only what passed.

It reads titles and abstracts, not whole papers, so it is a start for a decision and not the end of one. All it does is
read, so nothing asks for approval. The words of the searches go to Crossref and arXiv.

## Try it in the app

1. Choose **Browse templates → Deep Research** and click **Run**. It comes with a question about working from home.
2. Open **Review** to see what was removed and why, then **Write Report** to read the result.
3. Run it with your own **Question**, in any language.

When arXiv or Crossref answers that there were too many requests, wait a minute and run it again. The plan is reused.

## Terminal

```sh
wee run examples/deep-research/workflow.yaml -i question="Does spaced repetition help adults learn a language?" \
  --model provider:model
```

The budget stops a run at $0.10, 90,000 tokens or ten minutes.

## What a small model does with it

Two complete runs of 2026-12-28 with `Qwen3-4B-4bit` on a laptop took 70 and 93 seconds and about 22,000 tokens. Every
source was real. In the first one, the review removed the best paper, and the instructions changed because of it. In the
second it kept the right one, but also a paper that is near the question and does not answer it, and the numbers in the
list of sources were wrong. Open the sources before you use the report.

## Measuring it

- **Compare:** `review-findings.evidence`
- **Label source:** a person who reads the abstracts, or a published review of the same question
- **Trigger:** the `question` input
