#!/usr/bin/env python3
"""Archive the native desktop build and enforce the release size limit."""

import argparse
import json
import os
import platform
import shutil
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
INSTALLERS = {
    'darwin': ('dmg', '*.dmg'),
    'linux': ('deb', '*.deb'),
    'windows': ('nsis', '*-setup.exe'),
}


def package(include_installer: bool):
    config = json.loads((APP / 'tauri.conf.json').read_text(encoding='utf-8'))
    system = platform.system().lower()
    architecture = platform.machine().lower()
    architecture = {'amd64': 'x86_64', 'aarch64': 'arm64'}.get(architecture, architecture)
    name = f"mdeditor-v{config['version']}-{system}-{architecture}"
    target = APP / Path(os.environ.get('CARGO_TARGET_DIR', 'target')) / 'release'
    output = ROOT / 'build' / 'packages'
    output.mkdir(parents=True, exist_ok=True)

    notices = ROOT / 'third_party' / 'licenses' / 'DEPENDENCIES.txt'
    if not notices.is_file():
        raise SystemExit('Dependency notices are missing. Build with the Tauri CLI first.')

    installer = None
    if include_installer:
        bundle_type, pattern = INSTALLERS[system]
        matches = list((target / 'bundle' / bundle_type).glob(pattern))
        if len(matches) != 1:
            raise SystemExit(f'Expected one {bundle_type} installer, found {len(matches)}. Build into a clean target directory.')
        installer, = matches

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
                (ROOT / 'LICENSE.md', 'licenses/MDEditor-LICENSE.md'),
            ]
            notice = ROOT / 'NOTICE.md'
            if notice.is_file():
                files.append((notice, 'licenses/NOTICE.md'))
            files.extend((path, f'licenses/{path.name}') for path in sorted(notices.parent.glob('*.*')))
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

        for artifact in (archive, installer):
            if artifact is not None and (size := artifact.stat().st_size) > MAX_BYTES:
                raise SystemExit(f'{artifact.name} is {size:,} bytes. The limit is {MAX_BYTES:,} bytes.')
        archive.replace(output / archive.name)
        print(f'{output / archive.name}: {(output / archive.name).stat().st_size:,} bytes')
        if installer:
            destination = output / f'{name}-installer{installer.suffix}'
            shutil.copyfile(installer, destination)
            print(f'{destination}: {destination.stat().st_size:,} bytes')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--installer', action='store_true', help='also collect the native installer')
    package(parser.parse_args().installer)
