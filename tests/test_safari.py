import json
from pathlib import Path
import plistlib
import subprocess
import sys
import unittest
import zipfile


ROOT = Path(__file__).resolve().parents[1]
SAFARI = ROOT / "safari"


class SafariTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.project = json.loads((SAFARI / "IntraEvents.xcodeproj/project.xcproj").read_text())
        cls.package = subprocess.check_output(
            [sys.executable, str(ROOT / "scripts/package_safari.py")], text=True
        ).strip()

    def test_safari_uses_shared_code_and_only_profile_origins(self):
        original = json.loads((ROOT / "manifest.json").read_text())
        with zipfile.ZipFile(self.package) as package:
            manifest = json.loads(package.read("manifest.json"))
            self.assertEqual(manifest["name"], "42 Events")
            self.assertEqual(manifest["action"]["default_title"], manifest["name"])
            for target in self.project["targets"]:
                self.assertEqual(target["build-settings"]["INFOPLIST_KEY_CFBundleDisplayName"], manifest["name"])
            script, = manifest["content_scripts"]
            self.assertEqual(script["world"], "MAIN")
            self.assertEqual(script["matches"], original["content_scripts"][0]["matches"])
            self.assertEqual(set(script["exclude_matches"]), {
                origin.removesuffix("*") + path + "/*"
                for origin in script["matches"] for path in ("events", "exams")
            })
            self.assertEqual(script["js"], ["index.js"])
            self.assertEqual(package.read("index.js"), (ROOT / "scripts/index.js").read_bytes())
            self.assertNotIn("permissions", manifest)
            self.assertNotIn("host_permissions", manifest)
            self.assertNotIn("browser_specific_settings", manifest)
            self.assertEqual(manifest["version"], self.project["build-settings"]["MARKETING_VERSION"])
            self.assertIn(b'href="demo.html"', package.read(manifest["action"]["default_popup"]))
            self.assertIn(b'src="index.js"', package.read("demo.html"))

    def test_extension_resources_match_xcode_and_demo_runs_in_both_bundles(self):
        def resources(files, target):
            for entry in files:
                yield from resources(entry.get("children", []), target)
                if target + "/resources" in entry.get("target-membership", []):
                    yield Path(entry["path"]).name

        app, extension, mac, mac_extension = self.project["targets"]
        app_id = app["build-settings"]["PRODUCT_BUNDLE_IDENTIFIER"]
        self.assertEqual(extension["build-settings"]["PRODUCT_BUNDLE_IDENTIFIER"], app_id + ".Extension")
        info = plistlib.loads((SAFARI / "Extension/Info.plist").read_bytes())
        self.assertEqual(info["NSExtension"]["NSExtensionPointIdentifier"], "com.apple.Safari.web-extension")
        app_files = set(resources(self.project["files"], app["name"]))
        extension_files = set(resources(self.project["files"], extension["name"]))
        shared = {"demo.html", "demo.css", "demo.js", "index.js", "PrivacyInfo.xcprivacy"}
        self.assertEqual(app_files & extension_files, shared)
        with zipfile.ZipFile(self.package) as package:
            self.assertEqual(set(package.namelist()), (extension_files - {"PrivacyInfo.xcprivacy"}) | {"revision.txt"})
            self.assertEqual(package.read("revision.txt"), subprocess.check_output(["git", "rev-parse", "--short=7", "HEAD"], cwd=ROOT))
            self.assertIn(b'src="popup-version.js"', package.read("popup.html"))

        mac_package = subprocess.check_output(
            [sys.executable, str(ROOT / "scripts/package_safari.py"), "--macos"], text=True
        ).strip()
        for mobile, desktop in ((app, mac), (extension, mac_extension)):
            settings = desktop["build-settings"]
            self.assertEqual(settings["PRODUCT_BUNDLE_IDENTIFIER"], mobile["build-settings"]["PRODUCT_BUNDLE_IDENTIFIER"])
            self.assertEqual(settings["ENABLE_APP_SANDBOX"], "YES")
            self.assertEqual(settings["ENABLE_HARDENED_RUNTIME"], "YES")
            self.assertEqual(settings["SDKROOT"], "macosx")
        with zipfile.ZipFile(mac_package) as package:
            self.assertEqual(set(package.namelist()), {"revision.txt", "manifest.json", "toolbar.svg", "icon.png", "popup.html", "index.js", "popup-version.js"})
            popup = package.read(json.loads(package.read("manifest.json"))["action"]["default_popup"])
            self.assertEqual(popup.replace(b'src="popup-version.js"', b'src="scripts/popup-version.js"'),
                             (ROOT / "index.html").read_bytes())
            self.assertEqual(package.read("popup-version.js"), (ROOT / "scripts/popup-version.js").read_bytes())
            self.assertEqual(package.read("index.js"), (ROOT / "scripts/index.js").read_bytes())
            self.assertIn(b"Google Calendar", package.read("popup.html"))
            self.assertIn(b'src="popup-version.js"', package.read("popup.html"))
            self.assertEqual(package.read("revision.txt"), subprocess.check_output(["git", "rev-parse", "--short=7", "HEAD"], cwd=ROOT))
