#!/usr/bin/env bash
# Copy the plugin into Omarchy's plugin folder (symlinks are rejected there).
set -euo pipefail
src="$(cd "$(dirname "$0")" && pwd)"
dest="$HOME/.config/omarchy/plugins/hamradio.solar-condition"
mkdir -p "$dest/i18n"
cp "$src/manifest.json" "$src/BarWidget.qml" "$src/Model.js" "$dest/"
cp "$src"/i18n/*.json "$dest/i18n/"
omarchy plugin validate "$dest"
echo "Installed to $dest"
