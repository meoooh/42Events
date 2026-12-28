#!/usr/bin/env python3
"""Make a standalone Safari Web Extension ZIP from the Xcode target's web files."""
import argparse
import json
from pathlib import Path
import zipfile

from revision import ROOT, revision


SAFARI = ROOT / "safari"


def extension_files(entries, target, directory=SAFARI):
    for entry in entries:
        path = directory / entry.get("path", "")
        if target + "/resources" in entry.get("target-membership", []) and path.name != "PrivacyInfo.xcprivacy":
            yield path
        yield from extension_files(entry.get("children", []), target, path)


def package(macos=False):
    project = json.loads((SAFARI / "IntraEvents.xcodeproj/project.xcproj").read_text())
    manifest = json.loads((SAFARI / "Extension/manifest.json").read_text())
    version = project["build-settings"]["MARKETING_VERSION"]
    if version != manifest["version"]:
        raise ValueError("Safari app and extension versions differ")
    target = "42 Events Extension" if macos else "IntraEvents Extension"
    platform = "macos-" if macos else ""
    output = ROOT / "dist" / f"42-events-safari-{platform}{version}.zip"
    output.parent.mkdir(exist_ok=True)
    with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for path in extension_files(project["files"], target):
            archive.write(path, path.name)
        if macos:
            # Xcode puts both desktop scripts at the root of the Safari bundle.
            popup = (ROOT / "index.html").read_bytes()
            archive.writestr(manifest["action"]["default_popup"],
                             popup.replace(b"scripts/popup-version.js", b"popup-version.js"))
        archive.writestr("revision.txt", revision() + "\n")
    return output


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--macos", action="store_true", help="Use the desktop popup and resources")
    print(package(parser.parse_args().macos))
