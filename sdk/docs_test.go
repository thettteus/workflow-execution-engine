package sdk

import (
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"strings"
	"testing"
)

// The UI's Docs view ships docs/sdk-reference.md, so every exported function,
// method, type, and struct field of this package must be on that page
// (REQ-UI-29).
func TestSDKReferenceCoversEveryExportedName(t *testing.T) {
	b, err := os.ReadFile("../docs/sdk-reference.md")
	if err != nil {
		t.Fatal(err)
	}
	doc := string(b)
	pkgs, err := parser.ParseDir(token.NewFileSet(), ".", func(fi os.FileInfo) bool {
		return !strings.HasSuffix(fi.Name(), "_test.go")
	}, 0)
	if err != nil {
		t.Fatal(err)
	}
	check := func(name string) {
		if ast.IsExported(name) && !strings.Contains(doc, name) {
			t.Errorf("docs/sdk-reference.md does not mention %s", name)
		}
	}
	for _, f := range pkgs["sdk"].Files {
		ast.Inspect(f, func(n ast.Node) bool {
			switch n := n.(type) {
			case *ast.FuncDecl:
				check(n.Name.Name)
			case *ast.TypeSpec:
				check(n.Name.Name)
				if st, ok := n.Type.(*ast.StructType); ok && ast.IsExported(n.Name.Name) {
					for _, field := range st.Fields.List {
						for _, name := range field.Names {
							check(name.Name)
						}
					}
				}
			}
			return true
		})
	}
}
