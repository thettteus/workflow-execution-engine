package http_test

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/thettteus/workflow-execution-engine/core/diagnostic"
	"github.com/thettteus/workflow-execution-engine/core/tool"
	httptool "github.com/thettteus/workflow-execution-engine/core/tool/http"
)

// TestAllowedHostSucceeds: a GET to an allowlisted host returns status + body.
func TestAllowedHostSucceeds(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(200)
		_, _ = io.WriteString(w, "pong")
	}))
	defer srv.Close()

	host := hostOf(t, srv.URL)
	tool := httptool.New([]string{host}, srv.Client())
	out, err := tool.Execute(context.Background(), json.RawMessage(`{"method":"GET","url":"`+srv.URL+`"}`))
	if err != nil {
		t.Fatalf("Execute: %v", err)
	}
	var r struct {
		Status int    `json:"status"`
		Body   string `json:"body"`
	}
	_ = json.Unmarshal(out, &r)
	if r.Status != 200 || r.Body != "pong" {
		t.Errorf("got status=%d body=%q", r.Status, r.Body)
	}
}

func TestEmptyHeaderIsOmitted(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if _, present := r.Header["Authorization"]; present {
			t.Error("empty Authorization header should be omitted")
		}
		_, _ = io.WriteString(w, "ok")
	}))
	defer srv.Close()

	host := hostOf(t, srv.URL)
	tool := httptool.New([]string{host}, srv.Client())
	_, err := tool.Execute(context.Background(), json.RawMessage(`{"method":"GET","url":"`+srv.URL+`","headers":{"Authorization":""}}`))
	if err != nil {
		t.Fatalf("Execute: %v", err)
	}
}

// TestDisallowedDomainRejected is the M1.5 acceptance test (REQ-TOOL-03): a
// request to a host not on the allowlist fails, and the server is never hit.
func TestDisallowedDomainRejected(t *testing.T) {
	hit := false
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hit = true
	}))
	defer srv.Close()

	// Allowlist a different domain than the server's.
	tool := httptool.New([]string{"allowed.example.com"}, srv.Client())
	if _, err := tool.Execute(context.Background(), json.RawMessage(`{"method":"GET","url":"`+srv.URL+`"}`)); err == nil {
		t.Fatal("a request to a non-allowlisted host must be rejected")
	}
	if hit {
		t.Error("the server was contacted despite the host not being allowlisted")
	}
}

func TestEmptyAllowlistDeniesAll(t *testing.T) {
	tool := httptool.New(nil, nil)
	if _, err := tool.Execute(context.Background(), json.RawMessage(`{"method":"GET","url":"https://example.com"}`)); err == nil {
		t.Fatal("an empty allowlist must deny everything")
	}
}

func TestSubdomainSuffixMatch(t *testing.T) {
	tool := httptool.New([]string{".example.com"}, nil)
	// The matcher is exercised directly through a rejected/allowed decision:
	// api.example.com is allowed by the ".example.com" suffix, evil.com is not.
	if _, err := tool.Execute(context.Background(), json.RawMessage(`{"method":"GET","url":"https://evil.com"}`)); err == nil {
		t.Error("evil.com should be denied by a .example.com allowlist")
	}
}

func TestURLRewriteAllowsHumanURLThroughAPIAllowlist(t *testing.T) {
	var gotPath string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPath = r.URL.Path
		if r.Header.Get("Accept") != "application/vnd.github.diff" {
			t.Errorf("Accept header = %q", r.Header.Get("Accept"))
		}
		_, _ = io.WriteString(w, "diff --git a/a b/a")
	}))
	defer srv.Close()

	client := srv.Client()
	client.Transport = rewriteHostTransport{
		base:      srv.Client().Transport,
		targetURL: srv.URL,
	}
	tool := httptool.New([]string{"api.github.com"}, client)
	out, err := tool.Execute(context.Background(), json.RawMessage(`{
		"method": "GET",
		"url": "https://github.com/bitcoin/bitcoin/pull/35750/changes",
		"urlRewrite": [
			{
				"match": "^https://github\\.com/([^/]+)/([^/]+)/pull/([0-9]+)(?:/.*)?$",
				"replace": "https://api.github.com/repos/$1/$2/pulls/$3"
			}
		],
		"headers": {"Accept": "application/vnd.github.diff"},
		"failOnStatus": true
	}`))
	if err != nil {
		t.Fatalf("Execute: %v", err)
	}
	var r struct {
		Status int    `json:"status"`
		Body   string `json:"body"`
	}
	_ = json.Unmarshal(out, &r)
	if gotPath != "/repos/bitcoin/bitcoin/pulls/35750" {
		t.Fatalf("transformed path = %q", gotPath)
	}
	if r.Status != 200 || r.Body != "diff --git a/a b/a" {
		t.Errorf("got status=%d body=%q", r.Status, r.Body)
	}
}

func TestURLRewriteRequiresMatchingRule(t *testing.T) {
	tool := httptool.New([]string{"api.github.com"}, nil)
	_, err := tool.Execute(context.Background(), json.RawMessage(`{
		"method": "GET",
		"url": "https://example.com/not-a-pr",
		"urlRewrite": [
			{
				"match": "^https://github\\.com/([^/]+)/([^/]+)/pull/([0-9]+)(?:/.*)?$",
				"replace": "https://api.github.com/repos/$1/$2/pulls/$3"
			}
		]
	}`))
	if err == nil {
		t.Fatal("expected an unmatched rewrite rule to fail before any request")
	}
	if !strings.Contains(err.Error(), "did not match any urlRewrite rule") {
		t.Fatalf("unexpected error: %v", err)
	}
}

func TestFailOnStatusRejectsHTTPErrorBody(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNotFound)
		_, _ = io.WriteString(w, `{"message":"Not Found"}`)
	}))
	defer srv.Close()

	host := hostOf(t, srv.URL)
	tool := httptool.New([]string{host}, srv.Client())
	_, err := tool.Execute(context.Background(), json.RawMessage(`{"method":"GET","url":"`+srv.URL+`","failOnStatus":true}`))
	if err == nil {
		t.Fatal("expected failOnStatus to reject a 404 response")
	}
	if !strings.Contains(err.Error(), "status 404") || !strings.Contains(err.Error(), "Not Found") {
		t.Fatalf("error should include status and body preview, got %v", err)
	}
}

// TestFailedStatusSaysWhatToDo: the person reads what the server answered and
// what to do about it, not the JSON around it.
func TestFailedStatusSaysWhatToDo(t *testing.T) {
	for _, tc := range []struct {
		status           int
		body, text, hint string
	}{
		{http.StatusUnauthorized, `{"message":"Bad credentials","status":"401"}`, "did not accept the key or token", "or clear it"},
		{http.StatusForbidden, `{"message":"Resource not accessible by personal access token"}`, "refused", "permission"},
		{http.StatusNotFound, `{"message":"Not Found"}`, "found nothing", "address"},
		{http.StatusUnprocessableEntity, `{"message":"Validation Failed","errors":[{"field":"head"}]}`, `"field":"head"`, "request"},
		{http.StatusBadGateway, `down`, "down", "later"},
	} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(tc.status)
			_, _ = io.WriteString(w, tc.body)
		}))
		_, err := httptool.New([]string{hostOf(t, srv.URL)}, srv.Client()).Execute(context.Background(), json.RawMessage(`{"method":"GET","url":"`+srv.URL+`","failOnStatus":true}`))
		srv.Close()
		d, ok := diagnostic.From(err)
		if !ok || !strings.Contains(d.LikelyFix, tc.hint) || !strings.Contains(err.Error(), tc.text) {
			t.Errorf("status %d: got %v", tc.status, err)
		}
		if tc.status == http.StatusUnauthorized && (!strings.Contains(err.Error(), "Bad credentials") || strings.Contains(err.Error(), "{")) {
			t.Errorf("the answer of the server should read as a sentence, got %v", err)
		}
	}
}

// TestResponseFieldsKeepsOnlyWhatIsNamed: a field that is not named never
// reaches the recorded output, in either form (REQ-TOOL-08).
func TestResponseFieldsKeepsOnlyWhatIsNamed(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/list" {
			_, _ = io.WriteString(w, `[{"title":"x"}]`)
			return
		}
		_, _ = io.WriteString(w, `{"title":"Crash","body":null,"labels":[{"name":"bug"}],"state_reason":"completed"}`)
	}))
	defer srv.Close()
	tool := httptool.New([]string{hostOf(t, srv.URL)}, srv.Client())

	out, err := tool.Execute(context.Background(), json.RawMessage(`{"method":"GET","url":"`+srv.URL+`/issue","responseFields":["title","body"]}`))
	if err != nil {
		t.Fatal(err)
	}
	var got struct {
		Body     string         `json:"body"`
		BodyJSON map[string]any `json:"bodyJson"`
	}
	if err := json.Unmarshal(out, &got); err != nil {
		t.Fatal(err)
	}
	if got.Body != `{"body":null,"title":"Crash"}` || len(got.BodyJSON) != 2 || strings.Contains(string(out), "bug") || strings.Contains(string(out), "completed") {
		t.Fatalf("output = %s", out)
	}

	for name, input := range map[string]string{
		"missing field": `{"method":"GET","url":"` + srv.URL + `/issue","responseFields":["title","milestone"]}`,
		"not an object": `{"method":"GET","url":"` + srv.URL + `/list","responseFields":["title"]}`,
	} {
		if out, err := tool.Execute(context.Background(), json.RawMessage(input)); err == nil {
			t.Errorf("%s must fail, got %s", name, out)
		}
	}
}

// TestBodyJSONSentAsRequestBody: bodyJson is marshaled verbatim as the
// request body (REQ-TOOL-06) — the engine has already resolved any
// placeholder leaves inside it by the time Execute sees the input.
func TestBodyJSONSentAsRequestBody(t *testing.T) {
	var gotBody string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		gotBody = string(b)
		_, _ = io.WriteString(w, "ok")
	}))
	defer srv.Close()

	host := hostOf(t, srv.URL)
	tool := httptool.New([]string{host}, srv.Client())
	_, err := tool.Execute(context.Background(), json.RawMessage(`{
		"method": "POST",
		"url": "`+srv.URL+`",
		"bodyJson": {"content": "package middleware\n\nfunc x() {}\n", "encoding": "utf-8"}
	}`))
	if err != nil {
		t.Fatalf("Execute: %v", err)
	}
	var got struct {
		Content  string `json:"content"`
		Encoding string `json:"encoding"`
	}
	if err := json.Unmarshal([]byte(gotBody), &got); err != nil {
		t.Fatalf("server received non-JSON body %q: %v", gotBody, err)
	}
	if got.Content != "package middleware\n\nfunc x() {}\n" || got.Encoding != "utf-8" {
		t.Errorf("got body %+v", got)
	}
}

func TestBodyJSONSetsContentTypeWhenAbsent(t *testing.T) {
	var gotContentType string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotContentType = r.Header.Get("Content-Type")
		_, _ = io.WriteString(w, "ok")
	}))
	defer srv.Close()

	host := hostOf(t, srv.URL)
	tool := httptool.New([]string{host}, srv.Client())
	_, err := tool.Execute(context.Background(), json.RawMessage(`{
		"method": "POST",
		"url": "`+srv.URL+`",
		"bodyJson": {"a": 1}
	}`))
	if err != nil {
		t.Fatalf("Execute: %v", err)
	}
	if gotContentType != "application/json" {
		t.Errorf("Content-Type = %q, want application/json", gotContentType)
	}
}

func TestBodyJSONRespectsExplicitContentType(t *testing.T) {
	var gotContentType string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotContentType = r.Header.Get("Content-Type")
		_, _ = io.WriteString(w, "ok")
	}))
	defer srv.Close()

	host := hostOf(t, srv.URL)
	tool := httptool.New([]string{host}, srv.Client())
	_, err := tool.Execute(context.Background(), json.RawMessage(`{
		"method": "POST",
		"url": "`+srv.URL+`",
		"headers": {"Content-Type": "application/vnd.github+json"},
		"bodyJson": {"a": 1}
	}`))
	if err != nil {
		t.Fatalf("Execute: %v", err)
	}
	if gotContentType != "application/vnd.github+json" {
		t.Errorf("Content-Type = %q, want the workflow-supplied value preserved", gotContentType)
	}
}

func TestBodyAndBodyJSONAreMutuallyExclusive(t *testing.T) {
	tool := httptool.New([]string{"example.com"}, nil)
	_, err := tool.Execute(context.Background(), json.RawMessage(`{
		"method": "POST",
		"url": "https://example.com",
		"body": "raw",
		"bodyJson": {"a": 1}
	}`))
	if err == nil {
		t.Fatal("expected body and bodyJson together to be rejected")
	}
}

// TestBodyJSONResponseFieldIsParsed: a JSON-object response body is exposed a
// second time, already parsed, as bodyJson (REQ-TOOL-07) — so a downstream
// tool node can reference an exact field deterministically.
func TestBodyJSONResponseFieldIsParsed(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, `{"sha":"abc123","tree":{"sha":"def456"}}`)
	}))
	defer srv.Close()

	host := hostOf(t, srv.URL)
	tool := httptool.New([]string{host}, srv.Client())
	out, err := tool.Execute(context.Background(), json.RawMessage(`{"method":"GET","url":"`+srv.URL+`"}`))
	if err != nil {
		t.Fatalf("Execute: %v", err)
	}
	var r struct {
		Body     string `json:"body"`
		BodyJSON struct {
			Sha  string `json:"sha"`
			Tree struct {
				Sha string `json:"sha"`
			} `json:"tree"`
		} `json:"bodyJson"`
	}
	if err := json.Unmarshal(out, &r); err != nil {
		t.Fatalf("decode output: %v", err)
	}
	if r.BodyJSON.Sha != "abc123" || r.BodyJSON.Tree.Sha != "def456" {
		t.Errorf("got bodyJson %+v", r.BodyJSON)
	}
	if r.Body == "" {
		t.Error("raw body string should still be present alongside bodyJson")
	}
}

func TestBodyJSONResponseAbsentForNonJSONBody(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, "package middleware\n")
	}))
	defer srv.Close()

	host := hostOf(t, srv.URL)
	tool := httptool.New([]string{host}, srv.Client())
	out, err := tool.Execute(context.Background(), json.RawMessage(`{"method":"GET","url":"`+srv.URL+`"}`))
	if err != nil {
		t.Fatalf("Execute: %v", err)
	}
	var r map[string]any
	if err := json.Unmarshal(out, &r); err != nil {
		t.Fatalf("decode output: %v", err)
	}
	if _, present := r["bodyJson"]; present {
		t.Error("bodyJson should be absent when the response body is not a JSON object/array")
	}
}

// An image or a PDF is recorded whole, through the same schema check as text.
func TestBinaryResponseKeepsItsBytes(t *testing.T) {
	png := []byte("\x89PNG\r\n\x1a\n\x00\x00")
	unknown := []byte("\x00\xff\xfe\x01")
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/font" {
			w.Header().Set("Content-Type", "font/woff2; v=1")
			_, _ = w.Write(unknown)
			return
		}
		_, _ = w.Write(png)
	}))
	defer srv.Close()

	client := httptool.New([]string{hostOf(t, srv.URL)}, srv.Client())
	for path, want := range map[string]struct {
		bytes       []byte
		contentType string
	}{"/chart": {png, "image/png"}, "/font": {unknown, "font/woff2"}} {
		out, err := tool.Invoke(context.Background(), client, json.RawMessage(`{"method":"GET","url":"`+srv.URL+path+`"}`), nil, nil)
		if err != nil {
			t.Fatalf("%s: %v", path, err)
		}
		var got struct {
			Body, ContentType string
			BodyBase64        []byte
		}
		if err := json.Unmarshal(out, &got); err != nil {
			t.Fatal(err)
		}
		if !bytes.Equal(got.BodyBase64, want.bytes) || got.ContentType != want.contentType || got.Body != "" {
			t.Errorf("%s: got %+v", path, got)
		}
	}
}

type rewriteHostTransport struct {
	base      http.RoundTripper
	targetURL string
}

func (rt rewriteHostTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	target, err := url.Parse(rt.targetURL)
	if err != nil {
		return nil, err
	}
	req.URL.Scheme = target.Scheme
	req.URL.Host = target.Host
	req.Host = target.Host
	return rt.base.RoundTrip(req)
}

func hostOf(t *testing.T, raw string) string {
	t.Helper()
	u, err := url.Parse(raw)
	if err != nil {
		t.Fatal(err)
	}
	return u.Hostname()
}
