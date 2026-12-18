# SPDX-License-Identifier: AGPL-3.0-or-later
"""Reject stale or unexpected content. Only alter disposable copies."""
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

root = Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory() as work:
    temp = Path(work)
    for folder in ('onespace_beeflow', 'scripts'):
        shutil.copytree(root / folder, temp / folder)
    for filename in ('package.json', 'package-lock.json', 'onespace_beeflow.tar.gz', 'onespace_beeflow.tar.gz.sha256'):
        shutil.copy(root / filename, temp / filename)

    def verify(expected_error=''):
        result = subprocess.run([sys.executable, '-O', 'scripts/extension-zip.py'], cwd=temp,
                                capture_output=True, text=True, timeout=30)
        if expected_error:
            if not result.returncode or expected_error not in result.stderr:
                raise RuntimeError(f'Unexpected validation result {result.stderr}')
        elif result.returncode:
            raise RuntimeError(result.stderr)
        for file in ('onespace_beeflow.zip', 'onespace_beeflow.zip.sha256'):
            if (temp / file).read_bytes() != (root / file).read_bytes():
                raise RuntimeError('Unexpected changes to installer or checksum')

    verify()
    lock = json.loads((root / 'package-lock.json').read_text())
    lock['packages']['']['version'] = '0.0.0'
    changes = [
        ('onespace_beeflow/appinfo/info.xml', '<!DOCTYPE info><info/>', 'Disallowed XML'),
        ('onespace_beeflow/appinfo/info.xml', ' ' * 32769, 'Disallowed XML'),
        ('onespace_beeflow.tar.gz.sha256', 'x', 'TAR checksum'),
        ('package-lock.json', json.dumps(lock), 'versions'),
        ('onespace_beeflow/js/assistant.js', 'stale', 'onespace_beeflow/js/assistant.js'),
        ('onespace_beeflow/appinfo/signature.json', '{}', 'signature.json'),
        ('onespace_beeflow/accident.key', 'fixture', 'accident.key'),
    ]
    for name, value, message in changes:
        path = temp / name
        path.write_text(value)
        verify(message)
        if (root / name).is_file():
            shutil.copy(root / name, path)
        else:
            path.unlink()
    link = temp / 'onespace_beeflow' / 'LICENSE'
    link.unlink()
    link.symlink_to(temp / 'onespace_beeflow/README.md')
    verify('LICENSE')
    print('Passed · reproducible installer, checksums, lockfile, bundle drift, unexpected files and symlinks')
