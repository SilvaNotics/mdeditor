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
}

#[derive(Serialize)]
pub struct ThemeFile {
    id: String,
    data: serde_json::Value,
}

#[derive(Serialize)]
pub struct ThemeSettings {
    theme: String,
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

    fn initialize(&self) -> Result<(PathBuf, PathBuf), String> {
        let themes = self.0.join("themes");
        fs::create_dir_all(&themes).map_err(|error| format!("{}: {error}", self.0.display()))?;
        let settings = self.0.join("settings.json");
        if !settings.try_exists().map_err(|e| e.to_string())? {
            self.select("system")?;
        }
        Ok((settings, themes))
    }

    pub fn select(&self, theme: &str) -> Result<(), String> {
        let settings = serde_json::to_string_pretty(&Settings {
            theme: theme.to_owned(),
        })
        .map_err(|e| e.to_string())?;
        core::write(&self.0.join("settings.json"), &(settings + "\n"))
    }

    pub fn themes(&self) -> Result<ThemeSettings, String> {
        let (settings, themes) = self.initialize()?;
        let settings = core::read(&settings)
            .and_then(|text| serde_json::from_str::<Settings>(&text).map_err(|e| e.to_string()));
        let mut errors = Vec::new();
        let theme = settings
            .map(|settings| settings.theme)
            .unwrap_or_else(|error| {
                errors.push(format!("settings.json: {error}"));
                "system".into()
            });
        let mut files = Vec::new();
        for entry in fs::read_dir(&themes).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            let filename = entry.file_name();
            let file = Path::new(&filename);
            let Some(name) = file.file_stem().and_then(|stem| stem.to_str()) else {
                continue;
            };
            if file.extension().is_none_or(|extension| extension != "json")
                || !entry.file_type().map_err(|e| e.to_string())?.is_file()
            {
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
        errors.sort();
        Ok(ThemeSettings {
            theme,
            directory: themes.to_string_lossy().into_owned(),
            files,
            errors,
        })
    }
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
        global.select("midnight").unwrap();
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
        let themes = portable.themes().unwrap();
        assert_eq!(themes.files[0].id, "user:theme");
        assert_eq!(themes.errors.len(), 1);
        assert_eq!(global.themes().unwrap().theme, "midnight");
        fs::remove_dir_all(base).unwrap();
    }
}
