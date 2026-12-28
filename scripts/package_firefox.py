#!/usr/bin/env python3
"""Create an AMO-ready XPI containing only the Firefox extension files."""

import json
import zipfile

from revision import ROOT, revision

manifest = json.loads((ROOT / "manifest.json").read_text())
output = ROOT / "dist" / f"42_events-{manifest['version']}.xpi"
output.parent.mkdir(exist_ok=True)

with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as archive:
    archive.writestr("manifest.json", json.dumps(manifest, indent=2) + "\n")
    archive.writestr("revision.txt", revision() + "\n")
    for name in ("icon.png", "index.html", "scripts/index.js", "scripts/popup-version.js", "PRIVACY.md"):
        archive.write(ROOT / name, name)

print(output)
