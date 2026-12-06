package engine

import (
	"context"
	"errors"
)

// RunDetached runs one node outside any execution, for evaluation
// (REQ-ROUTE-04): the same attempt rules as a run (contract retries with
// feedback, cascade tiers, transient retries) but no events, no
// cache, and no artifact writes. The result's cost and tokens count every
// attempt, and on failure the returned result still carries what was spent.
func RunDetached(ctx context.Context, exec NodeExecutor, req NodeRequest, maxTransient int) (NodeResult, error) {
	var res NodeResult
	var failedCost float64
	var failedTokens int64
	// No delay between attempts unless the provider asks for one (Retry-After),
	// as runs do by default.
	err := withRetry(ctx, maxTransient, exponentialBackoff(0, 0), func() error {
		r, e := exec.Execute(ctx, req)
		if e == nil {
			res = r
			return nil
		}
		c, t := spendOf(e)
		failedCost += c
		failedTokens += t
		var cve contractViolationError
		if errors.As(e, &cve) {
			req.RetryFeedback = cve.Feedback
			req.Tier++
		}
		return e
	}, nil)
	if err != nil {
		res = NodeResult{}
	}
	res.CostUSD += failedCost
	res.Tokens += failedTokens
	return res, err
}
