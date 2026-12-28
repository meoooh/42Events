#!/usr/bin/env python3
"""Make a standalone Safari Web Extension ZIP from the Xcode target's web files."""
import json

from package_common import package_archive, package_parser
from revision import ROOT


SAFARI = ROOT / "safari"


def extension_files(entries, target, directory=SAFARI):
    for entry in entries:
        path = directory / entry.get("path", "")
        if target + "/resources" in entry.get("target-membership", []) and path.name != "PrivacyInfo.xcprivacy":
            yield path
        yield from extension_files(entry.get("children", []), target, path)


def package(macos=False, output_dir=ROOT / "dist", include_build=False):
    project = json.loads((SAFARI / "IntraEvents.xcodeproj/project.xcproj").read_text())
    manifest = json.loads((SAFARI / "Extension/manifest.json").read_text())
    version = project["build-settings"]["MARKETING_VERSION"]
    if version != manifest["version"]:
        raise ValueError("Safari app and extension versions differ")
    target = "42 Events Extension" if macos else "IntraEvents Extension"
    platform = "macos-" if macos else ""
    build = f"-{project['build-settings']['CURRENT_PROJECT_VERSION']}" if include_build else ""
    output = output_dir / f"42-events-safari-{platform}{version}{build}.zip"
    with package_archive(output) as archive:
        for path in extension_files(project["files"], target):
            archive.write(path, path.name)
        if macos:
            # Match the Mac Release build phase, which also names the Debug variant.
            archive.write(SAFARI / "Extension/manifest.json", "manifest.json")
            popup = (ROOT / "index.html").read_bytes()
            archive.writestr(manifest["action"]["default_popup"],
                             popup.replace(b"scripts/popup-version.js", b"popup-version.js"))
    return output


if __name__ == "__main__":
    parser = package_parser(__doc__)
    parser.add_argument("--macos", action="store_true", help="Use the desktop popup and resources")
    parser.add_argument("--include-build", action="store_true", help="Include the Xcode build number in the ZIP name")
    print(package(**vars(parser.parse_args())))
