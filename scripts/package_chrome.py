#!/usr/bin/env python3
"""Create a Chrome Web Store ZIP without Firefox-only manifest settings."""

import json

from package_common import desktop_package, package_parser
from revision import ROOT


if __name__ == "__main__":
    args = package_parser(__doc__).parse_args()
    manifest = json.loads((ROOT / "manifest.json").read_text())
    manifest.pop("browser_specific_settings", None)
    manifest["minimum_chrome_version"] = "111"
    print(desktop_package(args.output_dir / f"42-events-chrome-{manifest['version']}.zip", manifest))
