#!/usr/bin/env python3
"""MDEditor's optional stdlib-only plugin supervisor (Python 3.10+)."""

import argparse
import contextlib
import hashlib
import json
import os
from pathlib import Path
import queue
import re
import shutil
import signal
import stat
import subprocess
import sys
import tempfile
import threading
import time
import zipfile

API = 1
MAX_TEXT = 16 * 1024 * 1024
MAX_FILE = 128 * 1024 * 1024
MAX_MESSAGE = 1024 * 1024
ID = r'[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+'
KEY = r'[a-z][a-zA-Z0-9-]{0,47}'
EXT = r'[a-z0-9]{1,12}'
WINDOWS_DEVICE = r'(?i:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\..*)?'


class PluginError(Exception):
    def __init__(self, message, code='invalid'):
        super().__init__(message)
        self.code = code


def require(condition, message, code='invalid'):
    if not condition:
        raise PluginError(message, code)


def matches(pattern, value):
    return isinstance(value, str) and re.fullmatch(pattern, value) is not None


def label(value):
    return isinstance(value, str) and bool(value.strip()) and len(value) <= 160


def localized_label(item):
    labels = item.get('labels', {})
    return (label(item.get('label')) and isinstance(labels, dict) and len(labels) <= 16
            and all(matches(r'[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*', locale)
                    and len(locale) <= 35 and label(text) for locale, text in labels.items()))


def regular(path, limit):
    require(not path.is_symlink() and path.is_file(), f'Not a regular file: {path.name}')
    require(path.stat().st_size <= limit, f'File exceeds the size limit: {path.name}')
    return path


def load_json(path, limit=MAX_MESSAGE):
    return json.loads(regular(path, limit).read_text(encoding='utf-8-sig'))


def option_value(option, value):
    kind = option['type']
    valid = (kind in ('string', 'multiline') and isinstance(value, str) and len(value) <= 32768
             or kind == 'boolean' and type(value) is bool
             or kind == 'integer' and type(value) is int
             and option.get('min', -2147483648) <= value <= option.get('max', 2147483647)
             or kind == 'choice' and any(item['value'] == value for item in option['choices']))
    require(valid, f'Invalid value for {option["id"]}')
    return value


def fields(action, *overrides):
    options = {item['id']: item for item in action.get('options', [])}
    values = {key: item['default'] for key, item in options.items() if 'default' in item}
    for layer in overrides:
        require(isinstance(layer, dict) and layer.keys() <= options.keys(), 'Unknown or invalid options')
        values.update({key: option_value(options[key], value) for key, value in layer.items()})
    return values


def manifest(directory):
    require(not directory.is_symlink(), 'Plugin directory must not be a symbolic link')
    data = load_json(directory / 'manifest.json', 65536)
    require(isinstance(data, dict) and type(data.get('apiVersion')) is int and data['apiVersion'] == API,
            'Unsupported plugin protocol', 'unsupported-version')
    require(matches(ID, data.get('id')) and len(data['id']) <= 100 and not matches(WINDOWS_DEVICE, data['id'])
            and label(data.get('name')) and matches(r'(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)', data.get('version')),
            'Invalid plugin identity (expected id, name and a numeric major.minor.patch version)')
    actions = data.get('actions')
    require(isinstance(actions, list) and 1 <= len(actions) <= 16, 'Expected one to sixteen actions')
    ids = set()
    for action in actions:
        require(isinstance(action, dict) and matches(KEY, action.get('id')) and action['id'] not in ids
                and label(action.get('title')) and action.get('kind') in ('import', 'export', 'transform'),
                'Invalid or duplicate action')
        ids.add(action['id'])
        require(type(action.get('prepare', False)) is bool and type(action.get('preview', False)) is bool,
                'Invalid action flags')
        if action['kind'] == 'export':
            require(matches(EXT, action.get('extension')), 'Expected an output extension')
        if action['kind'] == 'import':
            extensions = action.get('extensions')
            require(isinstance(extensions, list) and 0 < len(extensions) <= 16
                    and all(matches(EXT, item) for item in extensions), 'Expected input extensions')
        require(not action.get('preview') or action['kind'] == 'export' and action['extension'] == 'pdf',
                'Paged preview is only supported for PDF export')
        options = action.get('options', [])
        require(isinstance(options, list) and len(options) <= 32, 'Expected up to 32 options')
        keys = set()
        for item in options:
            require(isinstance(item, dict) and matches(KEY, item.get('id')) and item['id'] not in keys
                    and localized_label(item) and item.get('type') in ('string', 'multiline', 'integer', 'boolean', 'choice'),
                    'Invalid or duplicate option')
            keys.add(item['id'])
            if item['type'] == 'choice':
                choices = item.get('choices')
                require(isinstance(choices, list) and 0 < len(choices) <= 32
                        and all(isinstance(choice, dict) and label(choice.get('value')) and localized_label(choice)
                                for choice in choices)
                        and len({choice['value'] for choice in choices}) == len(choices), 'Invalid choices')
            if item['type'] == 'integer':
                low, high = item.get('min', -2147483648), item.get('max', 2147483647)
                require(type(low) is int and type(high) is int and -2147483648 <= low <= high <= 2147483647,
                        'Invalid integer range')
            if 'default' in item:
                option_value(item, item['default'])
        groups = action.get('optionGroups', [])
        require(isinstance(groups, list) and len(groups) <= 16, 'Expected up to 16 option groups')
        grouped = set()
        for group in groups:
            require(isinstance(group, dict) and localized_label(group), 'Invalid option group label')
            members = group.get('fields')
            require(isinstance(members, list) and 1 <= len(members) <= len(keys), 'Invalid option group fields')
            for member in members:
                require(matches(KEY, member) and member in keys and member not in grouped,
                        'Unknown or repeated field in option groups')
                grouped.add(member)
    regular(directory / 'entry.py', MAX_TEXT)
    require(data.get('browser', 'chromium') == 'chromium', 'Unsupported managed browser')
    project = (directory / 'pyproject.toml').is_file()
    lock = (directory / 'uv.lock').is_file()
    require(project == lock, 'Python dependencies require both pyproject.toml and uv.lock', 'environment-setup')
    require(not data.get('browser') or project,
            'A managed browser requires pyproject.toml and uv.lock', 'environment-setup')
    return data


def root_for(executable):
    directory = Path(executable).resolve().parent
    if directory.name == 'MacOS' and directory.parent.name == 'Contents' and directory.parent.parent.suffix == '.app':
        directory = directory.parent.parent.parent
    base = directory if (directory / '.mdeditor-portable').is_file() else Path.home()
    return base / '.mdeditor' / 'plugins'


def destination(root, plugin):
    require(matches(ID, plugin) and len(plugin) <= 100 and not matches(WINDOWS_DEVICE, plugin), 'Invalid plugin ID')
    path = root / plugin
    require(not path.is_symlink(), 'Plugin directory must not be a symbolic link')
    return path


@contextlib.contextmanager
def plugin_lock(root, plugin):
    locks = root / '.locks'
    locks.mkdir(parents=True, exist_ok=True)
    with (locks / plugin).open('a+b') as handle:
        try:
            if os.name == 'nt':
                import msvcrt
                handle.seek(0)
                msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as error:
            raise PluginError('This plugin is busy', 'busy') from error
        yield


def unpack(archive, target):
    total = 0
    seen = set()
    with zipfile.ZipFile(regular(archive, MAX_FILE)) as bundle:
        require(len(bundle.infolist()) <= 1024, 'Too many ZIP members')
        for member in bundle.infolist():
            parts = member.filename.removesuffix('/').split('/')
            kind = stat.S_IFMT(member.external_attr >> 16)
            require(kind in (0, stat.S_IFDIR, stat.S_IFREG) and all(
                part and not part.startswith('.') and not part.endswith(('.', ' '))
                and not matches(WINDOWS_DEVICE, part) and not re.search(r'[\\:<>"|?*\x00-\x1f]', part)
                for part in parts), 'Unsafe ZIP member')
            key = '/'.join(parts).casefold()
            require(key not in seen, 'Duplicate ZIP member')
            seen.add(key)
            total += member.file_size
            require(total <= MAX_FILE, 'Expanded ZIP exceeds the size limit')
            output = target.joinpath(*parts)
            if member.is_dir():
                output.mkdir(parents=True, exist_ok=True)
            else:
                output.parent.mkdir(parents=True, exist_ok=True)
                with bundle.open(member) as source, output.open('xb') as file:
                    shutil.copyfileobj(source, file)


def install(root, archive, replace):
    root.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='.install-', dir=root) as temp:
        stage = Path(temp) / 'new'
        stage.mkdir()
        unpack(Path(archive), stage)
        data = manifest(stage)
        path = destination(root, data['id'])
        old = Path(temp) / 'old'
        with plugin_lock(root, data['id']):
            if path.exists():
                require(replace and path.is_dir(), 'Plugin is already installed')
                path.rename(old)
            try:
                stage.rename(path)
            except OSError:
                if old.exists():
                    old.rename(path)
                raise
        return data


def atomic_text(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as handle:
        temp = Path(handle.name)
        try:
            handle.write(value.encode('utf-8'))
            handle.close()
            temp.replace(path)
        finally:
            temp.unlink(missing_ok=True)


def interpreter(value):
    require(isinstance(value, str) and Path(value).is_absolute() and Path(value).is_file(),
            'Choose an existing absolute Python executable path', 'missing-runtime')
    return value


def environment_path(path):
    return path / '.venv' / ('Scripts/python.exe' if os.name == 'nt' else 'bin/python')


def environment_key(path, browser=None):
    project = path / 'pyproject.toml'
    lock = path / 'uv.lock'
    if not project.exists() and not lock.exists() and not project.is_symlink() and not lock.is_symlink():
        require(not browser, 'A managed browser requires pyproject.toml and uv.lock', 'environment-setup')
        return None
    project_content = regular(project, 4 * 1024 * 1024).read_bytes()
    lock_content = regular(lock, 8 * 1024 * 1024).read_bytes()
    identity = b'\0'.join((os.fsencode(sys.executable), os.fsencode(path), (browser or '').encode(),
                           project_content, lock_content))
    return hashlib.sha256(identity).hexdigest()


def environment_ready(path, key):
    stamp = path / '.venv' / '.ready'
    return environment_path(path).is_file() and stamp.is_file() and stamp.read_text(encoding='ascii') == key


def isolated_env(root):
    env = {key: value for key, value in os.environ.items()
           if not key.upper().startswith(('UV_', 'PIP_', 'PYTHON', 'PLAYWRIGHT_')) and key.upper() != 'VIRTUAL_ENV'}
    env['UV_CACHE_DIR'] = str(root / '.runtime' / 'cache')
    env['UV_HTTP_TIMEOUT'] = '30'
    env['UV_HTTP_CONNECT_TIMEOUT'] = '15'
    env['UV_HTTP_RETRIES'] = '3'
    env['UV_CONCURRENT_DOWNLOADS'] = '1'
    env['PLAYWRIGHT_BROWSERS_PATH'] = str(root / '.runtime' / 'browsers')
    return env


def setup_process(command, root, cancelled):
    deadline = time.monotonic() + 1800
    with tempfile.TemporaryFile() as log, subprocess.Popen(
            command, cwd=root, env=isolated_env(root), stdin=subprocess.DEVNULL,
            stdout=log, stderr=subprocess.STDOUT,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0) as child:
        while child.poll() is None:
            if cancelled() or time.monotonic() >= deadline:
                child.kill()
                raise PluginError('Environment setup cancelled' if cancelled() else 'Environment setup timed out',
                                  'cancelled' if cancelled() else 'environment-setup')
            time.sleep(.1)
        if child.returncode:
            log.seek(max(0, log.tell() - 2500))
            raise PluginError(log.read().decode('utf-8', errors='replace').strip(), 'environment-setup')


def system_chromium_available():
    if os.name != 'nt':
        return False
    if any(shutil.which(name) for name in ('msedge', 'msedge.exe', 'chrome', 'chrome.exe')):
        return True
    roots = (os.environ.get('PROGRAMFILES(X86)'), os.environ.get('PROGRAMFILES'), os.environ.get('LOCALAPPDATA'))
    candidates = []
    for root in filter(None, roots):
        candidates.extend((
            Path(root) / 'Microsoft/Edge/Application/msedge.exe',
            Path(root) / 'Google/Chrome/Application/chrome.exe',
        ))
    return any(path.is_file() for path in candidates)


def plugin_python(root, path, data, cancelled=lambda: False, progress=lambda _: None):
    custom = path / '.python-path'
    if custom.is_file():
        return interpreter(custom.read_text(encoding='utf-8-sig').strip())
    key = environment_key(path, data.get('browser'))
    if key is None:
        return sys.executable
    python = environment_path(path)
    if environment_ready(path, key):
        return str(python)
    uv = root / '.runtime' / ('uv.exe' if os.name == 'nt' else 'uv')
    require(uv.is_file(), 'Open the desktop editor to prepare the shared plugin runtime', 'environment-setup')
    progress({'type': 'progress', 'stage': 'environment'})
    venv = path / '.venv'
    stamp = venv / '.ready'
    try:
        if venv.exists():
            shutil.rmtree(venv)
        setup_process([uv, '--no-config', 'sync', '--locked', '--no-default-groups', '--no-install-project',
                       '--no-build', '--project', path, '--python', sys.executable], root, cancelled)
        if data.get('browser') == 'chromium' and not system_chromium_available():
            with plugin_lock(root, 'managed-browser'):
                setup_process([python, '-I', '-m', 'playwright', 'install', 'chromium', '--no-shell', '--no-remove'],
                              root, cancelled)
        atomic_text(stamp, key)
    except OSError as error:
        raise PluginError(str(error), 'environment-setup') from error
    return str(python)


def inventory(root):
    plugins, errors = [], []
    for path in sorted(root.iterdir()) if root.is_dir() else ():
        if not matches(ID, path.name):
            continue
        try:
            data = manifest(path)
            require(data['id'] == path.name, 'Manifest ID does not match the directory')
            custom = (path / '.python-path').is_file()
            try:
                key = None if custom else environment_key(path, data.get('browser'))
                ready = key is None or environment_ready(path, key)
            except (OSError, ValueError, PluginError):
                ready = False
            plugins.append({'manifest': data, 'enabled': (path / '.enabled').is_file(),
                            'customPython': custom, 'environment': 'ready' if ready else 'pending'})
        except (OSError, ValueError, PluginError) as error:
            errors.append(f'{path.name}: {error}')
    return {'plugins': plugins, 'errors': errors}


def manage(root, request):
    op = request.get('op')
    if op == 'list':
        return inventory(root)
    if op == 'configure':
        atomic_text(root / 'python-path', interpreter(request.get('python')) + '\n')
    elif op == 'install':
        return install(root, request['archive'], request.get('replace', False))
    elif op in ('enable', 'repair', 'disable', 'remove', 'interpreter'):
        plugin = request.get('id')
        path = destination(root, plugin)
        with plugin_lock(root, plugin):
            require(path.is_dir(), 'Plugin is not installed', 'missing-plugin')
            if op in ('enable', 'repair'):
                data = manifest(path)
                require(data['id'] == plugin, 'Manifest ID does not match the directory')
                if op == 'repair':
                    (path / '.venv' / '.ready').unlink(missing_ok=True)
                plugin_python(root, path, data)
                if op == 'enable':
                    atomic_text(path / '.enabled', '')
            elif op == 'disable':
                (path / '.enabled').unlink(missing_ok=True)
            elif op == 'interpreter':
                if request.get('python') is None:
                    (path / '.python-path').unlink(missing_ok=True)
                else:
                    atomic_text(path / '.python-path', interpreter(request['python']) + '\n')
            else:
                shutil.rmtree(path)
    else:
        raise PluginError('Unknown management request')
    return {}


@contextlib.contextmanager
def process_tree(command, work, env):
    # On Windows supervise the interpreter and descendants in a kill-on-close Job. On POSIX
    # the process group stays addressable even if the Python entry point has already exited.
    if os.name == 'nt':
        import ctypes as c
        from ctypes import wintypes as w
        kernel = c.WinDLL('kernel32', use_last_error=True)
        kernel.CreateJobObjectW.argtypes = [c.c_void_p, w.LPCWSTR]
        kernel.CreateJobObjectW.restype = w.HANDLE
        kernel.SetInformationJobObject.argtypes = [w.HANDLE, c.c_int, c.c_void_p, w.DWORD]
        kernel.AssignProcessToJobObject.argtypes = [w.HANDLE, w.HANDLE]
        kernel.CloseHandle.argtypes = [w.HANDLE]
        class Limits(c.Structure):
            _fields_ = [('time', c.c_int64 * 2), ('flags', w.DWORD), ('working', c.c_size_t * 2),
                        ('active', w.DWORD), ('affinity', c.c_size_t), ('priority', w.DWORD), ('scheduling', w.DWORD)]
        class Extended(c.Structure):
            _fields_ = [('basic', Limits), ('io', c.c_uint64 * 6), ('memory', c.c_size_t * 4)]
        job = kernel.CreateJobObjectW(None, None)
        if not job:
            raise c.WinError(c.get_last_error())
        try:
            info = Extended()
            info.basic.flags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            if not kernel.SetInformationJobObject(job, 9, c.byref(info), c.sizeof(info)):
                raise c.WinError(c.get_last_error())
            with subprocess.Popen(command, cwd=work, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                  stderr=subprocess.PIPE, creationflags=subprocess.CREATE_NO_WINDOW) as child:
                # The protocol waits for stdin; assign the job before sending a request.
                try:
                    if not kernel.AssignProcessToJobObject(job, int(child._handle)):
                        raise c.WinError(c.get_last_error())
                    yield child
                finally:
                    kernel.CloseHandle(job)
                    job = None
                    if child.poll() is None:
                        child.kill()
        finally:
            if job:
                kernel.CloseHandle(job)
    else:
        with subprocess.Popen(command, cwd=work, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                              stderr=subprocess.PIPE, start_new_session=True) as child:
            try:
                yield child
            finally:
                with contextlib.suppress(ProcessLookupError):
                    os.killpg(child.pid, signal.SIGKILL)


def invoke(python, path, work, request, timeout, cancelled, progress):
    entry = path / 'entry.py'
    inbox = queue.Queue()
    stderr = bytearray()

    def read_output(stream):
        for _ in range(513):
            line = stream.readline(MAX_MESSAGE + 1)
            if not line:
                break
            inbox.put(line)
            if len(line) > MAX_MESSAGE:
                break
        inbox.put(None)

    def drain_errors(stream):
        while chunk := stream.read(4096):
            stderr.extend(chunk)
            del stderr[:-4096]

    with process_tree([python, '-I', '-B', '-X', 'utf8', str(entry)], work, isolated_env(path.parent)) as child:
        readers = [threading.Thread(target=read_output, args=(child.stdout,), daemon=True),
                   threading.Thread(target=drain_errors, args=(child.stderr,), daemon=True)]
        for thread in readers:
            thread.start()
        try:
            child.stdin.write((json.dumps(request) + '\n').encode('utf-8'))
            child.stdin.close()
        except BrokenPipeError:
            raise PluginError('Plugin closed its input', 'process-failed') from None
        deadline = time.monotonic() + timeout
        final = None
        messages = 0
        while True:
            require(not cancelled(), 'Plugin task cancelled', 'cancelled')
            require(time.monotonic() < deadline, 'Plugin task timed out', 'timeout')
            try:
                line = inbox.get(timeout=0.05)
            except queue.Empty:
                continue
            if line is None:
                break
            messages += 1
            require(messages <= 512 and len(line) <= MAX_MESSAGE and final is None, 'Invalid plugin response stream', 'protocol')
            event = json.loads(line.decode('utf-8'))
            require(isinstance(event, dict), 'Invalid plugin response', 'protocol')
            if event.get('type') == 'progress':
                percent = event.get('percent')
                require(type(percent) is int and 0 <= percent <= 100, 'Invalid plugin progress', 'protocol')
                progress({'type': 'progress', 'percent': percent})
            elif event.get('type') in ('result', 'error'):
                final = event
            else:
                raise PluginError('Unknown plugin response', 'protocol')
        while child.poll() is None:
            require(not cancelled(), 'Plugin task cancelled', 'cancelled')
            require(time.monotonic() < deadline, 'Plugin task timed out', 'timeout')
            time.sleep(0.05)
        readers[1].join(timeout=0.1)
        if final and final['type'] == 'error':
            raise PluginError(str(final.get('message', 'Plugin error'))[:1000], str(final.get('code', 'plugin-error'))[:100])
        require(child.returncode == 0 and final is not None, stderr.decode('utf-8', 'replace').strip()
                or 'Plugin exited without a result', 'process-failed')
        data = final.get('data', {})
        require(isinstance(data, dict), 'Invalid plugin result', 'protocol')
        return data


def execute(root, work, request, cancelled, progress, prepare_first=False):
    plugin = request.get('id')
    path = destination(root, plugin)
    with plugin_lock(root, plugin):
        require((path / '.enabled').is_file(), 'Enable this plugin first', 'disabled-plugin')
        data = manifest(path)
        require(data['id'] == plugin and request.get('version', data['version']) == data['version'],
                'Plugin changed; reopen the action', 'plugin-changed')
        action = next((a for a in data['actions'] if a['id'] == request.get('action')), None)
        require(action is not None, 'Unknown plugin action')
        op = request['op']
        require(op in ('prepare', 'run', 'preview'), 'Unknown plugin operation')
        ext = action['extension'] if action['kind'] == 'export' else 'md'
        artifact = work / ('result.' + ext)
        input_info = request['input']
        input_path = Path(input_info['path'])
        require(input_path.parent == work, 'Input is not in the job directory')
        regular(input_path, MAX_FILE)
        if action['kind'] == 'import':
            require(Path(input_info['name']).suffix.lower().lstrip('.') in action['extensions'], 'Unsupported input extension')
        options = fields(action, request.get('options', {}))
        python = plugin_python(root, path, data, cancelled, progress)
        context = {'apiVersion': API, 'action': action['id'], 'input': input_info, 'locale': request.get('locale', 'en')}
        if op == 'prepare' or prepare_first and action.get('prepare'):
            defaults = {}
            if action.get('prepare'):
                response = invoke(python, path, work, {**context, 'operation': 'prepare', 'options': fields(action)}, 15, cancelled, progress)
                defaults = response.get('defaults', {})
            options = fields(action, defaults, request.get('options', {}))
            if op == 'prepare':
                return {'options': options}
        if op == 'preview':
            require(action.get('preview') and type(request.get('page')) is int and request['page'] >= 1, 'Invalid preview request')
            output = work / 'page.png'
            output.unlink(missing_ok=True)
            invoke(python, path, work, {**context, 'operation': op, 'artifact': str(regular(artifact, MAX_FILE)),
                                'page': request['page'], 'output': str(output), 'options': options}, 30, cancelled, progress)
            with regular(output, MAX_TEXT).open('rb') as image:
                require(image.read(8) == b'\x89PNG\r\n\x1a\n', 'Expected a PNG preview', 'protocol')
            return {}
        artifact.unlink(missing_ok=True)
        response = invoke(python, path, work, {**context, 'operation': op, 'options': options,
                            'output': str(artifact)}, 120, cancelled, progress)
        regular(artifact, MAX_FILE if action['kind'] == 'export' else MAX_TEXT)
        warnings = response.get('warnings', [])
        require(isinstance(warnings, list) and len(warnings) <= 50 and all(isinstance(w, str) and len(w) <= 1000 for w in warnings),
                'Invalid warnings', 'protocol')
        if action.get('preview'):
            pages = response.get('pages')
            require(type(pages) is int and 1 <= pages <= 10000, 'Invalid PDF page count', 'protocol')
            with artifact.open('rb') as pdf:
                require(pdf.read(5) == b'%PDF-', 'Expected a PDF artifact', 'protocol')
            return {'pages': pages, 'warnings': warnings}
        if action['kind'] != 'export':
            with artifact.open(encoding='utf-8', newline='') as text:
                return {'text': text.read(), 'warnings': warnings}
        return {'warnings': warnings}


def save_artifact(artifact, dest, replace):
    regular(artifact, MAX_FILE)
    with tempfile.NamedTemporaryFile(dir=dest.parent, delete=False) as handle:
        temp = Path(handle.name)
        try:
            with artifact.open('rb') as source:
                shutil.copyfileobj(source, handle)
            handle.close()
            if replace:
                temp.replace(dest)
            else:
                os.link(temp, dest)
        finally:
            temp.unlink(missing_ok=True)


def emit(event):
    sys.stdout.buffer.write((json.dumps(event, ensure_ascii=True) + '\n').encode('ascii'))
    sys.stdout.buffer.flush()


def rpc(root, work):
    request = json.loads(sys.stdin.buffer.readline(MAX_TEXT + 1).decode('utf-8'))
    op = request.get('op')
    if op in ('prepare', 'run', 'preview'):
        require(work is not None, 'Job directory is missing')
        result = execute(root, work, request, (work / '.cancel').is_file, emit)
    elif op == 'save':
        require(work is not None and matches(EXT, request.get('extension')), 'Invalid output')
        save_artifact(work / ('result.' + request['extension']), Path(request['destination']), True)
        result = {}
    else:
        result = manage(root, request)
    emit({'type': 'result', 'data': result})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', type=Path)
    parser.add_argument('--exe')
    parser.add_argument('--work', type=Path)
    commands = parser.add_subparsers(dest='op', required=True)
    for action in ('rpc', 'list'):
        commands.add_parser(action)
    for action in ('enable', 'repair', 'disable', 'remove', 'interpreter'):
        command = commands.add_parser(action)
        command.add_argument('id')
        if action == 'interpreter':
            command.add_argument('python', nargs='?')
    commands.add_parser('configure').add_argument('python')
    command = commands.add_parser('install')
    command.add_argument('archive')
    command.add_argument('--replace', action='store_true')
    command = commands.add_parser('run')
    command.add_argument('action')
    command.add_argument('input', type=Path)
    command.add_argument('-o', '--output', required=True, type=Path)
    command.add_argument('--options', type=Path)
    command.add_argument('--force', action='store_true')
    args = parser.parse_args()
    root = args.root or root_for(args.exe or sys.argv[0])
    try:
        if args.op == 'rpc':
            rpc(root, args.work)
        elif args.op == 'run':
            plugin, separator, action = args.action.partition(':')
            require(separator, 'Use plugin-id:action-id')
            require(args.force or not args.output.exists(), 'Output already exists; use --force to replace it')
            source = regular(args.input.absolute(), MAX_FILE)
            with tempfile.TemporaryDirectory(prefix='mdeditor-plugin-') as name:
                work = Path(name)
                input_path = work / 'input'
                shutil.copyfile(source, input_path)
                request = {'op': 'run', 'id': plugin, 'action': action,
                           'input': {'path': str(input_path), 'sourceDir': str(source.parent), 'name': source.name},
                           'options': load_json(args.options) if args.options else {}}
                result = execute(root, work, request, lambda: False, lambda _: None, prepare_first=True)
                for warning in result.get('warnings', []):
                    print(warning, file=sys.stderr)
                artifact, = work.glob('result.*')
                save_artifact(artifact, args.output, args.force)
        else:
            print(json.dumps(manage(root, vars(args))))
    except (OSError, ValueError, PluginError, zipfile.BadZipFile, KeyError) as error:
        if args.op == 'rpc':
            emit({'type': 'error', 'code': getattr(error, 'code', 'host-error'), 'message': str(error)})
        else:
            print(f'mdeditor plugin: {error}', file=sys.stderr)
            return 1
    except KeyboardInterrupt:
        return 130
    return 0


if __name__ == '__main__':
    sys.exit(main())
