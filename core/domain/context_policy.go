package domain

// ContextMode is the enum of what a Worker is allowed to read.
type ContextMode string

const (
	ContextFull       ContextMode = "full"
	ContextParentOnly ContextMode = "parent-only"
	ContextArtifacts  ContextMode = "artifacts"
	ContextDiffOnly   ContextMode = "diff-only"
	ContextSummary    ContextMode = "summary"
	ContextNone       ContextMode = "none"
)

// ContextPolicy is the per-Worker declaration of what context it may access.
// The resolved slice is logged so what a Worker actually saw is auditable.
type ContextPolicy struct {
	Mode   ContextMode          `json:"mode" yaml:"mode"`
	Params *ContextPolicyParams `json:"params,omitempty" yaml:"params,omitempty"`
}

// ContextPolicyParams carries the extra configuration of a policy.
type ContextPolicyParams struct {
	// Artifacts is for the "artifacts" mode: the ids of upstream nodes whose
	// output artifacts to include.
	Artifacts []string `json:"artifacts,omitempty" yaml:"artifacts,omitempty"`
	// Inputs names the Workflow inputs the Worker may read, in any mode
	// (REQ-INPUT-06).
	Inputs []string `json:"inputs,omitempty" yaml:"inputs,omitempty"`
}
