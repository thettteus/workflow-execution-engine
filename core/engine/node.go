package engine

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/thettteus/workflow-execution-engine/core/cache"
	"github.com/thettteus/workflow-execution-engine/core/diagnostic"
	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/model"
	"github.com/thettteus/workflow-execution-engine/core/policy"
)

// NodeInput is one upstream artifact made available to a node, carried by an
// active incoming edge. Type and Hash let a context policy filter by artifact
// kind and let the engine record what a Worker actually saw (REQ-CTXPOL-03).
type NodeInput struct {
	FromNode string
	Content  []byte
	Type     domain.ArtifactType
	Hash     string
	// Revision marks review context for a revision target (ADR 0019): its
	// previous output or the reviewer feedback. Its context policy always
	// admits it.
	Revision bool
}

// NodeRequest is the input to one NodeExecutor call. RetryFeedback is empty on
// the first attempt and, on a contract-violation retry, carries the prior
// validation errors — the delta the executor appends to the next model call
// (PRIN-05), the only channel by which feedback flows back into the executor.
type NodeRequest struct {
	Node          domain.Node
	Inputs        []NodeInput
	RetryFeedback string
	// Tier is how many contract violations this node has had so far; a Worker
	// with a cascade answers on tier min(Tier, last) (REQ-ROUTE-02). Transient
	// retries do not advance it.
	Tier int
	// WorkflowInputs is the run's resolved "${input:NAME}" values (REQ-INPUT-01)
	// — distinct from Inputs (upstream artifacts): this is the workflow-level,
	// caller-supplied-or-defaulted parameter map, same for every node in the run.
	WorkflowInputs map[string]string
	// ConnectionRefs is the run's resolved, non-secret connection provenance.
	// Tool-backed nodes may read fields from it via "${connection:id.field}"
	// placeholders; secret values are still read only through "${env:NAME}".
	ConnectionRefs map[string]ConnectionRef
	// ExecutionID and Approvals let tool-backed nodes enforce persistent human
	// approval checkpoints before mutating operations (REQ-RUNTIME-07).
	ExecutionID string
	Approvals   map[string]Approval
	// AllowUnattendedMutations is the explicit run-level opt-in that bypasses
	// approval checkpoints for mutating tools.
	AllowUnattendedMutations bool
	// Standing is the Scheduler's lookup of approvals that also answer in this
	// run (ADR 0027).
	Standing func(key string) (Standing, bool)
	// Live, when set, receives the answer as the model writes it.
	Live func(model.Delta)
}

// NodeResult is what a NodeExecutor returns for one node. Hash is filled in by
// the engine after the content is written to the artifact store. Validated marks
// that the executor enforced a contract on this output (so the engine emits
// ContractValidated); ContextHashes records the artifacts the context policy
// admitted, for the audit trail (REQ-CTXPOL-03).
type NodeResult struct {
	Content       []byte
	Type          domain.ArtifactType
	MimeType      string
	CostUSD       float64
	Tokens        int64
	Hash          string // set by the engine, not the executor
	Validated     bool
	ContextHashes []string
	// InputsRead holds the workflow inputs an AI step read (REQ-INPUT-06). The
	// engine stores them, so each admitted hash can be opened later.
	InputsRead []policy.Item
	// Continued marks an answer cut at its output limit and finished by one more
	// call (REQ-BUDGET-05).
	Continued bool
	// Provider and Model name what answered, for model-backed nodes
	// (REQ-ROUTE-03); empty otherwise.
	Provider string
	Model    string
}

// NodeExecutor runs a single node. It is the seam the Worker/Contract/model
// layer plugs into without the scheduler changing: the scheduler owns graph
// traversal, retries, budget, and events; the executor owns "what a node
// actually does". Implementations must respect ctx cancellation and classify
// their errors with Transient/ContractViolation/Fatal (see retry.go) so the
// scheduler can decide whether to retry.
type NodeExecutor interface {
	Execute(ctx context.Context, req NodeRequest) (NodeResult, error)
}

// CacheKeyer is an optional NodeExecutor capability: it derives a node's cache
// key from its definition and resolved inputs (REQ-CACHE-01). An executor that
// implements it (the model-backed WorkerExecutor does) opts its nodes into the
// cache; one that doesn't (stub/tool executors) simply never caches. Returning
// ok=false means "this node is not cacheable" — always execute.
type CacheKeyer interface {
	CacheKey(node domain.Node, inputs []NodeInput, workflowInputs map[string]string) (key string, ok bool)
}

// ToolEmitter is an optional NodeExecutor capability (ADR 0008, mirroring
// CacheKeyer exactly): an executor that needs to emit its own sub-events (a
// tool-backed node's ToolCalled/ToolResult pair, REQ-TOOL-02) implements it.
// emit is passed as a per-call parameter — a closure bound to that call's
// execution/node id — never a field mutated on the shared executor instance,
// which would race under the scheduler's concurrent goroutine pool (the
// executor is called concurrently for independent ready nodes). An executor
// that doesn't implement ToolEmitter (e.g. WorkerExecutor) simply relies on
// the generic WorkerStarted/ArtifactCreated/WorkerFinished events every node
// already gets from executeNode.
type ToolEmitter interface {
	ExecuteWithEmit(ctx context.Context, req NodeRequest, emit func(domain.EventType, map[string]any)) (NodeResult, error)
}

// executeNode runs one node with retries, stores its artifact, and emits the
// WorkerStarted / ArtifactCreated / WorkerFinished (or Retry / Failure) events.
// runNode is the node actually executed; logicalID is the graph node the result
// is attributed to (they differ only for a fallback substitution).
func (s *Scheduler) executeNode(
	ctx context.Context,
	execID string,
	runNode domain.Node,
	logicalID string,
	inputs []NodeInput,
	maxRetries int,
	backoff backoffFunc,
	budget *budgetTracker,
	cacheMode CacheMode,
	wfInputs map[string]string,
	connectionRefs map[string]ConnectionRef,
	approvals map[string]Approval,
	allowUnattendedMutations bool,
) (NodeResult, error) {
	s.emit(execID, domain.WorkerStarted, logicalID, nil)

	// Cache check, before any model call (REQ-CACHE-02). A cacheable node whose
	// key matches a prior run returns the recorded artifact byte-identically at
	// zero cost; on a miss we remember the key to record the entry after a
	// successful run. cacheKey is "" when the node isn't cacheable or caching is
	// off — then this whole block is inert.
	cacheKey := s.cacheKeyFor(runNode, inputs, wfInputs, cacheMode)
	var cacheMissPayload map[string]any
	if cacheKey != "" && (cacheMode == CacheOn || cacheMode == CacheReadOnly) {
		if hit, ok, miss := s.cacheHit(execID, logicalID, cacheKey); ok {
			return hit, nil
		} else if miss != nil {
			cacheMissPayload = miss
		}
	}
	if cacheKey != "" {
		if cacheMissPayload == nil {
			cacheMissPayload = map[string]any{"key": cacheKey}
		}
		s.emit(execID, domain.CacheMiss, logicalID, cacheMissPayload)
	}

	// A tool-backed executor (or anything else opting in) reaches the real
	// event log through a per-call closure bound to this call's execID/
	// logicalID — never a field mutated on the shared s.exec instance, which
	// would race under this scheduler's concurrent goroutine pool (ADR 0008).
	toolEmitter, hasToolEmitter := s.exec.(ToolEmitter)

	// feedback carries a contract violation's validation errors from one attempt
	// into the next (the executor rebuilds its messages with the delta). It stays
	// on this goroutine's stack — the executor never holds cross-attempt state.
	var res NodeResult
	var feedback string
	// failedCost/failedTokens accumulate what rejected attempts already spent
	// (WithSpend). They are added to the node's total on success and reported
	// on a terminal failure, so retries are never free in the books.
	var failedCost float64
	var failedTokens int64
	violations := 0 // contract violations so far: the cascade tier index
	// nodeCtx carries the execution's duration deadline (REQ-BUDGET-04) into
	// every attempt, the model call inside it, and the backoff between them.
	nodeCtx := ctx
	deadline := budget.deadline()
	if !deadline.IsZero() {
		var cancel context.CancelFunc
		nodeCtx, cancel = context.WithTimeout(ctx, deadline.Sub(s.now()))
		defer cancel()
	}
	var last error // what the attempt before ran into
	// Over a limit, a node finishes what it is doing and does not start over
	// (REQ-BUDGET-01).
	overLimit := func() error {
		if budget.exceeded() == "" {
			return nil
		}
		return noAttemptLeft{last}
	}
	err := withRetry(nodeCtx, maxRetries, backoff, func() error {
		if err := nodeCtx.Err(); err != nil {
			return err // no attempt starts once the allowance is spent
		}
		if last != nil {
			if err := overLimit(); err != nil {
				return err // crossed while this node waited to try again
			}
		}
		var r NodeResult
		var e error
		req := NodeRequest{
			Node:                     runNode,
			Inputs:                   inputs,
			RetryFeedback:            feedback,
			Tier:                     violations,
			WorkflowInputs:           wfInputs,
			ConnectionRefs:           connectionRefs,
			ExecutionID:              execID,
			Approvals:                approvals,
			AllowUnattendedMutations: allowUnattendedMutations,
			Standing:                 s.Standing,
		}
		if s.Live != nil {
			req.Live = func(d model.Delta) { s.Live(execID, logicalID, d) }
			req.Live(model.Delta{}) // a new attempt starts over
		}
		if hasToolEmitter {
			r, e = toolEmitter.ExecuteWithEmit(nodeCtx, req, func(t domain.EventType, payload map[string]any) {
				s.emit(execID, t, logicalID, payload)
			})
		} else {
			r, e = s.exec.Execute(nodeCtx, req)
		}
		if e == nil {
			budget.add(r.CostUSD, r.Tokens)
			res = r
			return nil
		}
		last = e
		c, t := spendOf(e)
		budget.add(c, t)
		failedCost += c
		failedTokens += t
		var cve contractViolationError
		if errors.As(e, &cve) {
			feedback = cve.Feedback
			violations++
		}
		return e
	}, func(attempt int, err error) error {
		payload := map[string]any{
			"attempt":    attempt,
			"reason":     err.Error(),
			"diagnostic": diagnostic.Payload(err, logicalID),
		}
		// Informational per-attempt spend; totals live on WorkerFinished/Failure.
		if c, t := spendOf(err); c != 0 || t != 0 {
			payload["attemptCostUsd"], payload["attemptTokens"] = c, t
		}
		if !deadline.IsZero() {
			payload["remainingDurationMs"] = max(deadline.Sub(s.now()).Milliseconds(), 0)
		}
		s.emit(execID, domain.Retry, logicalID, payload)
		if err := overLimit(); err != nil {
			return err // before the wait, and before a costlier model is announced
		}
		// A contract violation that moves the next attempt to another model is
		// an escalation, recorded with both models (REQ-ROUTE-03).
		if am, ok := attemptModelOf(err); ok && IsContractViolation(err) && am.Next != am.Used {
			esc := map[string]any{
				"attempt": attempt,
				"from":    am.Used.payload(),
				"to":      am.Next.payload(),
				"reason":  "contract_violation",
			}
			for _, k := range []string{"attemptCostUsd", "attemptTokens", "remainingDurationMs"} {
				if v, ok := payload[k]; ok {
					esc[k] = v
				}
			}
			s.emit(execID, domain.ModelEscalated, logicalID, esc)
		}
		return nil
	})
	// The allowance ran out (mid-call, between attempts, or in backoff) while
	// the run itself was live: that is the execution's deadline, not a
	// provider timeout, whatever the provider classified it as.
	if err != nil && ctx.Err() == nil && errors.Is(nodeCtx.Err(), context.DeadlineExceeded) {
		err = diagnostic.Wrap(fmt.Errorf("%w: duration allowance exhausted", ErrBudgetExceeded), diagnostic.KindBudget, "duration_exhausted", logicalID, "budget.duration", "the execution's duration allowance ran out during this node", "raise maxDurationMs or reduce retries and model latency")
	}
	spent := NodeResult{CostUSD: failedCost, Tokens: failedTokens}
	if err != nil {
		if errors.Is(err, ErrApprovalRequired) {
			return spent, err
		}
		// A terminal contract violation gets its own explicit event before the
		// generic Failure (REQ-CONTRACT-03) — never a silent pass-through.
		if IsContractViolation(err) {
			s.emit(execID, domain.ContractViolation, logicalID, map[string]any{"error": err.Error(), "diagnostic": diagnostic.Payload(err, logicalID)})
		}
		failure := map[string]any{"error": err.Error(), "diagnostic": diagnostic.Payload(err, logicalID)}
		if failedCost != 0 || failedTokens != 0 {
			failure["costUsd"], failure["tokens"] = failedCost, failedTokens
		}
		if am, ok := attemptModelOf(last); ok {
			failure["provider"], failure["model"] = am.Used.Provider, am.Used.Model
		}
		s.emit(execID, domain.Failure, logicalID, failure)
		return spent, err
	}
	res.CostUSD += failedCost
	res.Tokens += failedTokens

	hash, err := s.store.Put(res.Content)
	for _, in := range res.InputsRead {
		if err == nil {
			_, err = s.store.Put(in.Content)
		}
	}
	if err != nil {
		wrapped := fmt.Errorf("store node %q artifact: %w", logicalID, err)
		wrapped = diagnostic.Wrap(wrapped, diagnostic.KindArtifact, "artifact_store_failed", logicalID, "artifact.put", "artifact could not be persisted", "reduce output size or check workspace storage permissions")
		failure := map[string]any{"error": wrapped.Error(), "diagnostic": diagnostic.Payload(wrapped, logicalID)}
		if res.CostUSD != 0 || res.Tokens != 0 {
			failure["costUsd"], failure["tokens"] = res.CostUSD, res.Tokens
		}
		s.emit(execID, domain.Failure, logicalID, failure)
		return NodeResult{CostUSD: res.CostUSD, Tokens: res.Tokens}, wrapped
	}
	res.Hash = hash

	// The output cleared its contract before any downstream node can see it
	// (REQ-WORKER-03). Stub executors leave Validated false and emit no event.
	if res.Validated {
		s.emit(execID, domain.ContractValidated, logicalID, nil)
	}
	s.emit(execID, domain.ArtifactCreated, logicalID, map[string]any{
		"hash": hash,
		"type": string(res.Type),
	})
	finished := map[string]any{"costUsd": res.CostUSD, "tokens": res.Tokens}
	if res.Model != "" {
		finished["provider"], finished["model"] = res.Provider, res.Model
	}
	if res.Continued {
		finished["continued"] = true
	}
	if len(res.ContextHashes) > 0 {
		// What this Worker was actually allowed to see, by hash (REQ-CTXPOL-03).
		finished["contextHashes"] = res.ContextHashes
	}
	s.emit(execID, domain.WorkerFinished, logicalID, finished)

	// Record the entry so a future run with the same key skips the model
	// (REQ-CACHE-02). Only in on mode — readonly reads hits but never writes.
	if cacheKey != "" && cacheMode == CacheOn {
		_ = s.cache.Put(cache.Entry{
			Key:          cacheKey,
			ArtifactHash: hash,
			ArtifactType: res.Type,
			CostUSD:      res.CostUSD,
			Tokens:       res.Tokens,
			CreatedAt:    s.now().UTC().Format(time.RFC3339Nano),
		})
	}
	return res, nil
}

// cacheKeyFor returns the node's cache key, or "" if caching is off or the
// executor doesn't opt the node in (not a CacheKeyer, or ok=false).
func (s *Scheduler) cacheKeyFor(node domain.Node, inputs []NodeInput, wfInputs map[string]string, mode CacheMode) string {
	if mode == CacheOff || s.cache == nil {
		return ""
	}
	keyer, ok := s.exec.(CacheKeyer)
	if !ok {
		return ""
	}
	key, ok := keyer.CacheKey(node, inputs, wfInputs)
	if !ok {
		return ""
	}
	return key
}

// cacheHit looks key up; on a hit it loads the recorded artifact, emits
// CacheHit + a reconstructed ArtifactCreated/WorkerFinished pair at zero cost,
// and returns the result so downstream nodes read the cached artifact. A missing
// artifact (store cleared under the index) degrades to a miss. Events are
// reconstructed fresh rather than replayed verbatim: a stored event stream would
// carry a stale executionID and break the new log's hash chain (ADR 0007).
func (s *Scheduler) cacheHit(execID, logicalID, key string) (NodeResult, bool, map[string]any) {
	entry, ok := s.cache.Get(key)
	if !ok {
		return NodeResult{}, false, nil
	}
	content, err := s.store.Get(entry.ArtifactHash)
	if err != nil {
		err = diagnostic.Wrap(err, diagnostic.KindCache, "cache_artifact_missing", logicalID, "cache.hit", "cache entry referenced an artifact that is no longer stored", "clear this cache entry or rerun the node to refresh it")
		return NodeResult{}, false, map[string]any{
			"key":        key,
			"artifact":   entry.ArtifactHash,
			"diagnostic": diagnostic.Payload(err, logicalID),
		}
	}
	s.emit(execID, domain.CacheHit, logicalID, map[string]any{
		"key":          key,
		"savedCostUsd": entry.CostUSD,
		"savedTokens":  entry.Tokens,
	})
	s.emit(execID, domain.ArtifactCreated, logicalID, map[string]any{
		"hash": entry.ArtifactHash,
		"type": string(entry.ArtifactType),
	})
	s.emit(execID, domain.WorkerFinished, logicalID, map[string]any{"costUsd": 0.0, "tokens": int64(0)})
	return NodeResult{
		Content: content,
		Type:    entry.ArtifactType,
		Hash:    entry.ArtifactHash,
		CostUSD: 0,
		Tokens:  0,
	}, true, nil
}

// IsContractViolation reports whether err (or anything it wraps) is a contract
// violation.
func IsContractViolation(err error) bool {
	var cve contractViolationError
	return errors.As(err, &cve)
}
