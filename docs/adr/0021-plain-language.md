# ADR 0021 — Plain product language

Accepted 2026-12-05. Amends PRIN-04 by decision of the project owner.

The interface and documentation use familiar terms that explain what a step does. A step that calls
a language model is an **AI step**. In existing YAML, `worker:` references that step's versioned
definition. In Go, both `AIStep` and `Worker` build the same step.

Remove the forbidden-word list and its CI gate. A prompt, an output schema, and a model each describe
something different. Use the term that fits. Serialized keys and event names keep their existing
spellings for workflow compatibility and audit history.
