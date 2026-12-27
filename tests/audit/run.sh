#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../.."
mkdir -p dist/audit
root=$(mktemp -d "$PWD/dist/audit/probe.XXXXXXXX")
cleanup() {
  if [[ -n "${mock_pid:-}" ]]; then
    kill "$mock_pid" 2>/dev/null || true
    wait "$mock_pid" 2>/dev/null || true
  fi
  cd "$root/.."
  rm -rf -- "$root"
}
mock_pid=
trap cleanup EXIT
cp -R native tests/audit/{probe.swift,privacy.swift,loopback.mjs} "$root/"
testName=probe
if [[ "${1:-}" == privacy ]]; then testName=privacy; fi
cd "$root"
mkdir -p dist/{cache,test-home}
ditto "$root/../../Flux.app" dist/FluxProbe.app
sed -i '' '/window.setFrameAutosaveName/d' native/main.swift
clang -mmacosx-version-min=14.0 -c native/pty.c -o dist/pty.o
app=dist/FluxProbe.app
swiftc -D TESTING -target "$(uname -m)-apple-macosx14.0" -module-cache-path "$PWD/dist/cache" -import-objc-header native/pty.h native/*.swift "$testName.swift" dist/pty.o -o "$app/Contents/MacOS/Flux"
codesign --force --sign - "$app"
export ZDOTDIR="$PWD/dist/test-home"
unset FLUX_TEST_LAYOUT
if [[ "$testName" == privacy ]]; then
  node loopback.mjs &
  mock_pid=$!
  for i in {1..50}; do [[ -s port ]] && break; sleep .1; done
  FLUX_MOCK_PORT="$(cat port)" "$app/Contents/MacOS/Flux"
  test ! -f unexpected
  exit 0
fi
export FLUX_MOCK_PORT=0
for quick in 1 1 1 1 0; do
  FLUX_SHORT="$quick" FLUX_PROBE_START=$(python3 -c 'import time; print(time.monotonic())') "$app/Contents/MacOS/Flux"
done
