import json
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import patch
import zipfile

import package


class PortablePackageTests(unittest.TestCase):
    def test_marker_next_to_executable_in_windows_and_linux_archives(self):
        for system, suffix, exe in [('Windows', '.zip', '.exe'), ('Linux', '.tar.xz', '')]:
            with self.subTest(system=system), tempfile.TemporaryDirectory() as temp:
                root = Path(temp)
                app = root / 'app'
                app.mkdir()
                (app / 'tauri.conf.json').write_text(json.dumps({'version': '1.0.0', 'mainBinaryName': 'editor'}))
                target = root / 'target' / 'release'
                target.mkdir(parents=True)
                (target / ('editor' + exe)).touch()
                (root / 'LICENSE.md').touch()
                notices = root / 'third_party' / 'licenses'
                notices.mkdir(parents=True)
                (notices / 'DEPENDENCIES.txt').touch()
                with patch.multiple(package, ROOT=root, APP=app), patch.dict('os.environ', {'CARGO_TARGET_DIR': str(target.parent)}), patch('platform.system', return_value=system):
                    package.package(False)
                archive, = (root / 'build' / 'packages').glob('*' + suffix)
                if system == 'Windows':
                    with zipfile.ZipFile(archive) as bundle:
                        names = bundle.namelist()
                else:
                    with tarfile.open(archive) as bundle:
                        names = bundle.getnames()
                member, = [name for name in names if name.endswith('/editor' + exe)]
                self.assertIn(member.rsplit('/', 1)[0] + '/.mdeditor-portable', names)
