#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/screenshots"
browser=${CHROME:-}
for candidate in "/Applications/Helium.app/Contents/MacOS/Helium" "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"; do
  if [ -z "$browser" ] && [ -x "$candidate" ]; then browser=$candidate; fi
done
if [ -z "$browser" ]; then
  echo "No Chromium browser found: install Helium or Chrome, or set CHROME to a Chromium binary." >&2
  exit 1
fi
if ! command -v cwebp >/dev/null; then
  echo "cwebp not found: install it with 'brew install webp'." >&2
  exit 1
fi
if ! command -v ffmpeg >/dev/null; then
  echo "ffmpeg not found: install it with 'brew install ffmpeg'." >&2
  exit 1
fi
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp ./*.html ./*.webp ../../public/favicon.svg "$tmp"
shot() {
  "$browser" --headless=new --disable-gpu --hide-scrollbars --no-first-run --user-data-dir="$tmp/profile" \
    --window-size="$2,$3" --force-device-scale-factor="$4" --default-background-color=00000000 \
    --screenshot="$tmp/$1.png" "file://$tmp/${5:-$1.html}" >/dev/null 2>&1
  [ -s "$tmp/$1.png" ] || { echo "Rendering $1.html failed: run $browser by hand to see why." >&2; exit 1; }
}
shot desktop 1024 640 2
shot iphone 655 1363 1
shot proposal 1024 640 2 desktop.html#proposal
shot notes 1024 640 2 desktop.html#notes
node ../build-keyboard-demo.mjs "$tmp" ../../public/screenshots/keyboard.mp4
sed 's/iphone-app.webp/actions-app.webp/' iphone.html > "$tmp/actions.html"
shot actions 655 1363 1
shot folded 610 849 1
shot laptop 800 1116 1
shot macbook 1060 718 1
shot duo 810 804 1
shot og 1200 630 1
cp "$tmp/og.png" ../../public/og.png
for name in macbook duo iphone actions; do
  cwebp -quiet -q 84 -alpha_q 100 -m 6 -sharp_yuv "$tmp/$name.png" -o "../../public/screenshots/$name.webp"
done
