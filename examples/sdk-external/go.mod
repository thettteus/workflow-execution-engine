module github.com/thettteus/workflow-execution-engine/examples/sdk-external

go 1.23

require github.com/thettteus/workflow-execution-engine v0.0.0

require (
	github.com/santhosh-tekuri/jsonschema/v6 v6.0.2 // indirect
	golang.org/x/text v0.14.0 // indirect
	gopkg.in/yaml.v3 v3.0.1 // indirect
)

replace github.com/thettteus/workflow-execution-engine => ../..
