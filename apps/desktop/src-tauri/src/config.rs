use crate::core;
use serde::{Deserialize, Serialize};
use std::{
    fs, io,
    path::{Path, PathBuf},
};

pub const PORTABLE_MARKER: &str = ".mdeditor-portable";
const CONFIG_DIR: &str = ".mdeditor";

pub fn portable_config(executable: &Path) -> Option<PathBuf> {
    let directory = executable.parent()?;
    let directory =
        if let Some(contents) = directory.parent().filter(|_| directory.ends_with("MacOS")) {
            let bundle = contents.parent()?;
            if contents.ends_with("Contents")
                && bundle
                    .extension()
                    .is_some_and(|extension| extension == "app")
            {
                bundle.parent()?
            } else {
                directory
            }
        } else {
            directory
        };
    directory
        .join(PORTABLE_MARKER)
        .is_file()
        .then(|| directory.join(CONFIG_DIR))
}

#[derive(Deserialize, Serialize)]
struct Settings {
    theme: String,
    #[serde(default = "default_language")]
    language: String,
}

fn default_language() -> String {
    "en".into()
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            theme: "system".into(),
            language: default_language(),
        }
    }
}

#[derive(Deserialize, Serialize)]
struct ObsidianManifest {
    name: String,
}

#[derive(Serialize)]
struct ObsidianTheme {
    id: String,
    name: String,
    css: String,
}

#[derive(Serialize)]
pub struct ThemeFile {
    id: String,
    data: serde_json::Value,
}

#[derive(Serialize)]
pub struct ThemeSettings {
    theme: String,
    language: String,
    obsidian: Vec<ObsidianTheme>,
    directory: String,
    files: Vec<ThemeFile>,
    errors: Vec<String>,
}

pub struct Config(PathBuf);

impl Config {
    pub fn global(home: &Path) -> Self {
        Self(home.join(CONFIG_DIR))
    }

    pub fn portable(path: PathBuf) -> Self {
        Self(path)
    }

    fn session_path(&self) -> PathBuf {
        self.0.join("session.json")
    }

    /// The session the editor had when it last closed, or `None` on a first run. This lives in its
    /// own file so tab, fold and window changes never rewrite the user's preferences.
    pub fn session(&self) -> Result<Option<String>, String> {
        let path = self.session_path();
        if !path.try_exists().map_err(|e| e.to_string())? {
            return Ok(None);
        }
        core::session_read(&path).map(Some)
    }

    pub fn save_session(&self, json: &str) -> Result<(), String> {
        fs::create_dir_all(&self.0).map_err(|e| e.to_string())?;
        core::session_write(&self.session_path(), json)
    }

    fn initialize(&self) -> Result<(PathBuf, PathBuf), String> {
        let themes = self.0.join("themes");
        fs::create_dir_all(&themes).map_err(|error| format!("{}: {error}", self.0.display()))?;
        let settings = self.0.join("settings.json");
        if !settings.try_exists().map_err(|e| e.to_string())? {
            self.select("system", "en")?;
        }
        Ok((settings, themes))
    }

    pub fn select(&self, theme: &str, language: &str) -> Result<(), String> {
        if !matches!(language, "en" | "zh" | "ja" | "fr" | "de" | "ru")
            || theme.is_empty()
            || theme.len() > 1024
        {
            return Err("Invalid preferences".into());
        }
        let settings = serde_json::to_string_pretty(&Settings {
            theme: theme.to_owned(),
            language: language.to_owned(),
        })
        .map_err(|e| e.to_string())?;
        core::write(&self.0.join("settings.json"), &(settings + "\n"))
    }

    pub fn themes(&self) -> Result<ThemeSettings, String> {
        let (settings, themes) = self.initialize()?;
        let settings = core::read(&settings)
            .and_then(|text| serde_json::from_str::<Settings>(&text).map_err(|e| e.to_string()));
        let mut errors = Vec::new();
        let preferences = settings.unwrap_or_else(|error| {
            errors.push(format!("settings.json: {error}"));
            Settings::default()
        });
        let mut files = Vec::new();
        let mut obsidian = Vec::new();
        for entry in fs::read_dir(&themes).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            let filename = entry.file_name();
            let file = Path::new(&filename);
            let kind = entry.file_type().map_err(|e| e.to_string())?;
            if kind.is_dir() {
                if let Some(name) = filename.to_str() {
                    match read_obsidian(name, &entry.path()) {
                        Ok(Some(theme)) => obsidian.push(theme),
                        Ok(None) => {}
                        Err(error) => errors.push(format!("{name}: {error}")),
                    }
                }
                continue;
            }
            let Some(name) = file.file_stem().and_then(|stem| stem.to_str()) else {
                continue;
            };
            if file.extension().is_none_or(|extension| extension != "json") || !kind.is_file() {
                continue;
            }
            let data = (|| {
                if entry.metadata().map_err(|e| e.to_string())?.len() > 32_768 {
                    return Err("Theme file exceeds 32 KiB".into());
                }
                let text = fs::read_to_string(entry.path()).map_err(|e| e.to_string())?;
                serde_json::from_str(&text).map_err(|e| e.to_string())
            })();
            match data {
                Ok(data) => files.push(ThemeFile {
                    id: format!("user:{name}"),
                    data,
                }),
                Err(error) => errors.push(format!("{name}.json: {error}")),
            }
        }
        files.sort_by(|left, right| left.id.cmp(&right.id));
        obsidian.sort_by(|left, right| left.id.cmp(&right.id));
        errors.sort();
        Ok(ThemeSettings {
            theme: preferences.theme,
            language: preferences.language,
            obsidian,
            directory: themes.to_string_lossy().into_owned(),
            files,
            errors,
        })
    }
}

fn read_obsidian(folder: &str, directory: &Path) -> Result<Option<ObsidianTheme>, String> {
    let manifest = directory.join("manifest.json");
    let css = directory.join("theme.css");
    if !manifest.is_file() && !css.is_file() {
        return Ok(None);
    }
    fn read(path: &Path, limit: u64) -> Result<String, String> {
        let metadata =
            fs::symlink_metadata(path).map_err(|e| format!("{}: {e}", path.display()))?;
        if !metadata.is_file() || metadata.len() > limit {
            return Err(format!("Invalid theme file: {}", path.display()));
        }
        fs::read_to_string(path).map_err(|e| e.to_string())
    }
    let info: ObsidianManifest =
        serde_json::from_str(&read(&manifest, 32_768)?).map_err(|e| e.to_string())?;
    if info.name.trim().is_empty() {
        return Err("Missing theme name".into());
    }
    Ok(Some(ObsidianTheme {
        id: format!("obsidian:{folder}"),
        name: info.name,
        css: read(&css, 2_097_152)?,
    }))
}

pub fn locate(
    executable: io::Result<PathBuf>,
    home: impl FnOnce() -> Result<PathBuf, String>,
) -> Result<Config, String> {
    if let Some(portable) = portable_config(&executable.map_err(|e| e.to_string())?) {
        return Ok(Config::portable(portable));
    }
    home().map(|home| Config::global(&home))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn initializes_global_and_portable_settings_without_overwriting_preferences() {
        let base = std::env::temp_dir().join(format!("mdeditor-config-{}", std::process::id()));
        fs::create_dir_all(&base).unwrap();
        let executable = base.join("MDEditor.app/Contents/MacOS/mdeditor-desktop");
        let global = locate(Ok(executable.clone()), || Ok(base.join("home"))).unwrap();
        assert_eq!(global.themes().unwrap().theme, "system");
        global.select("midnight", "de").unwrap();
        assert_eq!(global.themes().unwrap().theme, "midnight");
        fs::write(base.join(PORTABLE_MARKER), "").unwrap();
        let portable = locate(Ok(executable), || {
            panic!("portable config should not need a home")
        })
        .unwrap();
        assert_eq!(portable.themes().unwrap().theme, "system");
        fs::write(
            base.join(".mdeditor/themes/theme.json"),
            r##"{"name":"My theme","colors":{"accent":"#113355"}}"##,
        )
        .unwrap();
        fs::write(base.join(".mdeditor/themes/broken.json"), "invalid").unwrap();
        let imported = base.join(".mdeditor/themes/First Theme");
        fs::create_dir(&imported).unwrap();
        fs::write(
            imported.join("manifest.json"),
            r#"{"name":"First Theme","version":"1.0.0"}"#,
        )
        .unwrap();
        fs::write(
            imported.join("theme.css"),
            ".theme-light { --text-normal: black; }",
        )
        .unwrap();
        let themes = portable.themes().unwrap();
        assert_eq!(themes.obsidian[0].id, "obsidian:First Theme");
        assert_eq!(themes.language, "en");
        assert_eq!(global.themes().unwrap().language, "de");
        assert_eq!(themes.files[0].id, "user:theme");
        assert_eq!(themes.errors.len(), 1);
        assert_eq!(global.themes().unwrap().theme, "midnight");
        fs::remove_dir_all(base).unwrap();
    }
}
