// Package web holds the browser client, embedded into the binary.
package web

import (
	"embed"
	"io/fs"
)

//go:embed index.html favicon.svg manifest.webmanifest css js img
var files embed.FS

// FS returns the client files rooted at the web directory.
func FS() fs.FS { return files }
