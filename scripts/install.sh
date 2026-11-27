#!/usr/bin/env sh
set -eu

REPO_ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
INSTALL_DIR="${HOME_COCKPIT_INSTALL_DIR:-${HOME}/.local/bin}"

cd "$REPO_ROOT"

echo "Building web bundle..."
if [ ! -d "web/node_modules" ]; then
  npm --prefix web ci
fi
npm --prefix web run build

mkdir -p "$INSTALL_DIR"
TARGET_BIN="${INSTALL_DIR}/home-cockpit"

echo "Building home-cockpit binary -> ${TARGET_BIN}"
go build -o "$TARGET_BIN" ./cmd/home-cockpit
chmod +x "$TARGET_BIN"

echo "Installed: ${TARGET_BIN}"
case ":${PATH}:" in
  *":${INSTALL_DIR}:"*) ;;
  *)
    echo "Tip: add ${INSTALL_DIR} to PATH (e.g., export PATH=\"${INSTALL_DIR}:\$PATH\")"
    ;;
esac
