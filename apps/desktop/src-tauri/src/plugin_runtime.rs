//! Lazily provision the Desktop plugin host within the shared plugin data directory.
use sha2::{Digest, Sha256};
use std::{
    fs::{self, OpenOptions},
    io::{Read, Write},
    path::{Path, PathBuf},
    process::{Command, Output},
    time::Duration,
};

// Astral uv 0.13.9 wheels from PyPI. Extract only the executable after verifying the wheel.
const UV_ASSETS: &[(&str, &str, &str, &str)] = &[
    ("windows", "x86_64", "https://files.pythonhosted.org/packages/dd/ef/ceeabf3631117f7354787d9fb1ffe943899e59ed4b887a696ed547e47e76/uv-0.13.9-py3-none-win_amd64.whl", "6a44b2ed8111d2f60d2b92627c5dccda3f7ed7570b18ce115e569cd68c28246b"),
    ("windows", "aarch64", "https://files.pythonhosted.org/packages/da/d1/d97a5db1f27e077e4d6329223f6b3f719c02c97e4092043f13e628558d05/uv-0.13.9-py3-none-win_arm64.whl", "eeb92051c2123b9730c46b04cc843cfa4bc7d7b0aec56df431a2215ef4cb0273"),
    ("linux", "x86_64", "https://files.pythonhosted.org/packages/3d/aa/26d64642d808de4a652579ef950d7cd2d37f080a8babf9c67c6b75fc4c3f/uv-0.13.9-py3-none-manylinux_2_17_x86_64.manylinux2014_x86_64.whl", "d7f459fe4fd247d830351c75686d3996ace3c6f3f728eb0e85a30b7ada0cef19"),
    ("linux", "aarch64", "https://files.pythonhosted.org/packages/57/15/94b6cd62ac3ff6550288328e8035288875197cbc183f51554b266a69877b/uv-0.13.9-py3-none-manylinux_2_17_aarch64.manylinux2014_aarch64.musllinux_1_1_aarch64.whl", "5435c5ce14a56431208ca0996416d310f1598e8c2c8ba707688985a16bb82dbe"),
    ("macos", "x86_64", "https://files.pythonhosted.org/packages/1e/db/08e9ef4879bd667e6d7b4705e594e5bd3e4585f10fc63cb16b9fa2fac63e/uv-0.13.9-py3-none-macosx_10_12_x86_64.whl", "c16ed11e013557536b3e60065f1b912f6407bd6518e041b961e23ef9e6b4fbf5"),
    ("macos", "aarch64", "https://files.pythonhosted.org/packages/f3/a7/a8d7b074798c7fb3b26b37584b8fe2e29df2ccdc24ce7902caab2a53edbf/uv-0.13.9-py3-none-macosx_11_0_arm64.whl", "66c512266d633bef48384a1f53003f41f2a8e7b36fe6e7fbfd3e0fd52d96fa63"),
];
const UV_VERSION: &str = "0.13.9";
const UV_EXE: &str = if cfg!(windows) { "uv.exe" } else { "uv" };
const PYTHON: &str = "3.13";

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn discovers_python_after_portable_directory_moves() {
        let temp = tempfile::tempdir().unwrap();
        let old_root = temp.path().join("original/plugins");
        let dir = old_root.join(".runtime");
        let relative = Path::new("python/cpython-test").join(if cfg!(windows) {
            "python.exe"
        } else {
            "bin/python"
        });
        let python = dir.join(&relative);
        fs::create_dir_all(python.parent().unwrap()).unwrap();
        fs::write(&python, []).unwrap();
        fs::write(dir.join(UV_EXE), []).unwrap();
        fs::write(dir.join("python-path"), python.to_str().unwrap()).unwrap();
        assert_eq!(existing(&old_root), Some(python));
        let new_root = temp.path().join("moved/plugins");
        fs::create_dir_all(new_root.parent().unwrap()).unwrap();
        fs::rename(&old_root, &new_root).unwrap();
        assert_eq!(
            existing(&new_root),
            Some(new_root.join(".runtime").join(relative))
        );
    }
}

pub fn existing(root: &Path) -> Option<PathBuf> {
    let dir = root.join(".runtime");
    if !dir.join(UV_EXE).is_file() {
        return None;
    }
    let path = fs::read_to_string(dir.join("python-path")).ok()?;
    let path = PathBuf::from(path.trim_end_matches(['\r', '\n']));
    if path.starts_with(dir.join("python")) && path.is_file() {
        return Some(path);
    }
    // uv's managed layout is relative to .runtime/python. A portable copy can move
    // while its receipt still names the original directory.
    let components: Vec<_> = path.components().collect();
    let start = components
        .windows(2)
        .rposition(|pair| pair[0].as_os_str() == ".runtime" && pair[1].as_os_str() == "python")?;
    let relative: PathBuf = components[start + 1..].iter().collect();
    let relocated = dir.join(relative);
    relocated.is_file().then_some(relocated)
}

pub fn prepare(root: &Path) -> Result<PathBuf, String> {
    let provision = || -> Result<PathBuf, Box<dyn std::error::Error>> {
        if let Some(path) = existing(root) {
            return Ok(path);
        }
        let dir = root.join(".runtime");
        fs::create_dir_all(&dir)?;
        let lock = OpenOptions::new()
            .create(true)
            .truncate(false)
            .write(true)
            .open(dir.join("bootstrap.lock"))?;
        match lock.try_lock() {
            Ok(()) => (),
            Err(std::fs::TryLockError::WouldBlock) => {
                return Err("Plugin runtime setup is already running".into())
            }
            Err(std::fs::TryLockError::Error(error)) => return Err(error.into()),
        }
        if let Some(path) = existing(root) {
            return Ok(path);
        }
        let uv = dir.join(UV_EXE);
        if !uv.is_file() {
            download_uv(&uv)?;
        }
        uv_command(
            &uv,
            &dir,
            &["python", "install", PYTHON, "--no-bin", "--no-registry"],
        )?;
        let python = uv_command(
            &uv,
            &dir,
            &["python", "find", PYTHON, "--managed-python", "--no-project"],
        )?;
        let path =
            PathBuf::from(std::str::from_utf8(&python.stdout)?.trim_end_matches(['\r', '\n']));
        if !path.starts_with(dir.join("python")) || !path.is_file() {
            return Err("Could not locate the private Python interpreter".into());
        }
        let mut receipt = tempfile::NamedTempFile::new_in(&dir)?;
        receipt.write_all(python.stdout.as_slice())?;
        receipt.persist(dir.join("python-path"))?;
        Ok(path)
    };
    provision().map_err(|err| format!("environment-setup: {err}"))
}

fn uv_command(uv: &Path, dir: &Path, args: &[&str]) -> Result<Output, Box<dyn std::error::Error>> {
    let mut command = Command::new(uv);
    command
        .current_dir(dir)
        .args(["--no-config", "--system-certs", "--color", "never"]);
    for (key, _) in std::env::vars_os() {
        if key
            .to_string_lossy()
            .to_ascii_uppercase()
            .starts_with("UV_")
        {
            command.env_remove(key);
        }
    }
    command
        .env("UV_PYTHON_INSTALL_DIR", dir.join("python"))
        .env("UV_CACHE_DIR", dir.join("cache"))
        .env("UV_HTTP_TIMEOUT", "30")
        .env("UV_HTTP_RETRIES", "1")
        .args(args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let output = command.output()?;
    if !output.status.success() {
        let error = String::from_utf8_lossy(&output.stderr);
        return Err(error.trim().to_owned().into());
    }
    Ok(output)
}

fn download_uv(path: &Path) -> Result<(), Box<dyn std::error::Error>> {
    const MAX_WHEEL: usize = 24 * 1024 * 1024;
    let &(_, _, url, digest) = UV_ASSETS
        .iter()
        .find(|&&(os, arch, _, _)| os == std::env::consts::OS && arch == std::env::consts::ARCH)
        .ok_or("Automatic plugin setup is unavailable on this platform")?;
    let _ = rustls::crypto::ring::default_provider().install_default();
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(120))
        .build()?;
    let mut wheel = Vec::new();
    client
        .get(url)
        .send()?
        .error_for_status()?
        .take(MAX_WHEEL as u64 + 1)
        .read_to_end(&mut wheel)?;
    let actual: String = Sha256::digest(&wheel)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    if wheel.len() > MAX_WHEEL || actual != digest {
        return Err("The downloaded plugin installer did not pass verification".into());
    }
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(wheel))?;
    let mut entry = archive.by_name(&format!("uv-{UV_VERSION}.data/scripts/{UV_EXE}"))?;
    let mut file =
        tempfile::NamedTempFile::new_in(path.parent().ok_or("Missing runtime directory")?)?;
    std::io::copy(&mut entry, &mut file)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        file.as_file()
            .set_permissions(fs::Permissions::from_mode(0o755))?;
    }
    file.persist(path)?;
    Ok(())
}
