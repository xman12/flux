#!/bin/bash
set -eu
cd "$(dirname "$0")"
mkdir -p dist/cache
stage=$(mktemp -d dist/.flux-build.XXXXXXXX)
bundle="$stage/Flux.app"
app="$bundle/Contents"
res="$app/Resources"
mkdir -p "$app/MacOS" "$res/shell"
cp shell/.zshenv shell/.zprofile shell/.zshrc shell/.zlogin shell/ssh.bash "$res/shell/"
cp ui/index.html "$res/"
node_modules/.bin/esbuild ui/main.js --bundle --minify --outfile="$res/main.js"
cp native/Info.plist "$app/"
if [ ! -f dist/Flux.icns ] || [ native/icon.swift.in -nt dist/Flux.icns ]; then bash icon.sh; fi
cp dist/Flux.icns "$res/"
clang -c native/pty.c -o dist/pty.o
swiftc -module-cache-path "$PWD/dist/cache" -import-objc-header native/pty.h native/*.swift dist/pty.o -o "$app/MacOS/Flux"
codesign --force --sign - "$bundle"
codesign --verify --deep --strict "$bundle"
# Keep the old bundle intact when it contains user data or a modified signature.
if [ -d dist/Flux.app ]; then
  mv dist/Flux.app "$stage/previous"
fi
if ! mv "$bundle" dist/Flux.app; then
  if [ -d "$stage/previous" ]; then mv "$stage/previous" dist/Flux.app; fi
  exit 1
fi
if [ -d "$stage/previous" ]; then
  if [ -e "$stage/previous/Contents/Resources/shell/.zsh_history" ] || ! codesign --verify --strict "$stage/previous" 2>/dev/null; then
    echo "Previous bundle preserved in $stage/previous"
  else
    # Retain only the last clean rollback build.
    ditto "$stage/previous" dist/.flux-previous
    /bin/rm -rf "$stage/previous"
    rmdir "$stage"
  fi
else
  rmdir "$stage"
fi
