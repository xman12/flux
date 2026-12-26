#!/bin/bash
set -eu
cd "$(dirname "$0")"
bash build.sh
node tests/remote.mjs
node tests/manual.mjs
node tests/filter.mjs
node tests/buffer-html.mjs
node tests/highlight.mjs
node tests/markdown.mjs
node tests/agent-session.mjs
node tests/agent.mjs
node tests/agent-remote.mjs
bash tests/complete.sh
bash tests/fs.sh
dest=$(mktemp -d dist/.test.XXXXXXXX)/FluxTests.app
mkdir -p dist/test-home
ditto dist/Flux.app "$dest"
swiftc -D TESTING -module-cache-path "$PWD/dist/cache" -import-objc-header native/pty.h native/*.swift tests/check.swift dist/pty.o -o "$dest/Contents/MacOS/Flux"
codesign --force --sign - "$dest"
mkdir -p dist/fixture
clang tests/session.c -o dist/fixture/ssh
portfile=$(mktemp)
node tests/mock.mjs > "$portfile" &
mock=$!
trap 'kill "$mock" 2>/dev/null || true; wait "$mock" 2>/dev/null || true; unlink "$portfile"' EXIT
for n in {1..50}; do [ -s "$portfile" ] && break; sleep .1; done
read -r api sshport user < "$portfile"
FLUX_SSH_USER="$user" FLUX_SSH_PORT="$sshport" FLUX_MOCK_PORT="$api" ZDOTDIR="$PWD/dist/test-home" "$dest/Contents/MacOS/Flux"
codesign --verify --deep --strict "$dest"
test ! -e "$dest/Contents/Resources/shell/.zsh_history"
codesign --verify --deep --strict dist/Flux.app
