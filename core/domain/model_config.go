package domain

// RunModel is the model a person chose for a run (ADR 0020). It takes the place
// of the model of every AI step, or, with KeepStepModels, only of the ones that
// name none (ADR 0036).
type RunModel struct {
	Provider       string `json:"provider"`
	Model          string `json:"model"`
	KeepStepModels bool   `json:"keepStepModels,omitempty"`
}

// Over is the model that a step which names m calls in the run.
func (r RunModel) Over(m ModelConfig) ModelConfig {
	if r.KeepStepModels && m.Model != "" {
		return m
	}
	return m.WithModel(ModelConfig{Provider: r.Provider, Model: r.Model})
}

// WithModel replaces the primary provider and model, retaining call parameters.
// A run-level choice applies to every AI step, including retries.
func (m ModelConfig) WithModel(override ModelConfig) ModelConfig {
	m.Provider, m.Model, m.Cascade = override.Provider, override.Model, nil
	return m
}
