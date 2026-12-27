#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
mode=${1:-local}
case "$mode" in
  --publishable)
    : "${FLUX_SIGN_IDENTITY:?Set FLUX_SIGN_IDENTITY to a Developer ID Application certificate}"
    : "${FLUX_NOTARY_PROFILE:?Set FLUX_NOTARY_PROFILE to a notarytool Keychain profile}"
    [[ "$FLUX_SIGN_IDENTITY" == "Developer ID Application: "* ]] || exit 1
    xcrun --find notarytool >/dev/null
    xcrun --find stapler >/dev/null
    ;;
  local|--install|--package-built|--install-built) unset FLUX_SIGN_IDENTITY ;;
  *) exit 2 ;;
esac
if [[ "$mode" != --package-built && "$mode" != --install-built ]]; then bash build.sh; fi
app=dist/Flux.app
codesign --verify --deep --strict "$app"
work=$(mktemp -d "$PWD/dist/.release.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
version=$(plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist")
revision=$(plutil -extract CFBundleVersion raw "$app/Contents/Info.plist")
arch=$(uname -m)
lipo "$app/Contents/MacOS/Flux" -verify_arch "$arch"
if [[ "$mode" == --install || "$mode" == --install-built ]]; then
  dest=/Applications/Flux.app
  [[ ! -e "$dest" && ! -L "$dest" ]] || { echo "Flux already installed. Use the update centre."; exit 1; }
  temp=$(mktemp -d /Applications/.Flux-install.XXXXXXXX)
  trap 'rm -rf "$work" "$temp"' EXIT
  ditto "$app" "$temp/Flux.app"
  codesign --verify --deep --strict "$temp/Flux.app"
  mv -n "$temp/Flux.app" "$dest"
  [[ ! -e "$temp/Flux.app" ]]
  codesign --verify --deep --strict "$dest"
  echo "$dest"
  exit 0
fi
notarize(){
  xcrun notarytool submit "$1" --keychain-profile "$FLUX_NOTARY_PROFILE" --wait --output-format json > "$work/submission.json"
  [[ "$(plutil -extract status raw "$work/submission.json")" == Accepted ]] || { cat "$work/submission.json"; exit 1; }
  xcrun stapler staple "$2"
  xcrun stapler validate "$2"
}
out=dist/local
if [[ "$mode" == --publishable ]]; then
  codesign --verify --strict --deep -R 'anchor apple generic and certificate leaf[field.1.2.840.113635.100.6.1.13] exists' "$app"
  ditto -c -k --keepParent "$app" "$work/Flux.zip"
  notarize "$work/Flux.zip" "$app"
  spctl --assess --type execute --verbose "$app"
  out=dist/release
fi
mkdir -p "$work/image" "$out"
ditto "$app" "$work/image/Flux.app"
codesign --verify --deep --strict "$work/image/Flux.app"
ln -s /Applications "$work/image/Applications"
printf 'Перетащите Flux.app в Applications. Если Flux уже установлен, откройте в нём меню Flux → Обновления и диагностика и выберите приложение с этого диска.\n' > "$work/image/Установка.txt"
name="Flux-$version-$revision-$arch.dmg"
dmg="$work/$name"
hdiutil create -quiet -volname "Flux $version" -srcfolder "$work/image" -fs HFS+ -format UDZO "$dmg"
if [[ "$mode" == --publishable ]]; then
  codesign --timestamp --sign "$FLUX_SIGN_IDENTITY" "$dmg"
  notarize "$dmg" "$dmg"
  spctl --assess --type open --context context:primary-signature --verbose "$dmg"
fi
hdiutil verify -quiet "$dmg"
mv "$dmg" "$out/$name"
(cd "$out" && shasum -a 256 "$name" > "$name.sha256" && shasum -a 256 -c "$name.sha256")
echo "$out/$name"
