// Package sse reads a model API's answer while the model writes it: a stream of
// server-sent events over one HTTP response.
package sse

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"time"
)

// Silence is how long a stream may send nothing before it counts as stuck. A
// reasoning model can think for minutes before its first word.
const Silence = 5 * time.Minute

// Open sends req and returns its response. The client's own timeout covers a
// whole answer, so a long one would be cut: here only silence ends it.
func Open(client *http.Client, req *http.Request, silence time.Duration) (*http.Response, error) {
	c := *client
	c.Timeout = 0
	ctx, cancel := context.WithCancelCause(req.Context())
	stuck := fmt.Errorf("the model sent nothing for %s", silence)
	b := &body{ctx: ctx, cancel: cancel, silence: silence, timer: time.AfterFunc(silence, func() { cancel(stuck) })}
	resp, err := c.Do(req.WithContext(ctx))
	if err != nil {
		b.timer.Stop()
		return nil, b.explain(err)
	}
	b.ReadCloser, resp.Body = resp.Body, b
	return resp, nil
}

type body struct {
	io.ReadCloser
	ctx     context.Context
	cancel  context.CancelCauseFunc
	silence time.Duration
	timer   *time.Timer
}

func (b *body) Read(p []byte) (int, error) {
	n, err := b.ReadCloser.Read(p)
	if n > 0 {
		b.timer.Reset(b.silence)
	}
	return n, b.explain(err)
}

func (b *body) Close() error {
	b.timer.Stop()
	b.cancel(nil)
	return b.ReadCloser.Close()
}

// explain names the reason a request was cancelled for, when there is one.
func (b *body) explain(err error) error {
	if cause := context.Cause(b.ctx); errors.Is(err, context.Canceled) && cause != nil {
		return cause
	}
	return err
}

// Events calls onData with the data of each event until the stream ends. An
// io.EOF from onData ends it early. Both APIs send one data line per event.
func Events(r io.Reader, onData func(data []byte) error) error {
	s := bufio.NewScanner(r)
	s.Buffer(nil, 1<<20)
	for s.Scan() {
		data, ok := bytes.CutPrefix(s.Bytes(), []byte("data:"))
		if !ok {
			continue
		}
		if err := onData(bytes.TrimSpace(data)); errors.Is(err, io.EOF) {
			return nil
		} else if err != nil {
			return err
		}
	}
	return s.Err()
}
