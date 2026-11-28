#!/usr/bin/env bash
# Install the GoalWeaver skill.
#   ./install.sh claude [--project]   Claude Code  -> ~/.claude/skills/goalweaver  (or ./.claude/skills)
#   ./install.sh codex  [--project]   Codex        -> ~/.agents/skills/goalweaver  (or ./.agents/skills)
#   ./install.sh all    [--project]   both
#   ./install.sh zip                  dist/goalweaver.zip for Claude.ai / Claude desktop (Settings -> Capabilities -> Skills)
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC="$HERE/skills/goalweaver"
TARGET="${1:-}"; SCOPE="${2:-}"

copy_to() {
  local base="$1"; local dest="$base/goalweaver"
  mkdir -p "$base"
  rm -rf "$dest"
  if command -v rsync >/dev/null 2>&1; then
    rsync -a --exclude '__pycache__' --exclude '.goalweaver_cache' "$SRC/" "$dest/"
  else
    cp -R "$SRC" "$dest"; find "$dest" -name '__pycache__' -prune -exec rm -rf {} +
  fi
  echo "installed -> $dest"
}

root_for() {  # $1 = .claude | .agents
  if [ "$SCOPE" = "--project" ]; then echo "$PWD/$1/skills"; else echo "$HOME/$1/skills"; fi
}

check_python() {
  if ! command -v python3 >/dev/null 2>&1; then echo "warning: python3 not found; the skill's scripts need Python 3.9+ with numpy" >&2; return; fi
  python3 -c "import numpy" 2>/dev/null || echo "note: numpy is missing; install it with: pip install numpy" >&2
}

case "$TARGET" in
  claude) copy_to "$(root_for .claude)"; check_python ;;
  codex)  copy_to "$(root_for .agents)"; check_python ;;
  all)    copy_to "$(root_for .claude)"; copy_to "$(root_for .agents)"; check_python ;;
  zip)
    mkdir -p "$HERE/dist"; rm -f "$HERE/dist/goalweaver.zip"
    (cd "$HERE/skills" && zip -qr "$HERE/dist/goalweaver.zip" goalweaver -x '*/__pycache__/*' '*/.goalweaver_cache/*')
    echo "built -> dist/goalweaver.zip (upload it under Settings -> Capabilities -> Skills)" ;;
  *) sed -n '2,6p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
echo "Restart the agent if the skill does not show up."
