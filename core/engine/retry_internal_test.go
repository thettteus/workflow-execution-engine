package engine

import (
	"context"
	"errors"
	"testing"
	"time"
)

// TestContractViolationRetriesDoNotBackOff: a model fixing its own output gains
// nothing from waiting, so only transient retries pay the backoff.
func TestContractViolationRetriesDoNotBackOff(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	calls := 0
	err := withRetry(ctx, 0, func(int) time.Duration { return time.Hour }, func() error {
		calls++
		if calls == 1 {
			return ContractViolation(errors.New("bad json"), "fix it", 1)
		}
		return nil
	}, nil)
	if err != nil || calls != 2 {
		t.Fatalf("err=%v calls=%d, want an immediate successful retry", err, calls)
	}
}
