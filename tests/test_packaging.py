import json
import subprocess
import sys
import unittest
import zipfile
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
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
        subprocess.run([sys.executable, str(ROOT / "scripts/package_chrome.py")], check=True)
        subprocess.run([sys.executable, str(ROOT / "scripts/package_firefox.py")], check=True)
        manifest = json.loads((ROOT / "manifest.json").read_text())
        cls.version = manifest["version"]

    def test_chrome_package_contains_only_runtime_files_and_chrome_manifest(self):
        package = ROOT / "dist" / f"42-events-chrome-{self.version}.zip"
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
        package = ROOT / "dist" / f"42_events-{self.version}.xpi"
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


if __name__ == "__main__":
    unittest.main()
