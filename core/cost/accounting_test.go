package cost_test

import (
	"math"
	"testing"

	"github.com/thettteus/workflow-execution-engine/core/cost"
	"github.com/thettteus/workflow-execution-engine/core/model"
)

func approx(a, b float64) bool { return math.Abs(a-b) < 1e-9 }

func TestComputeKnownModel(t *testing.T) {
	// gpt-4o: $2.50/1M in, $10.00/1M out. 1000 in + 500 out.
	got := cost.Compute("openai", "gpt-4o", 1000, 500)
	want := 1000*2.50/1e6 + 500*10.00/1e6
	if !approx(got, want) {
		t.Errorf("Compute = %v, want %v", got, want)
	}
}

func TestComputeAnthropic(t *testing.T) {
	got := cost.Compute("anthropic", "claude-3-5-haiku", 2000, 1000)
	want := 2000*0.80/1e6 + 1000*4.00/1e6
	if !approx(got, want) {
		t.Errorf("Compute = %v, want %v", got, want)
	}
}

func TestComputeUnknownIsFree(t *testing.T) {
	// Self-hosted / unlisted model → $0 (REQ-MODEL-04 keeps local models free).
	if got := cost.Compute("openai", "llama3-local", 10_000, 10_000); got != 0 {
		t.Errorf("unknown model should cost $0, got %v", got)
	}
	if got := cost.Compute("somevendor", "x", 100, 100); got != 0 {
		t.Errorf("unknown provider should cost $0, got %v", got)
	}
}

func TestComputeDefaultsToOpenAI(t *testing.T) {
	got := cost.Compute("", "gpt-4o-mini", 1_000_000, 0)
	if !approx(got, 0.15) {
		t.Errorf("empty provider should resolve to openai; got %v want 0.15", got)
	}
}

// REQ-BUDGET-07: input from the provider's cache costs its own price, and input
// kept for the next call costs a quarter more.
func TestOfPricesWhatWasCached(t *testing.T) {
	for name, tc := range map[string]struct {
		provider, model string
		r               model.Response
		want            float64
	}{
		"nothing cached": {"openai", "gpt-4.1", model.Response{InputTokens: 1000, OutputTokens: 100}, 1000*2.00/1e6 + 100*8.00/1e6},
		"read":           {"openai", "gpt-4.1", model.Response{InputTokens: 1000, CachedTokens: 800, OutputTokens: 100}, 200*2.00/1e6 + 800*0.50/1e6 + 100*8.00/1e6},
		"written": {"anthropic", "claude-sonnet-5", model.Response{InputTokens: 1000, CachedTokens: 300, CacheWriteTokens: 600},
			100*2.00/1e6 + 300*0.20/1e6 + 600*2.50/1e6},
		"no known price": {"openai", "llama3-local", model.Response{InputTokens: 1000, CachedTokens: 800}, 0},
	} {
		if got := cost.Of(tc.provider, tc.model, tc.r); !approx(got, tc.want) {
			t.Errorf("%s: %v, want %v", name, got, tc.want)
		}
	}
}

// REQ-BUDGET-03: a long prompt costs more for the whole call, and a name that
// pins a release costs what the model costs.
func TestComputeFollowsThePublishedTable(t *testing.T) {
	for name, tc := range map[string]struct {
		provider, model string
		in, out         int64
		want            float64
	}{
		"up to the length":   {"anthropic", "claude-haiku-5-5", 100_000, 1000, 100_000*0.10/1e6 + 1000*0.50/1e6},
		"over the length":    {"anthropic", "claude-haiku-5-5", 100_001, 1000, 100_001*0.50/1e6 + 1000*2.50/1e6},
		"over, other factor": {"openai", "gpt-6.2-sol", 272_001, 1000, 272_001*4.00/1e6 + 1000*15.00/1e6},
		"dated, together":    {"anthropic", "claude-haiku-4-5-20251001", 1000, 0, 1000 * 1.00 / 1e6},
		"dated, with dashes": {"openai", "gpt-4o-2024-08-06", 1000, 0, 1000 * 2.50 / 1e6},
	} {
		if got := cost.Compute(tc.provider, tc.model, tc.in, tc.out); !approx(got, tc.want) {
			t.Errorf("%s: %v, want %v", name, got, tc.want)
		}
	}
	long := cost.Of("anthropic", "claude-haiku-5-5", model.Response{InputTokens: 200_000, CachedTokens: 150_000})
	if want := 50_000*0.50/1e6 + 150_000*0.05/1e6; !approx(long, want) {
		t.Errorf("a long prompt mostly cached: %v, want %v", long, want)
	}
}
