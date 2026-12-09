import json
import importlib.util
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest
import zipfile
from unittest.mock import patch

HOST = Path(__file__).with_name('host.py')
PLUGIN = 'org.example.fixture'
MANIFEST = {'id': PLUGIN, 'name': 'Fixture', 'version': '1.0.0', 'apiVersion': 1, 'actions': [
    {'id': 'make', 'title': 'Make', 'kind': 'export', 'extension': 'txt', 'options': [
        {'id': 'prefix', 'label': 'Prefix', 'type': 'string', 'default': 'default:'}], 'prepare': True},
    {'id': 'import', 'title': 'Import', 'kind': 'import', 'extensions': ['txt']},
    {'id': 'transform', 'title': 'Transform', 'kind': 'transform'},
]}
ENTRY = '''import json, sys
from pathlib import Path
request = json.loads(sys.stdin.readline())
if request['operation'] == 'prepare':
    data = {'defaults': {'prefix': 'prepared:'}}
else:
    text = Path(request['input']['path']).read_text(encoding='utf-8')
    Path(request['output']).write_text(request['options'].get('prefix', '') + text.upper(), encoding='utf-8')
    print(json.dumps({'type': 'progress', 'percent': 50}))
    data = {}
print(json.dumps({'type': 'result', 'data': data}))
'''


class HostTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.base = Path(self.temp.name)
        self.root = self.base / 'plugins'
        self.package = self.base / 'package.zip'
        if uv := os.environ.get('MDEDITOR_TEST_UV'):
            import shutil
            tool = self.root / '.runtime' / ('uv.exe' if os.name == 'nt' else 'uv')
            tool.parent.mkdir(parents=True)
            shutil.copy2(uv, tool)

    def cli(self, *args, success=True):
        result = subprocess.run([sys.executable, '-I', str(HOST), '--root', str(self.root), *map(str, args)],
                                encoding='utf-8', capture_output=True, timeout=15)
        self.assertEqual(result.returncode == 0, success, result.stdout + result.stderr)
        return result.stdout.strip()

    def bundle(self, manifest=MANIFEST, extra=None, entry=ENTRY):
        with zipfile.ZipFile(self.package, 'w') as archive:
            archive.writestr('manifest.json', json.dumps(manifest))
            archive.writestr('entry.py', entry)
            if extra:
                if isinstance(extra, dict):
                    for name, content in extra.items():
                        archive.writestr(name, content)
                else:
                    archive.writestr(extra, 'unsafe')

    def test_uv_project_and_lock_are_accepted_without_requirements_txt(self):
        spec = importlib.util.spec_from_file_location('host', HOST)
        host = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(host)

        self.bundle({**MANIFEST, 'browser': 'chromium'}, extra={
            'pyproject.toml': '[project]\nname = "fixture"\nversion = "1.0.0"\nrequires-python = ">=3.10"\ndependencies = []\n',
            'uv.lock': 'version = 1\nrevision = 3\nrequires-python = ">=3.10"\n',
        })
        self.cli('install', self.package)
        path = self.root / PLUGIN
        self.assertFalse((path / 'requirements.txt').exists())
        key = host.environment_key(path, 'chromium')
        self.assertTrue(key)
        (path / 'uv.lock').write_text('version = 1\nrevision = 4\nrequires-python = ">=3.10"\n', encoding='utf-8')
        self.assertNotEqual(host.environment_key(path, 'chromium'), key)

    def test_isolated_environment_sets_bounded_uv_network_limits(self):
        spec = importlib.util.spec_from_file_location('host', HOST)
        host = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(host)
        old = os.environ.get('UV_HTTP_TIMEOUT')
        os.environ['UV_HTTP_TIMEOUT'] = '999'
        self.addCleanup(
            lambda: os.environ.pop('UV_HTTP_TIMEOUT')
            if old is None
            else os.environ.__setitem__('UV_HTTP_TIMEOUT', old)
        )
        environment = host.isolated_env(self.root)
        self.assertEqual(environment['UV_HTTP_TIMEOUT'], '30')
        self.assertEqual(environment['UV_HTTP_CONNECT_TIMEOUT'], '15')
        self.assertEqual(environment['UV_HTTP_RETRIES'], '3')
        self.assertEqual(environment['UV_CONCURRENT_DOWNLOADS'], '1')
        self.assertEqual(
            environment['UV_CACHE_DIR'],
            str(self.root / '.runtime' / 'cache'),
        )

    @unittest.skipUnless(os.name == 'nt', 'Windows browser integration')
    def test_windows_uses_system_edge_without_installing_managed_browser(self):
        spec = importlib.util.spec_from_file_location('host', HOST)
        host = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(host)
        path = self.root / PLUGIN
        path.mkdir(parents=True)
        (path / 'pyproject.toml').write_text(
            '[project]\nname = "fixture"\nversion = "1.0.0"\nrequires-python = ">=3.10"\ndependencies = []\n',
            encoding='utf-8')
        (path / 'uv.lock').write_text('version = 1\nrevision = 3\nrequires-python = ">=3.10"\n', encoding='utf-8')
        runtime = self.root / '.runtime'
        runtime.mkdir()
        (runtime / 'uv.exe').touch()
        commands = []
        with patch.object(host, 'setup_process', lambda command, root, cancelled: commands.append(command)):
            host.plugin_python(self.root, path, {'browser': 'chromium'})
        self.assertEqual(len(commands), 1)
        self.assertNotIn('install', commands[0])

    @unittest.skipUnless(os.name == 'nt', 'Windows browser integration')
    def test_windows_without_system_browser_uses_managed_chromium_fallback(self):
        spec = importlib.util.spec_from_file_location('host', HOST)
        host = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(host)
        path = self.root / PLUGIN
        path.mkdir(parents=True)
        (path / 'pyproject.toml').write_text(
            '[project]\nname = "fixture"\nversion = "1.0.0"\nrequires-python = ">=3.10"\ndependencies = []\n',
            encoding='utf-8')
        (path / 'uv.lock').write_text('version = 1\nrevision = 3\nrequires-python = ">=3.10"\n', encoding='utf-8')
        runtime = self.root / '.runtime'
        runtime.mkdir()
        (runtime / 'uv.exe').touch()
        commands = []
        with patch.object(host, 'system_chromium_available', return_value=False, create=True), patch.object(
                host, 'setup_process', lambda command, root, cancelled: commands.append(command)):
            host.plugin_python(self.root, path, {'browser': 'chromium'})
        self.assertEqual(len(commands), 2)
        self.assertIn('install', commands[1])

    def test_discovery_disabled_until_enabled_and_all_three_actions(self):
        self.bundle()
        self.cli('install', self.package)
        self.assertFalse(json.loads(self.cli('list'))['plugins'][0]['enabled'])
        source = self.base / '中文 input.txt'
        source.write_text('héllo 世界', encoding='utf-8')
        output = self.base / '中文 output.txt'
        self.cli('run', f'{PLUGIN}:make', source, '-o', output, success=False)
        self.cli('enable', PLUGIN)
        options = self.base / 'options.json'
        options.write_text('{"prefix":"chosen:"}', encoding='utf-8')
        self.cli('run', f'{PLUGIN}:make', source, '-o', output, '--options', options)
        self.assertEqual(output.read_text(encoding='utf-8'), 'chosen:HÉLLO 世界')
        self.cli('run', f'{PLUGIN}:make', source, '-o', output, success=False)
        self.cli('run', f'{PLUGIN}:make', source, '-o', output, '--force')
        self.assertEqual(output.read_text(encoding='utf-8'), 'prepared:HÉLLO 世界')
        for action in ['import', 'transform']:
            self.cli('run', f'{PLUGIN}:{action}', source, '-o', output, '--force')
            self.assertEqual(output.read_text(encoding='utf-8'), 'HÉLLO 世界')

    def test_invalid_update_does_not_replace_enabled_version(self):
        self.bundle()
        self.cli('install', self.package)
        self.cli('enable', PLUGIN)
        self.bundle({**MANIFEST, 'version': '2.0.0'}, '../outside')
        self.cli('install', self.package, '--replace', success=False)
        row = json.loads(self.cli('list'))['plugins'][0]
        self.assertTrue(row['enabled'])
        self.assertEqual(row['manifest']['version'], '1.0.0')
        self.assertFalse((self.root / 'outside').exists())
        self.bundle({**MANIFEST, 'apiVersion': 2})
        self.cli('install', self.package, '--replace', success=False)
        self.bundle({**MANIFEST, 'version': '2.0.0'})
        self.cli('install', self.package, '--replace')
        self.assertFalse(json.loads(self.cli('list'))['plugins'][0]['enabled'])


    def test_option_groups_reject_repeated_or_unknown_fields(self):
        for fields in (['prefix', 'prefix'], ['unknown']):
            with self.subTest(fields=fields):
                action = {**MANIFEST['actions'][0], 'optionGroups': [{'label': 'Page', 'fields': fields}]}
                self.bundle({**MANIFEST, 'actions': [action]})
                self.cli('install', self.package, success=False)

    def test_browser_change_invalidates_the_ready_environment(self):
        spec = importlib.util.spec_from_file_location('host', HOST)
        host = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(host)

        self.bundle()
        self.cli('install', self.package)
        path = self.root / PLUGIN
        (path / 'pyproject.toml').write_text(
            '[project]\nname = "fixture"\nversion = "1.0.0"\nrequires-python = ">=3.10"\ndependencies = []\n',
            encoding='utf-8')
        (path / 'uv.lock').write_text('version = 1\nrevision = 3\nrequires-python = ">=3.10"\n', encoding='utf-8')
        python = host.environment_path(path)
        python.parent.mkdir(parents=True)
        python.touch()
        (path / '.venv' / '.ready').write_text(host.environment_key(path), encoding='ascii')
        self.assertEqual(host.inventory(self.root)['plugins'][0]['environment'], 'ready')

        (path / 'manifest.json').write_text(json.dumps({**MANIFEST, 'browser': 'chromium'}), encoding='utf-8')
        self.assertEqual(host.inventory(self.root)['plugins'][0]['environment'], 'pending')

    @unittest.skipUnless(os.environ.get('MDEDITOR_TEST_UV'), 'real uv path not supplied')
    def test_dependency_setup_is_private_and_can_retry(self):
        self.bundle(entry=ENTRY.replace('    text =', '    import mdurl\n    text ='))
        self.cli('install', self.package)
        path = self.root / PLUGIN
        project = path / 'pyproject.toml'
        lock = path / 'uv.lock'
        project.write_text(
            '[project]\nname = "fixture"\nversion = "1.0.0"\nrequires-python = ">=3.10"\ndependencies = ["mdurl==0.1.2"]\n',
            encoding='utf-8')
        lock.write_text('not a valid uv lock\n', encoding='utf-8')
        self.cli('enable', PLUGIN, success=False)
        self.assertFalse((path / '.enabled').exists())
        lock.write_text((Path(__file__).with_name('testdata') / 'mdurl-uv.lock').read_text(encoding='utf-8'), encoding='utf-8')
        self.cli('enable', PLUGIN)
        self.assertEqual(json.loads(self.cli('list'))['plugins'][0]['environment'], 'ready')
        source = self.base / 'input.md'
        output = self.base / 'out.md'
        source.write_text('test', encoding='utf-8')
        self.cli('run', f'{PLUGIN}:make', source, '-o', output)
        self.assertEqual(output.read_text(encoding='utf-8'), 'prepared:TEST')
        self.cli('remove', PLUGIN)
        self.assertFalse(path.exists())

    def test_running_plugin_holds_install_lock_and_cancels(self):
        self.bundle(entry=ENTRY.replace("if request['operation']", "import time\nprint('{\"type\":\"progress\",\"percent\":1}', flush=True)\ntime.sleep(30)\nif request['operation']"))
        self.cli('install', self.package)
        self.cli('enable', PLUGIN)
        work = self.base / 'work'
        work.mkdir()
        source = work / 'input'
        source.write_text('text', encoding='utf-8')
        request = {'op': 'run', 'id': PLUGIN, 'action': 'transform', 'input': {'name': 'in.md', 'path': str(source)}}
        command = [sys.executable, str(HOST), '--root', str(self.root), '--work', str(work), 'rpc']
        with subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, encoding='utf-8') as worker:
            started = time.monotonic()
            worker.stdin.write(json.dumps(request) + '\n')
            worker.stdin.close()
            self.assertEqual(json.loads(worker.stdout.readline())['percent'], 1)
            self.cli('remove', PLUGIN, success=False)
            (work / '.cancel').touch()
            event = json.loads(worker.stdout.readline())
            self.assertEqual(event['code'], 'cancelled')
            self.assertEqual(worker.wait(timeout=4), 0)
            self.assertLess(time.monotonic() - started, 5)
        self.cli('remove', PLUGIN)
        self.assertEqual(json.loads(self.cli('list'))['plugins'], [])

if __name__ == '__main__':
    unittest.main()
