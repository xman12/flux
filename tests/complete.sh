#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
mkdir -p dist/cache

# 1. Completion logic in isolation, driven by the standalone test main.
swiftc -module-cache-path "$PWD/dist/cache" native/Complete.swift tests/complete_main.swift -o dist/complete-test
dist/complete-test

# 2. Verify the whole native app still compiles. This only writes build
#    artifacts under dist/: it does not rebuild or touch the ui bundles.
clang -c native/pty.c -o dist/pty.o
swiftc -module-cache-path "$PWD/dist/cache" -import-objc-header native/pty.h native/*.swift dist/pty.o -o dist/flux-compile-check
echo "PASS native app compile"
