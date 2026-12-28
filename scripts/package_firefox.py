#!/usr/bin/env python3
"""Create an AMO-ready XPI containing only the Firefox extension files."""

import json

from package_common import desktop_package, package_parser
from revision import ROOT


if __name__ == "__main__":
    args = package_parser(__doc__).parse_args()
    manifest = json.loads((ROOT / "manifest.json").read_text())
    print(desktop_package(args.output_dir / f"42_events-{manifest['version']}.xpi", manifest))
