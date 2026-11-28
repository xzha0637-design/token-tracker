#!/usr/bin/env bash
# One-line zero-config installer for Token Tracker (Google Antigravity Plugin)
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/xzha0637-design/token-tracker/main/install.sh | bash
#   curl -fsSL https://raw.githubusercontent.com/xzha0637-design/token-tracker/main/install.sh | bash -s -- --uninstall
set -euo pipefail

REPO_URL="${TOKEN_TRACKER_REPO:-https://github.com/xzha0637-design/token-tracker.git}"
REF="${TOKEN_TRACKER_REF:-main}"
INSTALL_DIR="${TOKEN_TRACKER_DIR:-$HOME/.gemini/config/plugins/token-tracker}"
UNINSTALL=0

for arg in "$@"; do
  case "$arg" in
    --uninstall|-u) UNINSTALL=1 ;;
    --ref=*) REF="${arg#*=}" ;;
    --dir=*) INSTALL_DIR="${arg#*=}" ;;
  esac
done

if [ "$UNINSTALL" -eq 1 ]; then
  if [ -d "$INSTALL_DIR" ]; then
    rm -rf "$INSTALL_DIR"
    echo "✓ Removed Token Tracker from $INSTALL_DIR"
  else
    echo "Token Tracker is not installed at $INSTALL_DIR"
  fi
  echo "  (Your custom pricing.json in ~/.gemini/antigravity/plugin_data/token-tracker/ was preserved.)"
  exit 0
fi

if ! command -v node >/dev/null 2>&1; then
  echo "✗ Node.js 20+ is required (https://nodejs.org)." >&2
  exit 1
fi

NODE_MAJOR=$(node -p "parseInt(process.versions.node.split('.')[0], 10)")
if [ "$NODE_MAJOR" -lt 20 ]; then
  echo "✗ Node.js 20+ is required (found v$(node -v))." >&2
  exit 1
fi

mkdir -p "$(dirname "$INSTALL_DIR")"

if [ -d "$INSTALL_DIR/.git" ]; then
  echo "▸ Updating existing Token Tracker at $INSTALL_DIR..."
  git -C "$INSTALL_DIR" fetch --depth 1 origin "$REF"
  git -C "$INSTALL_DIR" checkout -q FETCH_HEAD
else
  if [ -d "$INSTALL_DIR" ]; then
    echo "▸ Replacing existing directory at $INSTALL_DIR..."
    rm -rf "$INSTALL_DIR"
  fi
  echo "▸ Installing Token Tracker ($REF) to $INSTALL_DIR..."
  if command -v git >/dev/null 2>&1; then
    git clone --depth 1 --branch "$REF" "$REPO_URL" "$INSTALL_DIR"
  else
    TMP_TAR=$(mktemp)
    trap 'rm -f "$TMP_TAR"' EXIT
    curl -fsSL "https://github.com/xzha0637-design/token-tracker/archive/refs/heads/${REF}.tar.gz" -o "$TMP_TAR"
    mkdir -p "$INSTALL_DIR"
    tar -xzf "$TMP_TAR" -C "$INSTALL_DIR" --strip-components=1
  fi
fi

echo "▸ Running self-check..."
node "$INSTALL_DIR/scripts/token_stats.mjs" --audit --lang en >/dev/null

echo ""
echo "✅ Token Tracker installed successfully at:"
echo "   $INSTALL_DIR"
echo ""
echo "Next steps:"
echo "  1. Open Antigravity → Left Sidebar → Plugins → Token Tracker (or toggle ON in Customizations)."
echo "  2. In any chat, type /context (instant 0-LLM local report) or /context card (interactive SVG)."
echo "  3. Click '+' → Context Monitor in the right side panel to pin a live monitor beside Chat."
