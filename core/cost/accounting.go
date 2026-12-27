// Package cost turns a completed model call's token usage into a dollar figure
// using each provider's published per-token rates (REQ-BUDGET-03). The engine
// feeds the result into the budget tracker so limits are enforced against real
// spend (REQ-BUDGET-01), and rolls it up per node and per execution.
//
// An unknown (provider, model) pair costs $0 — deliberately, so self-hosted
// OpenAI-compatible endpoints (Ollama, vLLM) are free by default (REQ-MODEL-04)
// rather than mis-priced. Rates are a static table; keeping them in one place
// makes them auditable and easy to update.
package cost

import (
	"regexp"

	"github.com/thettteus/workflow-execution-engine/core/model"
)

// rate is the USD cost per single token, split by direction. cachedPerToken is
// what an input token costs when the provider had it from an earlier call.
type rate struct {
	inputPerToken  float64
	cachedPerToken float64
	outputPerToken float64
	// Above longOver input tokens the whole call costs more, by these factors.
	longOver              int64
	longInput, longOutput float64
}

// cacheWrite is what keeping an input token for the next call costs, against
// the price of reading it once.
const cacheWrite = 1.25

// perMillion builds a rate from the conventional "USD per 1,000,000 tokens"
// figures providers publish.
func perMillion(inUSD, cachedUSD, outUSD float64) rate {
	return rate{inputPerToken: inUSD / 1_000_000, cachedPerToken: cachedUSD / 1_000_000, outputPerToken: outUSD / 1_000_000}
}

// long says that a call with more input than this costs more, all of it.
func (r rate) long(over int64, input, output float64) rate {
	r.longOver, r.longInput, r.longOutput = over, input, output
	return r
}

// openAI is a rate of the models that OpenAI prices by the length of the prompt.
func openAI(inUSD, cachedUSD, outUSD float64) rate {
	return perMillion(inUSD, cachedUSD, outUSD).long(272_000, 2, 1.5)
}

// rates is the published-price table, keyed by provider then model. Prices are
// list prices in USD per 1M tokens (input, cached input, output); update here as
// vendors change them. Unlisted models fall through to $0 (see package doc).
// A model without a published price for cached input pays the full one.
//
// Read on 2026-12-27 from developers.openai.com/api/docs/pricing and
// platform.claude.com/docs/en/about-claude/pricing. Models that left those pages
// keep the last price known here.
var rates = map[string]map[string]rate{
	"openai": {
		"gpt-6.3-astra": openAI(8.00, 0.40, 40.00),
		"gpt-6.2-astra": openAI(8.00, 0.40, 40.00),
		"gpt-6.2-sol":   openAI(2.00, 0.10, 10.00),
		"gpt-6.1-sol":   openAI(2.00, 0.10, 10.00),
		"gpt-6.1-terra": openAI(1.00, 0.05, 5.00),
		"gpt-6-astra":   openAI(10.00, 1.00, 50.00),
		"gpt-6-sol":     openAI(2.00, 0.20, 10.00),
		"gpt-6-luna":    openAI(0.10, 0.01, 0.50),
		"gpt-5.6-sol":   openAI(5.00, 0.50, 30.00),
		"gpt-5.6-terra": openAI(2.00, 0.20, 12.00),
		"gpt-5.6-luna":  openAI(0.20, 0.02, 1.20),
		"gpt-5.5":       openAI(5.00, 0.50, 30.00),
		"gpt-5.5-pro":   openAI(30.00, 30.00, 180.00),
		"gpt-5.4":       openAI(2.50, 0.25, 15.00),
		"gpt-5.4-pro":   openAI(30.00, 30.00, 180.00),
		"gpt-5.4-mini":  perMillion(0.75, 0.075, 4.50),
		"gpt-5.4-nano":  perMillion(0.20, 0.02, 1.25),
		"gpt-5.2":       perMillion(1.75, 0.175, 14.00),
		"gpt-5.2-pro":   perMillion(21.00, 21.00, 168.00),
		"gpt-5.1":       perMillion(1.25, 0.125, 10.00),
		"gpt-4o":        perMillion(2.50, 1.25, 10.00),
		"gpt-4o-mini":   perMillion(0.15, 0.075, 0.60),
		"gpt-4.1":       perMillion(2.00, 0.50, 8.00),
		"gpt-4.1-mini":  perMillion(0.40, 0.10, 1.60),
		"o4-mini":       perMillion(1.10, 1.10, 4.40),
	},
	"anthropic": {
		"claude-fable-5-2":  perMillion(8.00, 0.20, 40.00),
		"claude-mythos-5-2": perMillion(8.00, 0.20, 40.00),
		"claude-fable-5-1":  perMillion(10.00, 0.25, 50.00),
		"claude-mythos-5-1": perMillion(10.00, 0.25, 50.00),
		"claude-fable-5":    perMillion(10.00, 1.00, 50.00),
		"claude-mythos-5":   perMillion(10.00, 1.00, 50.00),
		"claude-opus-5-6":   perMillion(4.00, 0.20, 20.00),
		"claude-opus-5-5":   perMillion(4.00, 0.20, 20.00),
		"claude-opus-5":     perMillion(5.00, 0.50, 25.00),
		"claude-opus-4-8":   perMillion(5.00, 0.50, 25.00),
		"claude-opus-4-7":   perMillion(5.00, 0.50, 25.00),
		"claude-opus-4-6":   perMillion(5.00, 0.50, 25.00),
		"claude-opus-4-5":   perMillion(5.00, 0.50, 25.00),
		"claude-sonnet-5-6": perMillion(2.00, 0.10, 10.00),
		"claude-sonnet-5-5": perMillion(2.00, 0.10, 10.00),
		"claude-sonnet-5":   perMillion(2.00, 0.20, 10.00),
		"claude-sonnet-4-6": perMillion(3.00, 0.30, 15.00),
		"claude-haiku-5-5":  perMillion(0.10, 0.01, 0.50).long(100_000, 5, 5),
		"claude-haiku-4-5":  perMillion(1.00, 0.10, 5.00),
		"claude-3-5-sonnet": perMillion(3.00, 0.30, 15.00),
		"claude-3-5-haiku":  perMillion(0.80, 0.08, 4.00),
		"claude-3-opus":     perMillion(15.00, 1.50, 75.00),
	},
}

// Of returns the USD cost of a completed call. What the provider had from an
// earlier call costs less, and what it keeps for the next one costs more
// (REQ-BUDGET-07).
func Of(provider, modelName string, r model.Response) float64 {
	rate := rateOf(provider, modelName, r.InputTokens)
	return Compute(provider, modelName, r.InputTokens, r.OutputTokens) -
		float64(r.CachedTokens)*(rate.inputPerToken-rate.cachedPerToken) +
		float64(r.CacheWriteTokens)*rate.inputPerToken*(cacheWrite-1)
}

// Compute returns the USD cost of a call given the provider, model, and token
// counts, with nothing cached. An empty provider resolves to the default
// ("openai"); an unknown provider or model yields $0.
func Compute(provider, modelName string, inputTokens, outputTokens int64) float64 {
	r := rateOf(provider, modelName, inputTokens)
	return float64(inputTokens)*r.inputPerToken + float64(outputTokens)*r.outputPerToken
}

// dated is the end of a model name that pins one release of it, as in
// claude-haiku-4-5-20251001 and gpt-4o-2024-08-06.
var dated = regexp.MustCompile(`-(\d{8}|\d{4}-\d{2}-\d{2})$`)

// rateOf is what a call with this much input costs. It is zero for an unknown
// provider or model.
func rateOf(provider, modelName string, inputTokens int64) rate {
	if provider == "" {
		provider = "openai"
	}
	r, ok := rates[provider][modelName]
	if !ok {
		r = rates[provider][dated.ReplaceAllString(modelName, "")]
	}
	if r.longOver > 0 && inputTokens > r.longOver {
		r.inputPerToken *= r.longInput
		r.cachedPerToken *= r.longInput
		r.outputPerToken *= r.longOutput
	}
	return r
}
