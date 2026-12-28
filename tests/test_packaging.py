import json
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[1]
with patch.object(sys, "path", [str(ROOT / "scripts"), *sys.path]):
    import package_common

EXPECTED_FILES = {
    "manifest.json",
    "icon.png",
    "index.html",
    "scripts/index.js",
    "scripts/popup-version.js",
    "revision.txt",
    "PRIVACY.md",
}


class PackageTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.output_dir = Path(tmp.name) / "packages"
        for browser in ("chrome", "firefox"):
            subprocess.run([sys.executable, ROOT / f"scripts/package_{browser}.py",
                            "--output-dir", cls.output_dir], check=True)
        manifest = json.loads((ROOT / "manifest.json").read_text())
        cls.version = manifest["version"]

    def test_chrome_package_contains_only_runtime_files_and_chrome_manifest(self):
        package = self.output_dir / f"42-events-chrome-{self.version}.zip"
        with zipfile.ZipFile(package) as archive:
            self.assertEqual(set(archive.namelist()), EXPECTED_FILES)
            self.assertEqual(archive.read("revision.txt"), subprocess.check_output(["git", "rev-parse", "--short=7", "HEAD"], cwd=ROOT))
            self.assertIn(b'src="scripts/popup-version.js"', archive.read("index.html"))
            manifest = json.loads(archive.read("manifest.json"))

        self.assertEqual(manifest["version"], self.version)
        self.assertEqual(manifest["minimum_chrome_version"], "111")
        self.assertNotIn("browser_specific_settings", manifest)
        self.assertEqual(manifest["content_scripts"][0]["matches"], [
            "https://profile-v3.intra.42.fr/*",
            "https://profile.intra.42.fr/*",
        ])

    def test_firefox_package_contains_runtime_files_and_required_data_permissions(self):
        package = self.output_dir / f"42_events-{self.version}.xpi"
        with zipfile.ZipFile(package) as archive:
            self.assertEqual(set(archive.namelist()), EXPECTED_FILES)
            self.assertEqual(archive.read("revision.txt"), subprocess.check_output(["git", "rev-parse", "--short=7", "HEAD"], cwd=ROOT))
            self.assertIn(b'src="scripts/popup-version.js"', archive.read("index.html"))
            manifest = json.loads(archive.read("manifest.json"))

        gecko = manifest["browser_specific_settings"]["gecko"]
        self.assertEqual(manifest["version"], self.version)
        self.assertEqual(gecko["strict_min_version"], "142.0")
        self.assertEqual(gecko["data_collection_permissions"], {
            "required": ["websiteContent"]
        })

    def test_failed_build_never_replaces_the_last_package(self):
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / "release.zip"
            output.write_bytes(b"previous release")
            with patch.object(package_common, "revision", side_effect=OSError("missing git")):
                with self.assertRaises(OSError), package_common.package_archive(output):
                    self.fail("Packaging started without a revision")
            self.assertEqual(output.read_bytes(), b"previous release")
            with self.assertRaises(FileNotFoundError), package_common.package_archive(output) as archive:
                archive.writestr("manifest.json", "{}")
                archive.write(Path(tmp) / "missing.js")
            self.assertEqual(output.read_bytes(), b"previous release")
            self.assertEqual(list(Path(tmp).iterdir()), [output])


if __name__ == "__main__":
    unittest.main()
