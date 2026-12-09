# MDEditor v0.7.1 Plugin Runtime Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make first-time plugin runtime downloads survive slow and transient networks, set bounded uv retry behavior, publish MDEditor 0.7.1, and place a locally built Windows portable package on the Desktop.

**Architecture:** The Rust runtime downloader becomes a bounded streaming verifier with connect and total timeouts plus retries. The Python plugin host supplies explicit uv network limits inside its sanitized environment. Versioning and release automation remain unchanged.

**Tech Stack:** Rust, reqwest blocking, rustls, SHA-256, Python unittest, Tauri, CMake, Vite, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-09-plugin-runtime-and-paper-pdf-v020-design.md`

## Global Constraints

- uv download connection timeout: 15 seconds.
- uv download total request timeout: 300 seconds.
- uv download attempts: at most 3.
- Maximum uv wheel size: 24 MiB.
- Plugin uv environment: `UV_HTTP_TIMEOUT=30`, `UV_HTTP_RETRIES=3`.
- Remove inherited `UV_*`, `PIP_*`, `PYTHON*`, `PLAYWRIGHT_*` and `VIRTUAL_ENV`.
- Do not push or tag until every required local check passes.
- Release notes are English.
- The final Windows portable package belongs on the Desktop with licenses and `.mdeditor-portable`.

---

### Task 1: Specify the streaming downloader with failing tests

**Files:**
- Modify: `apps/desktop/src-tauri/src/plugin_runtime.rs`

**Interfaces:**
- Consumes: an HTTP URL, expected lowercase SHA-256, maximum byte count and a target directory.
- Produces: `fn download_verified(url: &str, expected: &str, maximum: u64, directory: &Path) -> Result<tempfile::NamedTempFile, Box<dyn Error>>`.

- [ ] **Step 1: Add a local HTTP test server helper**

Add this inside the existing `#[cfg(test)] mod tests`:

```rust
use std::{
    io::{Read, Write},
    net::TcpListener,
    sync::mpsc,
    thread,
};

fn serve(responses: Vec<(u16, Vec<u8>)>) -> (String, thread::JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let handle = thread::spawn(move || {
        for (status, body) in responses {
            let (mut socket, _) = listener.accept().unwrap();
            let mut request = [0; 1024];
            let _ = socket.read(&mut request);
            write!(
                socket,
                "HTTP/1.1 {status} Test\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            )
            .unwrap();
            for chunk in body.chunks(7) {
                socket.write_all(chunk).unwrap();
                thread::sleep(Duration::from_millis(2));
            }
        }
    });
    (format!("http://{address}/asset"), handle)
}

fn digest(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}
```

- [ ] **Step 2: Add failing tests for success, retry, checksum and size**

```rust
#[test]
fn streams_and_persists_a_verified_download() {
    let body = b"verified asset".repeat(100);
    let (url, server) = serve(vec![(200, body.clone())]);
    let temp = tempfile::tempdir().unwrap();
    let file = download_verified(&url, &digest(&body), 4096, temp.path()).unwrap();
    assert_eq!(fs::read(file.path()).unwrap(), body);
    server.join().unwrap();
}

#[test]
fn retries_transient_http_failures() {
    let body = b"second attempt".to_vec();
    let (url, server) = serve(vec![(503, Vec::new()), (200, body.clone())]);
    let temp = tempfile::tempdir().unwrap();
    let file = download_verified(&url, &digest(&body), 4096, temp.path()).unwrap();
    assert_eq!(fs::read(file.path()).unwrap(), body);
    server.join().unwrap();
}

#[test]
fn retries_after_a_digest_mismatch() {
    let body = b"correct body".to_vec();
    let (url, server) = serve(vec![(200, b"wrong body".to_vec()), (200, body.clone())]);
    let temp = tempfile::tempdir().unwrap();
    let file = download_verified(&url, &digest(&body), 4096, temp.path()).unwrap();
    assert_eq!(fs::read(file.path()).unwrap(), body);
    server.join().unwrap();
}

#[test]
fn rejects_an_oversized_response() {
    let body = vec![b'x'; 128];
    let (url, server) = serve(vec![(200, body.clone()), (200, body.clone()), (200, body)]);
    let temp = tempfile::tempdir().unwrap();
    assert!(download_verified(&url, "unused", 64, temp.path()).is_err());
    server.join().unwrap();
}
```

- [ ] **Step 3: Run the focused tests and confirm the missing-helper failure**

Run:

```bash
PATH=/home/silva/.cargo/bin:$PATH cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml plugin_runtime::tests::streams_and_persists -- --nocapture
```

Expected: FAIL because `download_verified` does not exist.

---

### Task 2: Implement streaming, timeout and retry behavior

**Files:**
- Modify: `apps/desktop/src-tauri/src/plugin_runtime.rs`

**Interfaces:**
- Consumes: the tests from Task 1.
- Produces: a verified `NamedTempFile`; `download_uv` opens that file as a ZIP and extracts `uv`.

- [ ] **Step 1: Implement the downloader**

Use one client and up to three attempts:

```rust
const DOWNLOAD_ATTEMPTS: usize = 3;

fn download_verified(
    url: &str,
    expected: &str,
    maximum: u64,
    directory: &Path,
) -> Result<tempfile::NamedTempFile, Box<dyn std::error::Error>> {
    let client = reqwest::blocking::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(300))
        .build()?;
    let mut last_error = None;
    for _ in 0..DOWNLOAD_ATTEMPTS {
        match download_attempt(&client, url, expected, maximum, directory) {
            Ok(file) => return Ok(file),
            Err(error) => last_error = Some(error),
        }
    }
    Err(last_error.unwrap_or_else(|| "Plugin installer download failed".into()))
}

fn download_attempt(
    client: &reqwest::blocking::Client,
    url: &str,
    expected: &str,
    maximum: u64,
    directory: &Path,
) -> Result<tempfile::NamedTempFile, Box<dyn std::error::Error>> {
    let mut response = client.get(url).send()?.error_for_status()?;
    let mut file = tempfile::NamedTempFile::new_in(directory)?;
    let mut hasher = Sha256::new();
    let mut total = 0_u64;
    let mut buffer = [0_u8; 64 * 1024];
    loop {
        let count = response.read(&mut buffer)?;
        if count == 0 {
            break;
        }
        total += count as u64;
        if total > maximum {
            return Err("The plugin installer exceeded its size limit".into());
        }
        hasher.update(&buffer[..count]);
        file.write_all(&buffer[..count])?;
    }
    let actual = hasher.finalize().iter().map(|byte| format!("{byte:02x}")).collect::<String>();
    if actual != expected {
        return Err("The plugin installer did not pass verification".into());
    }
    file.flush()?;
    Ok(file)
}
```

- [ ] **Step 2: Rewrite `download_uv` to consume the verified file**

Keep the existing platform asset, 24 MiB limit, ZIP member name and Unix
permissions. Replace the in-memory `Vec` with:

```rust
let wheel = download_verified(url, digest, MAX_WHEEL as u64, parent)?;
let mut archive = zip::ZipArchive::new(File::open(wheel.path())?)?;
```

Extract into the existing `NamedTempFile` in the runtime directory and persist
it as before.

- [ ] **Step 3: Run the focused and full Rust tests**

Run:

```bash
PATH=/home/silva/.cargo/bin:$PATH cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml plugin_runtime::tests -- --nocapture
PATH=/home/silva/.cargo/bin:$PATH cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml
```

Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add apps/desktop/src-tauri/src/plugin_runtime.rs
git commit -m "Retry and bound plugin runtime downloads"
```

---

### Task 3: Set uv network limits inside the plugin host

**Files:**
- Modify: `support/plugins/host.py`
- Modify: `support/plugins/test_host.py`

**Interfaces:**
- Consumes: the host's existing `isolated_env(root)`.
- Produces: `UV_HTTP_TIMEOUT=30` and `UV_HTTP_RETRIES=3` in every setup and
  plugin process environment.

- [ ] **Step 1: Write the failing environment test**

```python
def test_isolated_environment_sets_bounded_uv_network_limits(self):
    spec = importlib.util.spec_from_file_location('host', HOST)
    host = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(host)
    old = os.environ.get('UV_HTTP_TIMEOUT')
    os.environ['UV_HTTP_TIMEOUT'] = '999'
    self.addCleanup(
        lambda: os.environ.pop('UV_HTTP_TIMEOUT') if old is None
        else os.environ.__setitem__('UV_HTTP_TIMEOUT', old)
    )
    environment = host.isolated_env(self.root)
    self.assertEqual(environment['UV_HTTP_TIMEOUT'], '30')
    self.assertEqual(environment['UV_HTTP_RETRIES'], '3')
    self.assertEqual(environment['UV_CACHE_DIR'], str(self.root / '.runtime' / 'cache'))
```

- [ ] **Step 2: Run it and confirm the missing keys**

Run: `python3 -m unittest discover -s support/plugins -p test_host.py -k isolated_environment -v`

Expected: FAIL because the keys are absent.

- [ ] **Step 3: Add the values**

```python
def isolated_env(root):
    env = {key: value for key, value in os.environ.items()
           if not key.upper().startswith(('UV_', 'PIP_', 'PYTHON', 'PLAYWRIGHT_'))
           and key.upper() != 'VIRTUAL_ENV'}
    env['UV_CACHE_DIR'] = str(root / '.runtime' / 'cache')
    env['UV_HTTP_TIMEOUT'] = '30'
    env['UV_HTTP_RETRIES'] = '3'
    env['PLAYWRIGHT_BROWSERS_PATH'] = str(root / '.runtime' / 'browsers')
    return env
```

- [ ] **Step 4: Run host tests and commit**

Run: `python3 -m unittest discover -s support/plugins -v`

Expected: PASS.

```bash
git add support/plugins/host.py support/plugins/test_host.py
git commit -m "Bound uv network retries in plugin environments"
```

---

### Task 4: Version and document MDEditor 0.7.1

**Files:**
- Modify: `CMakeLists.txt`
- Modify: `apps/desktop/package.json`
- Modify: `apps/desktop/package-lock.json`
- Modify: `apps/desktop/src-tauri/Cargo.toml`
- Modify: `apps/desktop/src-tauri/Cargo.lock`
- Modify: `apps/desktop/src-tauri/tauri.conf.json`
- Modify: `CHANGELOG.md`

**Interfaces:**
- Consumes: the tested runtime changes from Tasks 1–3.
- Produces: seven synchronized `0.7.1` fields and English release notes.

- [ ] **Step 1: Bump all version fields to 0.7.1**

Update only the root project version, desktop package versions and the
`mdeditor-desktop` entry in `Cargo.lock`. Leave third-party package versions
unchanged.

- [ ] **Step 2: Add the changelog entry**

```markdown
## 0.7.1 — 2026-12-09

- Stream and verify plugin runtime downloads with bounded connection and total
  timeouts plus retries, so first-time setup survives slow or transient
  networks.
- Set explicit network timeout and retry limits for plugin dependency setup.
```

- [ ] **Step 3: Verify all version fields**

Run:

```bash
rg -n '0\\.7\\.[01]' CMakeLists.txt apps/desktop/package.json apps/desktop/package-lock.json apps/desktop/src-tauri/Cargo.toml apps/desktop/src-tauri/Cargo.lock apps/desktop/src-tauri/tauri.conf.json
```

Expected: only the mdeditor packages and root project show 0.7.1.

- [ ] **Step 4: Commit**

```bash
git add CMakeLists.txt apps/desktop/package.json apps/desktop/package-lock.json apps/desktop/src-tauri/Cargo.toml apps/desktop/src-tauri/Cargo.lock apps/desktop/src-tauri/tauri.conf.json CHANGELOG.md
git commit -m "Release MDEditor 0.7.1"
```

---

### Task 5: Run the complete local verification

**Files:** none.

**Interfaces:**
- Consumes: all source changes.
- Produces: evidence required before push.

- [ ] **Step 1: Run the required editor checks**

```bash
git status --short
git diff
cmake -S . -B build/release -DCMAKE_BUILD_TYPE=Release
cmake --build build/release --parallel
ctest --test-dir build/release --output-on-failure
cd apps/desktop
npx tsc --noEmit
npx vitest run
npm run build
cd src-tauri
cargo fmt --all -- --check
cargo test
```

Expected: every command succeeds.

- [ ] **Step 2: Build and install Paper PDF 0.2.0 against the new editor**

Use the editor's plugin Settings to install the locally built
`io.mdeditor.paper-pdf-0.2.0.zip`, enable it, preview a document, export a PDF,
and confirm the PDF opens with selectable text.

- [ ] **Step 3: Verify the final diff**

Run: `git status --short && git diff --check`

Expected: a clean worktree after the planned commits.

---

### Task 6: Publish and deliver the Windows portable package

**Files:** generated build output only.

**Interfaces:**
- Consumes: the clean tagged commit.
- Produces: GitHub Release v0.7.1 and a Desktop portable directory.

- [ ] **Step 1: Push main and the annotated tag**

```bash
SSL_CERT_FILE=/home/silva/documents/ca-bundle.pem git push origin main
git tag -a v0.7.1 -m "MDEditor 0.7.1"
SSL_CERT_FILE=/home/silva/documents/ca-bundle.pem git push origin v0.7.1
```

- [ ] **Step 2: Watch the four-platform release workflow**

```bash
SSL_CERT_FILE=/home/silva/documents/ca-bundle.pem gh run watch --repo SilvaNotics/mdeditor
SSL_CERT_FILE=/home/silva/documents/ca-bundle.pem gh release view v0.7.1 --repo SilvaNotics/mdeditor --json url,assets
```

Expected: a non-draft release with eight expected assets.

- [ ] **Step 3: Build the Windows portable package locally**

Use the repository's Windows build command from `AGENTS.md`, confirm the
embedded `dist` contains the current bundle, and assemble:

```text
C:\Users\<user>\Desktop\mdeditor-v0.7.1-windows-x86_64\
  mdeditor-desktop.exe
  .mdeditor-portable
  licenses\
```

The `licenses` directory contains MDEditor's license, `NOTICE.md`, every
third-party license, and generated `DEPENDENCIES.txt`.

- [ ] **Step 4: Verify the portable package**

Run the portable executable, confirm it creates `.mdeditor` beside the exe,
opens the editor, installs/uses Paper PDF 0.2.0, and exports a PDF.
