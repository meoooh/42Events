#!/usr/bin/env python3
"""Create an AMO-ready XPI containing only the Firefox extension files."""

import json
from pathlib import Path
import zipfile


ROOT = Path(__file__).resolve().parents[1]
manifest = json.loads((ROOT / "manifest.json").read_text())
output = ROOT / "dist" / f"42_events-{manifest['version']}.xpi"
output.parent.mkdir(exist_ok=True)

with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as archive:
    archive.writestr("manifest.json", json.dumps(manifest, indent=2) + "\n")
    for name in ("icon.png", "index.html", "scripts/index.js", "PRIVACY.md"):
        archive.write(ROOT / name, name)

print(output)
