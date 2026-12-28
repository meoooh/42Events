"""Shared command line and archive handling for the browser packages."""
import argparse
from contextlib import contextmanager
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import zipfile

from revision import ROOT, revision


def package_parser(description):
    parser = argparse.ArgumentParser(description=description)
    parser.add_argument("--output-dir", type=Path, default=ROOT / "dist",
                        help="Directory for the finished package (default: dist/)")
    return parser


@contextmanager
def package_archive(output):
    """Keep the previous package until the new archive closes and passes its CRC checks."""
    commit = revision()
    output.parent.mkdir(parents=True, exist_ok=True)
    # Stage on the destination filesystem so replacement is atomic.
    with TemporaryDirectory(dir=output.parent) as staging:
        candidate = Path(staging) / output.name
        with zipfile.ZipFile(candidate, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            yield archive
            archive.writestr("revision.txt", commit + "\n")
        with zipfile.ZipFile(candidate) as archive:
            corrupt = archive.testzip()
            if corrupt is not None:
                raise zipfile.BadZipFile(f"Corrupt entry: {corrupt}")
        candidate.replace(output)


def desktop_package(output, manifest):
    with package_archive(output) as archive:
        archive.writestr("manifest.json", json.dumps(manifest, indent=2) + "\n")
        for name in ("icon.png", "index.html", "scripts/index.js", "scripts/popup-version.js", "PRIVACY.md"):
            archive.write(ROOT / name, name)
    return output
