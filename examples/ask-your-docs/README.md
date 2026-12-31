# Ask Your Docs

Ask a question to a folder of documents. The answer comes with the passage behind each part of it, its file and its
lines, and a second AI step checks them before you read it.

```text
List contents → Choose sections → Open sections → Answer → Check citations
                                          no answer found? └→ Read on → Answer again → Check again
```

- **List contents** (no AI) gives the pages of the folder and their headings, like the contents of a book. There is no
  index to build and no database: it reads the files each time.
- **Choose sections** (AI) reads your question and the contents, and chooses up to five sections. It sees the names that
  the documents use, so you do not have to know them.
- **Open sections** (no AI) gives the text of those sections first, with the file and the lines of each passage. The space
  that is left has the passages that match the words of your question.
- **Answer** (AI) writes what each passage says about your question, and only then the answer, with the place of each part.
- **Check citations** (AI) looks for each sentence of the answer in the passages, removes what is not there, and says what
  part of your question is still without an answer.

When the check finds no answer, **Read on** gives the next passages, without the ones that were read, and **Answer again**
and **Check again** work with those. That happens once, so a run has an end. If the documents still do not say it, the
answer says so.

It suits up to a few hundred pages of Markdown or text. In a larger folder the contents lose their deepest headings, so
point **folder** at a part of it. PDF files are not read.

## Try it in the app

1. Choose **Browse templates → Ask Your Docs**. You get a copy with the documentation of Tidepost, a product that does
   not exist, so a model cannot know the answers.
2. Click **Run** and choose a model for the AI steps. **Search by meaning** and **Best passages first** can stay as they
   are. It only reads files, so nothing asks for approval. The answer should say 300 requests a minute, from
   [limits.md](project/docs/limits.md).
3. Ask something the documents do not have, such as *Can I host Tidepost on my own servers?* The right answer is that
   they do not say.

For your own documents:

1. Change `workspaceRoot` in `wee.yaml` to the folder that holds yours.
2. Change the input **folder** to its name.

The contents and the passages go to the model you choose. **Open sections** gives up to 16,000 characters, about 4,000
tokens, which suits a small model. With a large model, open that step and give it more, such as 60,000, and give **List
contents** 32,000, so it shows more headings.

## Models

No model comes with the template. You choose up to three when you run it, and the record of the run keeps the names:

| In **Run** | In the terminal | What it does |
| --- | --- | --- |
| AI steps | `--model` | reads and writes. Any model, on your computer or hosted |
| Search by meaning | `-i embedding=` | finds text that says the same in other words. Optional |
| Best passages first | `-i reranker=` | reads what was found and puts the best first. Optional |

The two for the search run only on your computer, because every document goes to them. Use them with a small model, which
often chooses the wrong section: the second one then decides which passages come first. If you choose one and its server
is off, the run does not start.

`wee models` lists what you have, and [this guide](../../docs/local-models.md#one-server-for-ask-your-docs) sets up one
server with the three.

To see why an answer is good or bad, open the result of **Open sections**. It says which models it called, and for each
passage if it came from a chosen section, from the words or from the meaning.

## Terminal

```sh
wee run examples/ask-your-docs/workflow.yaml --model provider:model \
  -i question="How long is the history of a parcel kept?"
```

The budget stops a run at $0.05, 60,000 tokens or five minutes.

## What to expect

Runs of 2026-12-30 on a laptop with 16 GB, with `Qwen3-4B` for the AI steps, `Qwen3-Embedding-0.6B` and
`Qwen3-Reranker-4B` for the search, all in 4 bits. The documents were the guides of another product, 103 files, and the
twenty questions used other words than the guides. Each answer was compared with the guides:

| The answer | How many |
| --- | --- |
| Right | 15 of 20 |
| Incomplete | 3 |
| Wrong | 2 |

An answer took about 40 seconds, or 75 when it read on, and the three models took 5 GB of memory. These questions were
also used to adjust the template, so expect less on your own documents. The check accepted both wrong answers. Open the
passage before you act on an answer that matters.

## Measuring it

- **Compare:** `check-citations.verdict`
- **Label source:** a person who opens the cited passages and says if they answer the question
- **Trigger:** the `question` input
