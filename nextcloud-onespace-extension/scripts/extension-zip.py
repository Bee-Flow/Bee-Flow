# SPDX-License-Identifier: AGPL-3.0-or-later
"""Build a reproducible installer from the exact files tested against Nextcloud."""
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
from stat import S_IFREG
import sys
from tarfile import open as open_tar
from xml.etree import ElementTree
from zipfile import ZIP_STORED, ZipFile, ZipInfo

APP = Path('onespace_beeflow')
TAR = APP.with_suffix('.tar.gz')
ZIP = APP.with_suffix('.zip')
FILES = frozenset("""
LICENSE README.md appinfo/info.xml css/integrations.css img/app.svg js/assistant.js
lib/AppInfo/Application.php lib/Controller/DocumentController.php lib/Controller/OfficeFileController.php
lib/Listener/RegisterPanelListener.php lib/Middleware/PanelAccess.php lib/Middleware/PanelUnavailable.php
lib/Service/Availability.php lib/Service/DocumentAccess.php lib/Service/DocumentExcerpt.php
lib/Service/OfficePackage.php lib/Service/Translations.php licenses/Nextcloud-GPL.txt licenses/semver.txt
translations/en.json
""".split())


def require(test, message):
    if not test:
        raise SystemExit(f'Package validation failed. {message}')


def validate_tree():
    # Allow only the small, plain UTF-8 manifest in this source tree.
    with (APP / 'appinfo/info.xml').open('rb') as manifest:
        raw = manifest.read(32769)
    require(len(raw) <= 32768 and b'<!' not in raw and b'\x00' not in raw, 'Disallowed XML declarations or size')
    xml = ElementTree.fromstring(raw.decode('utf-8'))
    lock = json.loads(Path('package-lock.json').read_text())
    version = json.loads(Path('package.json').read_text())['version']
    require(xml.findtext('id') == APP.name and version and
            xml.findtext('version') == version == lock['version'] == lock['packages']['']['version'],
            'Inconsistent ID or versions')
    require(APP.is_dir() and not APP.is_symlink(), APP)
    for path in APP.rglob('*'):
        name = path.relative_to(APP).as_posix()
        expected = any(f.startswith(name + '/') for f in FILES) if path.is_dir() else name in FILES
        require(not path.is_symlink() and expected and (path.is_dir() or path.is_file()), path)
    for name in FILES:
        path = APP / name
        require(path.is_file() and 0 < path.stat().st_size <= 2 * 1024 * 1024, path)
    return version


def checksum(path):
    return sha256(path.read_bytes()).hexdigest() + '  ' + path.name + '\n'


def build():
    require(Path(str(TAR) + '.sha256').read_text() == checksum(TAR), 'TAR checksum')
    buffer = BytesIO()
    with open_tar(TAR, 'r:gz') as package, ZipFile(buffer, 'w') as archive:
        members = [entry for entry in package if not entry.isdir()]
        expected = {str(APP / name) for name in FILES}
        require(len(members) == len(expected) and {e.name for e in members} == expected, 'TAR manifest')
        for member in sorted(members, key=lambda e: e.name):
            data = Path(member.name).read_bytes()
            require(member.isfile() and package.extractfile(member).read() == data, member.name)
            entry = ZipInfo(member.name)
            # Stored entries produce identical bytes across compression library versions.
            entry.compress_type = ZIP_STORED
            entry.create_system = 3
            entry.external_attr = (S_IFREG | 0o644) << 16
            archive.writestr(entry, data)
    require(buffer.tell() <= 4 * 1024 * 1024, 'ZIP size')
    return buffer.getvalue()


if __name__ == '__main__':
    version = validate_tree()
    if sys.argv[1:] == ['--tree']:
        sys.exit(0)
    output = build()
    if len(sys.argv) == 3 and sys.argv[1] == '--check':
        require(version == sys.argv[2], 'Release version')
        require(sys.stdin.buffer.read(len(output) + 1) == output, 'ZIP does not match the tested package')
    elif len(sys.argv) == 1:
        ZIP.write_bytes(output)
        Path(str(ZIP) + '.sha256').write_text(checksum(ZIP))
        Path(str(ZIP) + '.sig').unlink(missing_ok=True)
        print('Built', ZIP)
    else:
        raise SystemExit('Use --tree or --check VERSION')
