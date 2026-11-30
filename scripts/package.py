#!/usr/bin/env python3
"""Archive the native desktop build and enforce the release size limit."""

import json
import os
import platform
from pathlib import Path
import subprocess
import sys
import tarfile
from tempfile import TemporaryDirectory
import zipfile

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / 'apps' / 'desktop' / 'src-tauri'
MAX_BYTES = 20_000_000
PORTABLE_MARKER = ".mdeditor-portable"


def package():
    config = json.loads((APP / 'tauri.conf.json').read_text(encoding='utf-8'))
    system = platform.system().lower()
    architecture = platform.machine().lower()
    architecture = {'amd64': 'x86_64', 'aarch64': 'arm64'}.get(architecture, architecture)
    name = f"mdeditor-v{config['version']}-{system}-{architecture}"
    target = APP / Path(os.environ.get('CARGO_TARGET_DIR', 'target')) / 'release'
    output = ROOT / 'build' / 'packages'
    output.mkdir(parents=True, exist_ok=True)

    notices = ROOT / 'third_party' / 'DEPENDENCIES.txt'
    if not notices.is_file():
        raise SystemExit('Dependency notices are missing. Build with the Tauri CLI first.')

    with TemporaryDirectory(dir=output) as staging:
        marker = Path(staging) / PORTABLE_MARKER
        marker.touch()
        if system == 'darwin':
            bundle = target / 'bundle' / 'macos' / f"{config['productName']}.app"
            if not (bundle / 'Contents' / 'Resources' / 'licenses' / notices.name).is_file():
                raise SystemExit('Build the macOS app bundle with its license resources first.')
            archive = Path(staging) / f'{name}.zip'
            portable = Path(staging) / name
            portable.mkdir()
            subprocess.run(['ditto', bundle, portable / bundle.name], check=True)
            marker.replace(portable / marker.name)
            subprocess.run(['ditto', '-c', '-k', '--keepParent', portable, archive], check=True)
        elif system in ('windows', 'linux'):
            executable = config['mainBinaryName'] + ('.exe' if system == 'windows' else '')
            files = [
                (target / executable, executable),
                (marker, marker.name),
                (ROOT / 'LICENSE', 'licenses/MDEditor-LICENSE.txt'),
            ]
            files.extend((path, f'licenses/{path.name}') for path in sorted(notices.parent.glob('*.txt')))
            if system == 'windows':
                archive = Path(staging) / f'{name}.zip'
                with zipfile.ZipFile(archive, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as package:
                    for source, destination in files:
                        package.write(source, f'{name}/{destination}')
            else:
                archive = Path(staging) / f'{name}.tar.xz'
                with tarfile.open(archive, 'w:xz') as package:
                    for source, destination in files:
                        package.add(source, f'{name}/{destination}')
        else:
            raise SystemExit(f'Unsupported release platform: {sys.platform}')

        size = archive.stat().st_size
        if size > MAX_BYTES:
            raise SystemExit(f'{archive.name} is {size:,} bytes. The limit is {MAX_BYTES:,} bytes.')
        archive.replace(output / archive.name)
        print(f'{output / archive.name}: {size:,} bytes')


if __name__ == '__main__':
    package()
