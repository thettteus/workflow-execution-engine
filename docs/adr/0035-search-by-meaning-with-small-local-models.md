# ADR 0035: Search by meaning, with small models on the person's computer

- **Status:** Accepted
- **Date:** 2026-12-29 (accepted by the project owner the same day). On 2026-12-30, before it was released, the owner
  refused the choice of the models in Settings, and points 1, 4, 5 and 6 took their present form.
- **Extends:** the search of the filesystem tool (REQ-TOOL-11)
- **Depends on:** [ADR 0028](0028-limits-with-a-reason.md), which takes search in documents off the list of non-goals

## Context

The search of documents matches words. A person asks with other words than the documents use, so it misses. On 24 guides,
with 40 questions that were not used to adjust the search, this is how often the passage with the answer was found:

| Search | Among the first 5 | In 16,000 characters |
| --- | --- | --- |
| Words, as it is today | 7 of 40 | 18 of 40 |
| Words and meaning | 15 of 40 | 28 of 40 |
| Words and meaning, then put in order again | 20 of 40 | 32 of 40 |

*Meaning* is an embedding model: it turns each text into numbers, and texts about the same thing get numbers that are
close. *Put in order again* is a reranker: a model trained for one job, to say how well a passage answers a question. Both
had 0.6 billion parameters. They were measured outside WEE, and the final answers were not measured.

Asking the model that writes the answer to choose the passages was tried too. A model of 4 billion parameters lost the
right one in 5 of 15 questions. More rules in the request did not help either.

Options:

1. **Keep words only.** Nothing to install, and about half of such questions get no good passage.
2. **A vector database.** Another program to install and run. A folder of documents does not need it: 265 passages are a
   small file.
3. **Run the models inside WEE.** It needs a new dependency in C, and a different build for each system.
4. **Ask a model server the person already runs.** WEE already finds these servers and speaks HTTP with them.

## Decision

**A step that searches can name an embedding model and a reranker of a model server on the person's computer. Without
them it matches words, as today.**

1. **The step names them, in the workflow file.** `embedding` and `reranker` are fields of the step, as `query` is. A
   template connects them to inputs of the run, so the person chooses in **Run**, or with `-i` in the terminal, and the
   record of the run has the choice. No setting outside the workflow changes how a search works. WEE never downloads,
   starts or stops a model.
2. **Only servers on the same computer, at first.** To search by meaning, every document goes to the model. A hosted one
   would receive the whole folder, and that needs a decision of its own.
3. **Each part works without the other, and with any server that has it.** Embeddings use `/v1/embeddings`, which oMLX,
   llama.cpp, Ollama and LM Studio have. The reranker uses `/v1/rerank`, which oMLX and llama.cpp have. The server of
   `mlx-lm` has neither. WEE looks for oMLX at its port too, 8000.
4. **WEE adds nothing to what the model reads.** Some embedding models want a sentence before the question. It is a field
   of the step, `questionPrefix`, and not a text chosen in the code by the name of the model. The name, or the kind that
   the server gives, only puts a model in a group of the list. Any model can go in any place.
5. **A chosen model that does not answer stops the run**, and WEE says which one. It looks for the models before the run
   starts. To search by words is a choice of the person, and never what is left after a failure.
6. **The record says how it searched**: each model, how many requests and texts it had and for how long, and for each
   passage what brought it (a chosen section, words, meaning) and its score. The next step does not get this, so it costs
   no tokens.
7. **The numbers of each passage are kept in a file in the workspace**, by the hash of its text and the model. Only a
   passage that changed is asked for again. Deleting the file loses nothing.
8. **No new dependency in Go.** It is HTTP, a file, and a multiplication of numbers.

What was tried and refused: the two models in Settings. A workflow then found other passages on another computer with
nothing in its file to say why, the person had to know a screen that the workflow did not name, and a server that was off
changed the answer in silence.

## Consequences

- Questions in other words, or in another language than the documents, find more. This is measured for the search alone.
- The person chooses up to three models in **Run**. WEE keeps the choice for the next one, and a workflow can name them in
  the step instead.
- The same workflow with other models finds other passages. The inputs of the run and the record of the step say why.
- The first search of a folder takes longer, because each passage goes to the model once.
- The models use memory. One oMLX or llama.cpp server can hold the three models, with a limit of memory, and unload one
  that is idle. The guide shows a setup for Apple computers and one for the others, with the memory it used.
- A tool step calls a model for the first time. It gets no instructions and writes no text, only numbers. Its cost is
  local, so no budget changes.
- A larger folder needs a better index some day. The limit is written when it is measured.
