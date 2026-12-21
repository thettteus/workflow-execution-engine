# Spec — Model Context Protocol (MCP)

**Prefix:** `REQ-MCP` · **Status:** DRAFT · **Principles:** PRIN-01, PRIN-05, PRIN-10

Both roles reuse [the runtime](runtime.md), [tools](tools.md) and [security controls](security.md). D-16 remains open. Test denied runs, unbound tools, schema drift, oversized responses and cancellation alongside successful round trips.

### REQ-MCP-01 — Server discovery and authoring
When an authorized client connects, the server shall list permitted workflows and capabilities and support creating, revising and validating drafts under [the same review rules](authoring.md). Discovery shall grant no write or execution permission.
- **Rationale:** Separate read, edit and execute authority.
- **Delivered by:** A3. **Verified by:** _pending_.

### REQ-MCP-02 — Server execution
When a client requests execution, the server shall check authorization for the selected version and inputs before dispatch and enforce runtime budgets, tool permissions and approvals. It shall return a run identifier or an actionable denial without starting a denied run.
- **Rationale:** A remote caller cannot bypass runtime controls.
- **Delivered by:** A3. **Verified by:** _pending_.

### REQ-MCP-03 — Server inspection
When a client requests results, traces or evaluations, the server shall return only authorized records linked to their source identifiers and exclude secrets.
- **Rationale:** Inspection must preserve audit lineage and workspace boundaries.
- **Delivered by:** A3. **Verified by:** _pending_.

### REQ-MCP-04 — Client discovery and binding
When discovering external tools on an explicitly configured server, the client shall show their source, schemas and required permissions and require explicit configuration before binding a tool to a workflow. Changed or incompatible schemas shall block use pending review.
- **Rationale:** Discovery alone cannot authorize a tool.
- **Delivered by:** A3. **Verified by:** _pending_.

### REQ-MCP-05 — Client execution
When calling a bound tool, WEE shall validate inputs before dispatch and outputs before consumption, enforce permissions, approvals, time and resource limits, propagate cancellation and record outcomes including failures. If required limits cannot be enforced, WEE shall refuse the call.
- **Rationale:** External results are untrusted and remote side effects require explicit control.
- **Delivered by:** A3. **Verified by:** _pending_.
