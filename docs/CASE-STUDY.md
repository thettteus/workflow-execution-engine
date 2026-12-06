# Reviewing a change with wee

## A local model can finish a review and cross the token budget

A local Qwen 4B run read a GitHub PR diff, produced a review, and used **30,854 tokens** against a **30,000-token** limit. It cost **$0**. The timeline records the budget overrun and lets you inspect the completed output.

The review itself contained false findings about unused functions. A valid output schema confirms that the report has the expected shape. For a long diff, use a larger model or split the review into smaller changes and check each claim against the code.

## A proposed fix can pause for human review

A separate run analyzed [go-chi/chi PR #1142](https://github.com/go-chi/chi/pull/1142) and proposed a correction for an Accept-Encoding precedence bug. The workflow paused before writing the file, running tests, staging the change, and committing. The Go tests passed and the approved run produced a commit in a disposable checkout. It consumed **35,142 tokens** and **$0.069**.

[Read the run record and example workflow](../examples/pr-review-autofix)
