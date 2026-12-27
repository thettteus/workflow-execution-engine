package contract

import (
	"encoding/json"
	"errors"
	"maps"
	"slices"
	"strings"

	"github.com/thettteus/workflow-execution-engine/core/model"
)

// Finish makes a model call and, when the answer is cut at its output limit, one
// more call for the rest: starting over would pay for the same words and stop at
// the same place (REQ-BUDGET-05). The response holds the joined answer and the
// tokens of both calls. Truncated then says that the answer is not whole: the
// rest was cut too, or the two parts do not fit together. An error of the second
// call comes with the tokens the first one spent.
func Finish(msgs []model.Message, params model.Params, call func([]model.Message, model.Params) (model.Response, error)) (resp model.Response, continued bool, err error) {
	resp, err = call(msgs, params)
	// Some models write the whole answer and fill what is left with white space.
	resp.Truncated = resp.Truncated && !json.Valid([]byte(resp.Content))
	if err != nil || !resp.Truncated || strings.TrimSpace(resp.Content) == "" {
		return resp, false, err
	}
	msgs = append(slices.Clone(msgs),
		model.Message{Role: model.RoleAssistant, Content: resp.Content},
		model.Message{Role: model.RoleUser, Content: "Your answer was cut at the output limit. " +
			"Continue it from the exact character where it stopped. " +
			"Return only the missing rest: no repetition, no introduction, no code fence."})
	// The rest alone is not a JSON object, so no provider may ask for one.
	params.Extra = maps.Clone(params.Extra)
	delete(params.Extra, "response_format")
	if out, ok := params.Extra["output_config"].(map[string]any); ok {
		out = maps.Clone(out)
		delete(out, "format")
		params.Extra["output_config"] = out
	}
	rest, err := call(msgs, params)
	if fatal := (*model.FatalError)(nil); errors.As(err, &fatal) {
		return resp, false, nil // no room or no support for the second call: the answer stays cut
	}
	resp.Content += rest.Content
	resp.InputTokens += rest.InputTokens
	resp.OutputTokens += rest.OutputTokens
	resp.CachedTokens += rest.CachedTokens
	resp.CacheWriteTokens += rest.CacheWriteTokens
	resp.Truncated = !json.Valid([]byte(resp.Content))
	return resp, true, err
}
