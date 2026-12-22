#!/usr/bin/env bash
# Installs Friday, or finishes an install that stopped halfway. macOS and Linux.
#
#   curl -fsSL https://raw.githubusercontent.com/sathvikc/friday/main/install.sh | bash
#
# It works while the repository is public. For a private one, clone it yourself and run ./install.sh there.
# FRIDAY_DIR (where to put it), FRIDAY_BRANCH and FRIDAY_REPO change the defaults. Arguments go to `friday install`.
set -euo pipefail

main() {
  local repo="${FRIDAY_REPO:-https://github.com/sathvikc/friday.git}"
  local dir="${FRIDAY_DIR:-$HOME/.local/share/friday}"
  local branch="${FRIDAY_BRANCH:-main}"

  fail() { printf 'error: %s\n' "$1" >&2; exit 1; }
  command -v git >/dev/null || fail 'Friday needs git: https://git-scm.com/downloads'
  command -v node >/dev/null || fail 'Friday needs Node.js 22 or newer: https://nodejs.org/en/download'
  command -v npm >/dev/null || fail 'Friday needs npm, which comes with Node.js: https://nodejs.org/en/download'
  node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)' || fail "Friday needs Node.js 22 or newer, and this is $(node --version): https://nodejs.org/en/download"

  if [ -e "$dir/.git" ]; then
    printf 'Friday is already in %s; building it as it is.\n' "$dir"
  elif [ -e "$dir" ] && [ -n "$(ls -A "$dir")" ]; then
    fail "$dir exists and isn't Friday. Move it, or set FRIDAY_DIR to another folder."
  else
    printf 'Getting Friday...\n'
    # Every branch, so `friday update --branch` can switch to one later. Never asks for a password.
    GIT_TERMINAL_PROMPT=0 git clone --quiet --branch "$branch" "$repo" "$dir" || fail "Couldn't get $repo. If it is private, clone it yourself and run ./install.sh there."
  fi

  printf 'Building it...\n'
  local log
  log="$(mktemp)"
  (cd "$dir" && npm ci --no-audit --no-fund && npm run build) >"$log" 2>&1 || { tail -n 15 "$log" >&2; fail "The build failed. All of it is in $log"; }
  rm -f "$log"

  # Piped into bash, stdin is this script, so the questions read the terminal itself.
  if [ -t 0 ] || [ "$#" -gt 0 ]; then
    node "$dir/dist/src/cli.js" install "$@"
  elif [ -t 1 ] && (: </dev/tty) 2>/dev/null; then
    node "$dir/dist/src/cli.js" install </dev/tty
  else
    printf 'Friday is built. Set it up in a terminal with:\n  node "%s/dist/src/cli.js" install\n' "$dir"
  fi
}

# Called on the last line, so a download that stops halfway runs nothing.
main "$@"
