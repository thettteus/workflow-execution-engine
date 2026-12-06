package domain

// WithModel replaces the primary provider and model, retaining call parameters.
// A run-level choice applies to every AI step, including retries.
func (m ModelConfig) WithModel(override ModelConfig) ModelConfig {
	m.Provider, m.Model, m.Cascade = override.Provider, override.Model, nil
	return m
}
