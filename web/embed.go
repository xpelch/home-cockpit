package web

import (
	"embed"
	"io/fs"
)

//go:embed all:dist
var embeddedAssets embed.FS

// DistFS returns the embedded frontend build directory.
func DistFS() (fs.FS, error) {
	return fs.Sub(embeddedAssets, "dist")
}
