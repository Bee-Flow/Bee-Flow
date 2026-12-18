#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Offline distribution checks. No document server, account or DNS required."""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import unittest


REPO = Path(__file__).resolve().parents[1]
OFFICE = REPO / "integrations" / "eurooffice"
EDITORS = {"onespace-excel": "cell", "onespace-powerpoint": "slide", "onespace-word": "word"}
ORIGINS = ["https://cloud.example.org", "https://werkplek:8443"]


def digest(data):
    return hashlib.sha256(data).hexdigest()


def contents(folder):
    return {f.name: f.read_bytes() for f in folder.iterdir()}


class EuroOfficeRelease(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.tmp = Path(tmp.name)

    def build(self, name, origins=ORIGINS, *, success=True, source=OFFICE, timezone="UTC"):
        output = self.tmp / name
        args = [sys.executable, "-B", str(source / "release.py"), "--output", str(output)]
        for site in origins:
            args.extend(["--origin", site])
        result = subprocess.run(args, cwd=self.tmp, capture_output=True, text=True,
                                env={**os.environ, "TZ": timezone})
        if success:
            self.assertEqual(result.returncode, 0, result.stderr)
        else:
            self.assertNotEqual(result.returncode, 0)
            self.assertNotIn("Traceback", result.stderr)
        return output

    def checkout(self):
        copy = self.tmp / "checkout" / "integrations" / "eurooffice"
        copy.mkdir(parents=True)
        shutil.copyfile(REPO / "LICENSE", copy.parents[1] / "LICENSE")
        shutil.copyfile(OFFICE / "release.py", copy / "release.py")
        for slug in EDITORS:
            shutil.copytree(OFFICE / slug, copy / slug)
        return copy

    def test_require_exact_https_origins(self):
        invalid = [
            "", "*", "https://*", "https://*.example.org", "http://cloud.example.org",
            "https://localhost", "https://LOCALHOST:8443", "https://a.localhost",
            "https://localhost.localdomain", "https://ip6-localhost", "https://localhost.",
            "https://127.0.0.1:8081", "https://127.31.22.1", "https://0.0.0.0",
            "https://127.1", "https://0177.0.0.1", "https://0x7f000001", "https://2130706433",
            "https://[::1]:8443", "https://[::]", "https://[::ffff:127.0.0.1]",
            "https://[0:0:0:0:0:0:0:1]", "https://[::ffff:7f00:1]", "https://[invalid]",
            "https://[::127.0.0.1]", "https://[::7f11:2345]",
            "https://user:pass@cloud.example.org", "https://cloud.example.org/",
            "https://example.org/apps/onespace", "https://example.org?x", "https://example.org#x",
            "https://example.org:0", "https://example.org:65536", "https://example.org:",
            "https://.example.org", "https://bad-.example.org", "https://127%2e0%2e0%2e1",
            "https://one.example.org,https://two.example.org", " https://cloud.example.org",
            "https://cloud.example.org\n", "https://cloud.example.org\\example.org",
        ]
        self.assertFalse(self.build("missing", [], success=False).exists())
        for value in invalid:
            with self.subTest(value=value):
                # One bad entry must reject the entire build, even with other valid hosts.
                self.assertFalse(self.build("invalid", ORIGINS + [value], success=False).exists())

    def test_internal_names_ips_and_normalization(self):
        sites = ["HTTPS://Cloud.Example.ORG:443", "https://cloud.example.org",
                 "https://WERKPLEK:8443", "https://cloud.intern:65535",
                 "https://10.2.3.4:9443", "https://[FD00:0:0:0::2]:9443"]
        output = self.build("sites", sites)
        data = json.loads((output / "manifest.json").read_bytes())
        self.assertEqual(data["origins"], sorted(ORIGINS + [
            "https://cloud.intern:65535", "https://10.2.3.4:9443", "https://[fd00::2]:9443"]))

    def test_archives_match_runtime_imports_license_and_digests(self):
        checkout = self.checkout()
        for slug in EDITORS:
            for name in [".env", "hosts.js.bak", "not-required.js", "notes.txt"]:
                (checkout / slug / name).write_text("private sentinel")
        before = {name: contents(checkout / name) for name in EDITORS}
        output = self.build("production", source=checkout)
        self.assertEqual(before, {name: contents(checkout / name) for name in EDITORS})
        files = contents(output)
        checksums = files.pop("SHA256SUMS").decode().splitlines()
        self.assertEqual(checksums, [f"{digest(data)}  {name}" for name, data in sorted(files.items())])
        manifest = json.loads(files.pop("manifest.json"))
        self.assertEqual(manifest["schemaVersion"], 1)
        self.assertEqual(manifest["origins"], ORIGINS)
        self.assertCountEqual([p["id"] for p in manifest["plugins"]], EDITORS)
        for plugin in manifest["plugins"]:
            slug, folder = plugin["id"], plugin["directory"]
            config = json.loads(before[slug]["config.json"])
            self.assertEqual(plugin["version"], config["version"])
            self.assertEqual(plugin["guid"], config["guid"])
            self.assertEqual(config["variations"][0]["EditorsSupport"], [EDITORS[slug]])
            self.assertRegex(folder, "^" + re.escape(slug + "-" + plugin["version"]) + "-[0-9a-f]{12}$")
            self.assertEqual(plugin["archive"], folder + ".tar.gz")
            raw = files.pop(plugin["archive"])
            self.assertEqual(digest(raw), plugin["sha256"])
            self.assertEqual(raw[4:8], bytes(4))  # gzip mtime
            with tarfile.open(output / plugin["archive"], "r:gz") as archive:
                directory, *entries = archive.getmembers()
                self.assertTrue(directory.isdir())
                self.assertEqual((directory.name, directory.mode), (folder, 0o755))
                payload = {}
                for entry in entries:
                    self.assertTrue(entry.isfile())
                    self.assertEqual((entry.uid, entry.gid, entry.mtime, entry.mode), (0, 0, 0, 0o644))
                    parent, name = entry.name.split("/")
                    self.assertEqual(parent, folder)
                    self.assertNotIn(name, payload)
                    payload[name] = archive.extractfile(entry).read()
            self.assertEqual(payload.pop("LICENSE"), (REPO / "LICENSE").read_bytes())
            self.assertEqual(plugin["files"]["LICENSE"], digest((REPO / "LICENSE").read_bytes()))
            self.assertEqual(set(plugin["files"]), set(payload) | {"LICENSE"})
            self.assertIn(b'src="plugin.js"', payload["index.html"])
            # Derive the reachable ES modules independently of release.py's allowlist.
            required = {"config.json", "index.html"}
            queue = ["plugin.js"]
            while queue:
                name = queue.pop()
                if name in required:
                    continue
                required.add(name)
                queue.extend(re.findall(r"from ['\"]\./([a-z-]+\.js)['\"]", payload[name].decode()))
            self.assertEqual(set(payload), required)
            self.assertIn("hosts.js", required)
            for name, data in payload.items():
                self.assertEqual(digest(data), plugin["files"][name])
                if name == "hosts.js":
                    self.assertEqual(json.loads(data.decode().split("export const hosts=")[1]), ORIGINS)
                    self.assertNotIn(b"localhost", data)
                    self.assertNotIn(b"127.0.0.1", data)
                else:
                    self.assertEqual(data, before[slug][name])
        self.assertFalse(files)

    def test_repeatable_build_cache_paths_and_no_overwrite(self):
        one = self.build("one")
        before = contents(one)
        two = self.build("two", [ORIGINS[1], ORIGINS[0], ORIGINS[0]], timezone="Pacific/Auckland")
        self.assertEqual(before, contents(two))
        other = self.build("other", ["https://other.example.org"])
        self.assertTrue({p.name for p in one.glob("*.tar.gz")}.isdisjoint(
            {p.name for p in other.glob("*.tar.gz")}))
        self.build("one", ["https://other.example.org"], success=False)
        self.assertEqual(before, contents(one))

    def test_incomplete_or_linked_sources_produce_no_artifacts(self):
        source = self.checkout()
        plugin = source / "onespace-word"
        file = plugin / "edits.js"
        file.unlink()
        self.assertFalse(self.build("missing-file", source=source, success=False).exists())
        file.symlink_to(plugin / "plugin.js")
        self.assertFalse(self.build("linked-file", source=source, success=False).exists())
        file.unlink()
        file.write_text("   \n")
        self.assertFalse(self.build("empty-file", source=source, success=False).exists())
        shutil.copyfile(OFFICE / "onespace-word" / "edits.js", file)
        self.assertFalse(self.build(plugin / "dist", source=source, success=False).exists())
        self.assertFalse(self.build(source / "dist", source=source, success=False).exists())
        config = json.loads((plugin / "config.json").read_bytes())
        config["version"] = "../../invalid"
        (plugin / "config.json").write_text(json.dumps(config))
        self.assertFalse(self.build("bad-version", source=source, success=False).exists())


if __name__ == "__main__":
    unittest.main()
