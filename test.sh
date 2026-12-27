#!/bin/bash
set -eu
cd "$(dirname "$0")"
bash build.sh
node tests/remote.mjs
node tests/manual.mjs
node tests/workspace.mjs
node tests/stability.mjs
node tests/workflows.mjs
node tests/monitor.mjs
node tests/infra.mjs
node tests/git.mjs
node tests/knowledge.mjs
node tests/journal.mjs
node tests/appearance.mjs
node tests/mcp.mjs
node tests/model-config.mjs
node tests/ssh.mjs
node tests/ssh-input.mjs
node tests/filter.mjs
node tests/buffer-html.mjs
node tests/highlight.mjs
node tests/completion.mjs
node tests/markdown.mjs
node tests/agent-session.mjs
node tests/admin.mjs
node tests/agent.mjs
node tests/agent-remote.mjs
bash tests/complete.sh
bash tests/fs.sh
dest=$(mktemp -d dist/.test.XXXXXXXX)/FluxTests.app
mkdir -p dist/test-home
ditto dist/Flux.app "$dest"
swiftc -D TESTING -module-cache-path "$PWD/dist/cache" -import-objc-header native/pty.h native/*.swift tests/check.swift tests/mcp-check.swift tests/release-check.swift dist/pty.o -o "$dest/Contents/MacOS/Flux"
codesign --force --sign - "$dest"
mkdir -p dist/fixture
clang tests/session.c -o dist/fixture/ssh
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export FLUX_GIT_FIXTURE
FLUX_GIT_FIXTURE=$(mktemp -d "$PWD/dist/.git-ui.XXXXXXXX")
(
  cd "$FLUX_GIT_FIXTURE"
  git init -q -b main
  git config user.name "Flux Test"
  git config user.email test@example.invalid
  echo base > config.txt
  git add config.txt
  git commit -qm base
  git switch -qc feature
  echo feature > config.txt
  git commit -qam feature
  git switch -q main
  echo main > config.txt
  git commit -qam main
  git merge feature >/dev/null 2>&1 || test -f .git/MERGE_HEAD
)
git clone --no-local -q "$FLUX_GIT_FIXTURE" "$FLUX_GIT_FIXTURE-ssh"
portfile=$(mktemp)
node tests/mock.mjs > "$portfile" &
mock=$!
trap 'kill "$mock" 2>/dev/null || true; wait "$mock" 2>/dev/null || true; unlink "$portfile"' EXIT
for n in {1..50}; do [ -s "$portfile" ] && break; sleep .1; done
read -r api sshport user < "$portfile"
export FLUX_MCP_NODE="$(command -v node)"
export FLUX_TEST_LAYOUT=$(uuidgen)
FLUX_SSH_USER="$user" FLUX_SSH_PORT="$sshport" FLUX_MOCK_PORT="$api" ZDOTDIR="$PWD/dist/test-home" "$dest/Contents/MacOS/Flux"
FLUX_RESTORE_CHECK=1 FLUX_MOCK_PORT="$api" ZDOTDIR="$PWD/dist/test-home" "$dest/Contents/MacOS/Flux"
codesign --verify --deep --strict "$dest"
test ! -e "$dest/Contents/Resources/shell/.zsh_history"
codesign --verify --deep --strict dist/Flux.app
