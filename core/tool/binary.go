package tool

import (
	"encoding/base64"
	"mime"
	"net/http"
	"strings"
	"unicode/utf8"
)

// Binary encodes bytes that are not text, such as a PDF or an image. An output
// is JSON, whose strings would replace those bytes. contentType is what they
// look like, or else what their source declared. ok is false for text, in any
// character set.
func Binary(data []byte, declared string) (encoded, contentType string, ok bool) {
	contentType = http.DetectContentType(data)
	if utf8.Valid(data) || strings.HasPrefix(contentType, "text/") {
		return "", "", false
	}
	if media, _, err := mime.ParseMediaType(declared); err == nil && contentType == "application/octet-stream" {
		contentType = media
	}
	return base64.StdEncoding.EncodeToString(data), contentType, true
}
