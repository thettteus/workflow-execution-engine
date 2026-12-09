# External SDK consumer

This directory is a separate Go module. It consumes WEE through the public
packages instead of importing application internals or relying on the
repository's root module.

The example builds and executes a small Issue Triage workflow with a fixture
provider. It is intentionally credential-free and deterministic: the fixture
returns a valid Contract output, while WEE still performs normal workflow
registration, execution, validation, cost accounting, and event-log
persistence.

Run it from this directory:

```sh
go test ./...
go run .
```

The `replace` directive in `go.mod` points at the checked-out WEE module so the
consumer can be verified before a version is published. A real external
consumer would replace that directive with a tagged module version.
