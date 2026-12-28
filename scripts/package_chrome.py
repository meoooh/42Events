#!/usr/bin/env python3
"""Create a Chrome Web Store ZIP without Firefox-only manifest settings."""

import json
import zipfile

from revision import ROOT, revision

manifest = json.loads((ROOT / "manifest.json").read_text())
manifest.pop("browser_specific_settings", None)
manifest["minimum_chrome_version"] = "111"

output = ROOT / "dist" / f"42-events-chrome-{manifest['version']}.zip"
output.parent.mkdir(exist_ok=True)
with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as archive:
    archive.writestr("manifest.json", json.dumps(manifest, indent=2) + "\n")
    archive.writestr("revision.txt", revision() + "\n")
    for name in ("icon.png", "index.html", "scripts/index.js", "scripts/popup-version.js", "PRIVACY.md"):
        archive.write(ROOT / name, name)
print(output)
