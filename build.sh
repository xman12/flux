#!/bin/bash
set -euo pipefail
export MACOSX_DEPLOYMENT_TARGET=14.0
cd "$(dirname "$0")"
mkdir -p dist/cache
stage=$(mktemp -d dist/.flux-build.XXXXXXXX)
bundle="$stage/Flux.app"
app="$bundle/Contents"
res="$app/Resources"
mkdir -p "$app/MacOS" "$res/shell"
cp shell/.zshenv shell/.zprofile shell/.zshrc shell/.zlogin shell/ssh.bash "$res/shell/"
cp ui/index.html "$res/"
node ui/bundle.mjs "$res/main.js"
version=$(node -p "require('./package.json').version")
revision=$(node -p "require('./package.json').fluxBuild")
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && "$revision" =~ ^[1-9][0-9]*$ ]] || exit 1
cp native/Info.plist "$app/"
plutil -replace CFBundleShortVersionString -string "$version" "$app/Info.plist"
plutil -replace CFBundleVersion -string "$revision" "$app/Info.plist"
if [ ! -f dist/Flux.icns ] || [ native/icon.swift.in -nt dist/Flux.icns ]; then bash icon.sh; fi
cp dist/Flux.icns "$res/"
clang -c native/pty.c -o dist/pty.o
swiftc -target "$(uname -m)-apple-macosx14.0" -module-cache-path "$PWD/dist/cache" -import-objc-header native/pty.h native/*.swift dist/pty.o -o "$app/MacOS/Flux"
if [[ -n "${FLUX_SIGN_IDENTITY:-}" ]]; then
  codesign --force --options runtime --timestamp --sign "$FLUX_SIGN_IDENTITY" "$bundle"
else
  codesign --force --sign - "$bundle"
fi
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
    # Never merge a previous bundle with an older one.
    if [[ -d dist/.flux-previous ]]; then
      mv dist/.flux-previous "$stage/older"
      if codesign --verify --deep --strict "$stage/older" 2>/dev/null && [[ ! -e "$stage/older/Contents/Resources/shell/.zsh_history" ]]; then
        rm -rf "$stage/older"
      fi
    fi
    ditto "$stage/previous" dist/.flux-previous
    /bin/rm -rf "$stage/previous"
    rmdir "$stage" 2>/dev/null || true
  fi
else
  rmdir "$stage"
fi
