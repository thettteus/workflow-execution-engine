# Ask Your Docs

Ask a question to a folder of documents. The answer comes with the passage behind each part of it, its file and its
lines, and a second AI step checks them before you read it.

```text
Write search → Find passages → Answer → Check citations
```

- **Write search** (AI) reads only your question and writes three lines that could be the answer, in the language of the
  documents. People ask with other words than documents answer with. This is also how a question in Portuguese finds an
  answer in English.
- **Find passages** (no AI) looks for the words of your question and of those lines, and gives the passages that match
  best, with their headings, their file and their lines. There is no index to build and no database: it reads the files
  each time.
- **Answer** (AI) writes what each passage says about your question, and only then the answer, with the place of each part.
  When no passage has it, the answer says so and the run ends there.
- **Check citations** (AI) looks for each sentence of the answer in the passages, removes what is not there, and says
  when what is left does not answer the question.

The search matches words, not meanings. It suits up to a few thousand pages of Markdown or text. PDF files are not read.

## Try it in the app

1. Choose **Browse templates → Ask Your Docs**. You get a copy with the documentation of Tidepost, a product that does
   not exist, so a model cannot know the answers.
2. Click **Run** and choose a model. It only reads files, so nothing asks for approval. The answer should say 300 requests
   a minute, from [limits.md](project/docs/limits.md).
3. Ask something the documents do not have, such as *Can I host Tidepost on my own servers?* The right answer is that
   they do not say.

For your own documents:

1. Change `workspaceRoot` in `wee.yaml` to the folder that holds yours.
2. Change three inputs: **folder** is its name, **about** says in a few words what the documents are about, and
   **language** is the one they are written in. The search depends on the last two.

The passages that are found go to the model you choose. **Find passages** gives up to 16,000 characters of them, about
4,000 tokens, which suits a small model. With a large model, open that step and give it more, such as 60,000.

## Terminal

```sh
wee run examples/ask-your-docs/workflow.yaml -i question="How long is the history of a parcel kept?"
```

The budget stops a run at $0.05, 40,000 tokens or five minutes.

## What a small model does with it

Runs of 2026-12-29 with `Qwen3-4B-4bit` on a laptop.

The example, twelve questions, from 8 to 25 seconds each:

| Questions | How many | Result |
| --- | --- | --- |
| The documents have the answer, one of them asked in Portuguese | 6 | Right each time, in the language of the question |
| The documents do not have it | 6 | Each time the end of the run says so, three times because the check refused the answer |

The guides of WEE, 24 files, twenty questions in English and Portuguese that nobody used to adjust this template, asked
with other words than the guides use, about 30 seconds each:

| The answer | How many |
| --- | --- |
| Right | 9 of 20 |
| Incomplete, or right for a wrong reason | 5 |
| Wrong | 3 |
| Says that the documents do not have it, and they do | 3 |

So on your own documents, expect it to miss. The search is the weak part: it matches words, and for questions like these
the passage with the answer was among the ones it gave about half of the times. Ask with the words of the documents when
you know them. The check let the wrong answers pass, so open the passage before you act on an answer that matters.

Twice as much text did not help this model, and it took up to two and a half times as long. A larger model was not tried.

## Measuring it

- **Compare:** `check-citations.verdict`
- **Label source:** a person who opens the cited passages and says if they answer the question
- **Trigger:** the `question` input
