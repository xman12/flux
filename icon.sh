#!/bin/bash
set -eu
cd "$(dirname "$0")"
mkdir -p dist/Flux.iconset
swift -module-cache-path "$PWD/dist/cache" - < native/icon.swift.in
for size in 16 32 128 256 512; do
  sips -z "$size" "$size" dist/icon.png --out "dist/Flux.iconset/icon_${size}x${size}.png" >/dev/null
  sips -z "$((size*2))" "$((size*2))" dist/icon.png --out "dist/Flux.iconset/icon_${size}x${size}@2x.png" >/dev/null
done
iconutil -c icns dist/Flux.iconset
