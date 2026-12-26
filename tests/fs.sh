#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
mkdir -p dist/cache

# 1. File tools in isolation: native/FS.swift must compile without the rest of
#    the app (no Terminal/App/Provider), driven by the standalone test main.
swiftc -module-cache-path "$PWD/dist/cache" native/FS.swift tests/fs_main.swift -o dist/fs-test
dist/fs-test

# 2. Verify the whole native app still compiles. This only writes build
#    artifacts under dist/: it does not rebuild or touch the ui bundles.
clang -c native/pty.c -o dist/pty.o
swiftc -module-cache-path "$PWD/dist/cache" -import-objc-header native/pty.h native/*.swift dist/pty.o -o dist/flux-compile-check
echo "PASS native app compile"
