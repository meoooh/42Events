#!/bin/sh
# Compile the shared vector artwork at each macOS icon scale.
set -eu
cd "$(dirname "$0")/.."
dest=safari/Mac/Assets.xcassets/AppIcon.appiconset
mkdir -p "$dest"
for points in 16 32 128 256 512; do
  for scale in 1 2; do
    size=$((points * scale))
    sed -e 's|viewBox="0 0 1024 1024"|viewBox="-122 -122 1268 1268"|' \
        -e 's|<rect width="1024" height="1024"|<rect rx="220" width="1024" height="1024"|' \
        safari/App/EventTimes.svg | rsvg-convert -w "$size" -h "$size" -o "$dest/mac-icon-${points}@${scale}x.png"
  done
done
