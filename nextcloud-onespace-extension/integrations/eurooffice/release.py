#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Build standalone EuroOffice plug-ins without changing the local installation."""
import argparse
import gzip
import hashlib
import io
import ipaddress
import json
import os
from pathlib import Path
import re
import tarfile
import tempfile


ROOT = Path(__file__).resolve().parent
# Do not collect a whole directory. A checkout can also contain local configs,
# untracked files, previous packages and editor backups.
COMMON = ("config.json", "index.html", "plugin.js", "operations.js", "edits.js", "inspect.js")
PLUGINS = {
    "onespace-excel": ("cell", ("samples.js", "visuals.js", "workbook.js")),
    "onespace-powerpoint": ("slide", ("layout.js", "presentation.js", "text.js", "visuals.js")),
    "onespace-word": ("word", ("document.js",)),
}
ORIGIN = re.compile(
    r"https://(?:(?P<host>[a-z0-9.-]+)|\[(?P<v6>[0-9a-f:.]+)\])(?::(?P<port>[1-9][0-9]{0,4}))?",
    re.ASCII | re.IGNORECASE,
)
LABEL = re.compile(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?")
LOCAL = {"localhost", "localhost6", "ip6-localhost", "ip6-loopback"}


def origin(value):
    """Match the serialized origin sent by postMessage. Never look up DNS."""
    error = argparse.ArgumentTypeError(
        "Geef één exacte HTTPS-oorsprong zonder pad, jokerteken of lokale host op."
    )
    match = ORIGIN.fullmatch(value)
    if not match:
        raise error
    port = int(match["port"] or 443)
    if port > 65535:
        raise error
    host = (match["host"] or match["v6"]).lower()
    try:
        address = ipaddress.IPv6Address(host) if match["v6"] else ipaddress.IPv4Address(host)
    except ValueError:
        labels = host.split(".")
        # Browser URL parsers also recognise abbreviated, hex and octal IPv4.
        # Only accept unambiguous decimal dotted quads through IPv4Address.
        if (match["v6"] or len(host) > 253 or not all(LABEL.fullmatch(s) for s in labels)
                or LOCAL.intersection(labels) or re.fullmatch(r"[0-9]+|0x[0-9a-f]*", labels[-1])):
            raise error from None
    else:
        endpoint = address
        if address.version == 6:
            host = f"[{address}]"
            endpoint = address.ipv4_mapped or address
            # Also exclude the deprecated IPv4-compatible form ::127.x.y.z.
            if address in ipaddress.IPv6Network("::7f00:0/104"):
                raise error
        if endpoint.is_unspecified or endpoint.is_loopback or endpoint.is_multicast:
            raise error
    return "https://" + host + ("" if port == 443 else f":{port}")


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def read_file(path):
    if path.is_symlink() or not path.is_file():
        raise ValueError(f"Normaal bestand vereist voor {path.name}")
    data = path.read_bytes()
    if not data.strip():
        raise ValueError(f"Leeg bestand gevonden voor {path.name}")
    return data


def archive(directory, files):
    output = io.BytesIO()
    # No source paths, mtimes, uid/gid, locale, umask or gzip timestamp.
    with gzip.GzipFile(filename="", mode="wb", fileobj=output, mtime=0, compresslevel=9) as stream:
        with tarfile.open(fileobj=stream, mode="w", format=tarfile.USTAR_FORMAT) as tar:
            folder = tarfile.TarInfo(directory)
            folder.type = tarfile.DIRTYPE
            folder.mode = 0o755
            tar.addfile(folder)
            for name, data in sorted(files.items()):
                entry = tarfile.TarInfo(f"{directory}/{name}")
                entry.mode = 0o644
                entry.size = len(data)
                tar.addfile(entry, io.BytesIO(data))
    return output.getvalue()


def packages(origins):
    license_text = read_file(ROOT.parent.parent / "LICENSE")
    hosts = ("// SPDX-License-Identifier: AGPL-3.0-or-later\n"
             "export const hosts=" + json.dumps(origins, separators=(",", ":")) + "\n").encode()
    artifacts = {}
    plugins = []
    for slug, (editor, modules) in PLUGINS.items():
        source = ROOT / slug
        if source.is_symlink() or not source.is_dir():
            raise ValueError(f"Ongeldige plug-inmap {slug}")
        files = {name: read_file(source / name) for name in COMMON + modules}
        files.update({"LICENSE": license_text, "hosts.js": hosts})
        config = json.loads(files["config.json"])
        version = config["version"]
        guid = config["guid"]
        variant, = config["variations"]
        if (not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version)
                or not re.fullmatch(r"asc\.\{[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}\}", guid)
                or variant["url"] != "index.html" or variant["EditorsSupport"] != [editor]
                or variant["isSystem"] is not True or guid.encode() not in files["plugin.js"]
                or any(plugin["guid"].lower() == guid.lower() for plugin in plugins)):
            raise ValueError(f"Controleer versie, GUID, editor en startpagina van {slug}")
        hashes = {name: sha256(data) for name, data in sorted(files.items())}
        # A change in the allowed hosts also needs a fresh cache path.
        fingerprint = sha256(json.dumps(hashes, sort_keys=True, separators=(",", ":")).encode())
        directory = f"{slug}-{version}-{fingerprint[:12]}"
        filename = directory + ".tar.gz"
        artifacts[filename] = archive(directory, files)
        plugins.append({
            "id": slug, "guid": guid, "version": version, "directory": directory,
            "archive": filename, "sha256": sha256(artifacts[filename]), "files": hashes,
        })
    manifest = {"schemaVersion": 1, "origins": origins, "plugins": plugins}
    artifacts["manifest.json"] = (json.dumps(manifest, indent=2, sort_keys=True) + "\n").encode()
    artifacts["SHA256SUMS"] = "".join(
        f"{sha256(data)}  {name}\n" for name, data in sorted(artifacts.items())
    ).encode()
    return artifacts


def main():
    parser = argparse.ArgumentParser(
        description="Maak drie afzonderlijke EuroOffice-pakketten voor OneSpace.",
        allow_abbrev=False,
    )
    parser.add_argument("--origin", action="append", required=True, type=origin,
                        help="Exacte HTTPS-oorsprong van OneSpace. Herhaal voor meerdere hosts.")
    parser.add_argument("--output", type=Path, required=True, help="Nieuwe uitvoermap")
    args = parser.parse_args()
    output = args.output.absolute()
    try:
        if os.path.lexists(output):
            raise ValueError("Kies een nieuwe uitvoermap. Het opgegeven pad bestaat al.")
        output = output.resolve()
        # The source release recursively includes integrations/eurooffice.
        if ROOT in output.parents:
            raise ValueError("Kies een uitvoermap buiten integrations/eurooffice.")
        artifacts = packages(sorted(set(args.origin)))
        output.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(prefix=".eurooffice-", dir=output.parent) as tmp:
            for name, data in artifacts.items():
                (Path(tmp) / name).write_bytes(data)
            Path(tmp).rename(output)
    except (OSError, ValueError, KeyError, TypeError) as error:
        parser.error(str(error))
    print(f"Drie plug-ins, manifest.json en SHA256SUMS staan in {output}")


if __name__ == "__main__":
    main()
