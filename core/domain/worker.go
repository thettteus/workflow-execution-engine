package domain

// ModelConfig is a Worker's model selection and call parameters. Params is
// free-form (temperature, max tokens, etc.) and passes through to the provider.
// Cascade lists further, usually costlier, tiers: each contract-violation retry
// moves to the next one (ADR 0018, REQ-ROUTE-01). A tier never has its own
// cascade. Without a Provider and a Model, the person chooses one for the run
// (ADR 0036); Params still apply.
type ModelConfig struct {
	Provider string         `json:"provider,omitempty" yaml:"provider,omitempty"`
	Model    string         `json:"model,omitempty" yaml:"model,omitempty"`
	Params   map[string]any `json:"params,omitempty" yaml:"params,omitempty"`
	Cascade  []ModelConfig  `json:"cascade,omitempty" yaml:"cascade,omitempty"`
}

// Tiers returns the models tried in order: the primary model (without its
// cascade list), then each cascade tier.
func (m ModelConfig) Tiers() []ModelConfig {
	primary := m
	primary.Cascade = nil
	return append([]ModelConfig{primary}, m.Cascade...)
}

// Worker represents a role in a Workflow. It is interchangeable: its behaviour
// is fully described by its objective, constraints, tools, context policy, and
// output contract.
type Worker struct {
	ID            string        `json:"id" yaml:"id"`
	Version       string        `json:"version" yaml:"version"`
	Description   string        `json:"description,omitempty" yaml:"description,omitempty"`
	Objective     string        `json:"objective" yaml:"objective"`
	Constraints   []string      `json:"constraints" yaml:"constraints"`
	Tools         []string      `json:"tools" yaml:"tools"`
	ContextPolicy ContextPolicy `json:"contextPolicy" yaml:"contextPolicy"`
	Contract      Contract      `json:"contract" yaml:"contract"`
	Model         ModelConfig   `json:"model" yaml:"model"`
}
