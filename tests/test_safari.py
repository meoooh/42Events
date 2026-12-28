import json
from pathlib import Path
import plistlib
import subprocess
import sys
import tempfile
import unittest
import zipfile


ROOT = Path(__file__).resolve().parents[1]
SAFARI = ROOT / "safari"


class SafariTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.output_dir = Path(tmp.name)
        cls.project = json.loads((SAFARI / "IntraEvents.xcodeproj/project.xcproj").read_text())
        cls.package = cls.build_package()

    @classmethod
    def build_package(cls, *options):
        result = subprocess.check_output(
            [sys.executable, ROOT / "scripts/package_safari.py", "--output-dir", cls.output_dir, *options],
            text=True
        )
        return Path(result.strip())

    def test_safari_packages_can_be_kept_by_build_number(self):
        settings = self.project["build-settings"]
        version = settings["MARKETING_VERSION"]
        build = settings["CURRENT_PROJECT_VERSION"]
        self.assertEqual(self.package, self.output_dir / f"42-events-safari-{version}.zip")
        for platform, options in (("", []), ("macos-", ["--macos"])):
            path = self.build_package("--include-build", *options)
            self.assertEqual(path, self.output_dir / f"42-events-safari-{platform}{version}-{build}.zip")
            self.assertTrue(path.is_file())

    def test_every_target_checks_revision_on_incremental_builds(self):
        # A linked worktree's .git file stays unchanged across commits.
        for target in self.project["targets"]:
            with self.subTest(target=target["name"]):
                phase, = (p for p in target["build-phases"]
                          if isinstance(p, dict) and p.get("name") == "Record Git revision")
                self.assertTrue(phase["run-on-every-build"])
                self.assertTrue(phase["output-paths"][0].endswith("/revision.txt"))

    def test_safari_uses_shared_code_and_only_profile_origins(self):
        original = json.loads((ROOT / "manifest.json").read_text())
        with zipfile.ZipFile(self.package) as package:
            manifest = json.loads(package.read("manifest.json"))
            self.assertEqual(manifest["name"], "42 Events")
            self.assertEqual(manifest["action"]["default_title"], manifest["name"])
            for target in self.project["targets"][:2]:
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

    def test_mac_debug_app_and_extension_have_separate_identities(self):
        project = self.project["build-settings"]
        mac, extension = self.project["targets"][2:]
        self.assertEqual(mac["build-settings"]["PRODUCT_NAME"], "$(MAC_APP_NAME)")
        for config, name, bundle in (("Debug", "42 Events Debug", "dev.meoooh.intraevents.debug"),
                                     ("Release", "42 Events", "dev.meoooh.intraevents")):
            with self.subTest(config=config):
                self.assertEqual(project[f"MAC_APP_NAME[config={config}]"], name)
                self.assertEqual(project[f"MAC_APP_BUNDLE_ID[config={config}]"], bundle)
                for target, suffix in ((mac, ""), (extension, ".Extension")):
                    settings = target["build-settings"]
                    self.assertEqual(settings["INFOPLIST_KEY_CFBundleDisplayName"], "$(MAC_APP_NAME)")
                    self.assertEqual(settings["PRODUCT_BUNDLE_IDENTIFIER"], "$(MAC_APP_BUNDLE_ID)" + suffix)

                phase, = (p for p in extension["build-phases"]
                          if isinstance(p, dict) and any(f.endswith("/manifest.json") for f in p.get("output-paths", [])))
                manifest = self.output_dir / "manifest.json"
                popup = self.output_dir / "popup.html"
                subprocess.run(["/bin/sh", "-ec", "\n".join(phase["script"])], check=True, env={
                    "INFOPLIST_KEY_CFBundleDisplayName": name,
                    "SCRIPT_INPUT_FILE_0": str(ROOT / "index.html"),
                    "SCRIPT_INPUT_FILE_1": str(SAFARI / "Extension/manifest.json"),
                    "SCRIPT_OUTPUT_FILE_0": str(popup),
                    "SCRIPT_OUTPUT_FILE_1": str(manifest)
                })
                data = json.loads(manifest.read_text())
                self.assertEqual(data["name"], name)
                self.assertEqual(data["action"]["default_title"], name)
                self.assertIn(f"<h1>{name}</h1>", popup.read_text())
                if config == "Release":
                    with zipfile.ZipFile(self.build_package("--macos")) as package:
                        self.assertEqual(package.read("manifest.json"), manifest.read_bytes())
                        self.assertEqual(package.read("popup.html"), popup.read_bytes())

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

        mac_package = self.build_package("--macos")
        self.assertEqual(mac_package.parent, self.output_dir)
        for mobile, desktop in ((app, mac), (extension, mac_extension)):
            settings = desktop["build-settings"]
            release_id = self.project["build-settings"]["MAC_APP_BUNDLE_ID[config=Release]"]
            self.assertEqual(settings["PRODUCT_BUNDLE_IDENTIFIER"].replace("$(MAC_APP_BUNDLE_ID)", release_id),
                             mobile["build-settings"]["PRODUCT_BUNDLE_IDENTIFIER"])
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
