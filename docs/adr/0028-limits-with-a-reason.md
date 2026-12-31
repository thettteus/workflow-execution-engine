# ADR 0028: The Phase 1 non-goals end, and each limit gets a reason

- **Status:** Accepted
- **Date:** 2026-12-25 (accepted by the project owner 2026-12-29)

## Context

The [constitution](../CONSTITUTION.md) has a list of non-goals, "binding for Phase 1". Phase 1 ended in July 2026,
and nobody went back to the list.

- **It no longer matches the plan.** Fine-tuning is on it, and is a planned milestone (E3). Model hosting is on it, and
  E4 serves a trained model. "Authentication complexity" is on it, and A2 and A3 need access to accounts.
- **Other documents still quote it**: `AGENTS.md` and the [context policy spec](../spec/context-policies.md).
- **It gives no reason for any item.** A reader cannot tell a choice about focus from a judgment about a technology,
  or when to look at it again.

The owner asked for a review, starting with questions about documents (RAG).

Options:

1. **Delete the list.** Nothing would say where wee stops.
2. **Keep it and add exceptions.** Every new idea would start as a violation.
3. **Replace it with a shorter one**, where each line has a reason and says what would change it.

## Decision

**This section takes the place of "Non-Goals (MVP)" in the constitution:**

> ## What wee does not do
>
> Each line is a choice about focus. It gives its reason, and says what would change it. A line without both does not
> belong here.
>
> | Not now | Why | What would change it |
> | --- | --- | --- |
> | A chat product | Others do it well. wee gives them an answer with its sources | People who use wee ask for one |
> | A database or a service that search depends on | wee installs as one program | A real collection that files on disk cannot serve, with the measurement |
> | Teams, billing, a marketplace | Frozen in the [roadmap](../ROADMAP.md) | The owner's decision, once people keep using wee on their own |
> | A loop without a limit | Nobody can say what it will cost | Nothing |
> | A promise that a model answers the same twice | It is not true (PRIN-01) | Nothing |

Search in documents, knowledge bases, fine-tuning, serving a trained model, and access to accounts leave the list. Each
one still needs its own spec, and starts when the roadmap says so.

## Consequences

- E3, E4, A2 and A3 stop contradicting the constitution, and a search step can be planned.
- More ideas can ask for a place. PRIN-06 and the roadmap still decide which ones get it.
- "Files on disk" is enough to start: scanning 100,000 saved passages (384 numbers each) took 8 ms on one core of an
  Apple M5.
- To change with it: the amendment record of the constitution, `AGENTS.md`, and the sentence of the context policy spec
  that quotes the list. What that spec requires stays: a step sees only what its policy admits.
