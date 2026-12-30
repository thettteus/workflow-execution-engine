# Three Ways

Ask one AI for options and the second and third are often the first one in other words. Here three AI steps solve your
problem from different starting points, and none sees the others. A fourth compares them by your criteria, and you have
the last word.

```text
Smallest change ┐
Usual way       ├→ Decide → Save decision
Rethink         ┘
```

- **Smallest change** adds nothing new to what you have.
- **Usual way** takes a known pattern and says its name.
- **Rethink** finds something you take for granted and starts from the opposite.
- **Decide** compares the three, one criterion at a time, and writes the decision.
- **Save decision** waits for you. Approve it, edit the text, or **Request changes** with a note, and **Decide** writes it
  again. The three ways are not asked again.

## Try it in the app

1. Choose **Browse templates → Three Ways** and click **Run**. It comes with a problem: a shop whose customers pay twice
   while an invoice is made.
2. Read the three ways, then the comparison, then decide on the approval card.
3. The file is in `project/decisions`. Run it again with your own **Problem** and **Criteria**. Numbers help: sizes,
   limits, how many people, what exists today.

Nothing leaves this computer except the problem and the criteria, which go to the model you choose.

## Terminal

```sh
wee run examples/three-ways/workflow.yaml -i problem="…" -i criteria="…" --model provider:model
```

The budget stops a run at $0.10, 40,000 tokens or ten minutes.

## What a small model does with it

One run of 2026-12-28 with `Qwen3-4B-4bit` on a laptop took 45 seconds. The three ways were different (a background
thread, a state machine with retries, a cache) and the comparison followed the criteria. **Rethink** was closer to a usual
cache than to a new idea, and the text had no table.

## Measuring it

- **Compare:** `decide.decision`
- **Label source:** the choice the person made, or the way that was really built
- **Trigger:** the `problem` input
