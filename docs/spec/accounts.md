# Spec — Account Connections and API

**Prefix:** `REQ-ACCOUNT` · **Status:** DRAFT · **Principles:** PRIN-01, PRIN-05, PRIN-10

The local [control plane](control-plane.md) exists today. Official account access is conditional per provider. D-14 and D-15 remain open. Verify allowed, unsupported, expired and revoked access and compare API traces with equivalent local runs.

### REQ-ACCOUNT-01 — Connection choices
When configuring a model, WEE shall retain OpenAI and Anthropic API keys, custom OpenAI-compatible endpoints and local servers including Ollama and MLX, and identify supported authentication methods for each connection.
- **Rationale:** Preserve existing [provider](model-providers.md) and [connection](connections.md) behavior.
- **Delivered by:** A2. **Verified by:** _pending_.

### REQ-ACCOUNT-02 — Provider authorization
If an official GPT or Claude account flow is technically unavailable or the provider does not authorize the intended client and operation, WEE shall disable that option and explain supported alternatives. It shall never infer API access from a ChatGPT or Claude subscription or reuse browser sessions.
- **Rationale:** Account access and API entitlements are separate.
- **Delivered by:** A2. **Verified by:** _pending_.

### REQ-ACCOUNT-03 — Credential lifecycle
When connecting an eligible account, WEE shall request only necessary scopes, display the account and permitted use, and keep tokens out of definitions, settings, logs, traces and exports. On expiry, revocation or disconnect it shall block unauthorized calls without silently switching accounts or billing sources.
- **Rationale:** PRIN-10 applies to both authoring and execution.
- **Delivered by:** A2. **Verified by:** _pending_.

### REQ-ACCOUNT-04 — Documented runtime API
When exposing discovery, authoring, validation, execution, results, traces and evaluation via API, WEE shall document request and response schemas, authentication, permissions, errors, compatibility and runnable examples. Equivalent requests shall use the same runtime checks, budgets, approvals and audit records as local clients.
- **Rationale:** Existing HTTP routes provide a starting point for a supported external contract.
- **Delivered by:** A2. **Verified by:** _pending_.
