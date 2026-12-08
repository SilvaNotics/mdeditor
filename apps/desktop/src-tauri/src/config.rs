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
#[serde(default, rename_all = "camelCase")]
pub struct EditorPreferences {
    pub font_family: String,
    pub font_size: u16,
    pub code_font_family: String,
    pub code_font_size: u16,
    pub line_number_font_family: String,
    pub line_number_font_size: u16,
    pub line_height: f64,
    pub line_width: u16,
    pub readable_width: bool,
    pub line_numbers: bool,
    pub active_line: bool,
    pub line_wrapping: bool,
    pub tab_size: u8,
    pub insert_spaces: bool,
    pub spellcheck: bool,
    pub auto_close_brackets: bool,
    pub default_mode: String,
    pub autosave: bool,
    pub autosave_delay: u16,
    pub restore_session: bool,
    pub show_status_bar: bool,
    pub show_toolbar: bool,
}

impl Default for EditorPreferences {
    fn default() -> Self {
        Self {
            font_family: "system".into(),
            font_size: 16,
            code_font_family: "mono".into(),
            code_font_size: 14,
            line_number_font_family: "code".into(),
            line_number_font_size: 12,
            line_height: 1.75,
            line_width: 720,
            readable_width: true,
            line_numbers: true,
            active_line: true,
            line_wrapping: true,
            tab_size: 2,
            insert_spaces: true,
            spellcheck: false,
            auto_close_brackets: true,
            default_mode: "live".into(),
            autosave: true,
            autosave_delay: 750,
            restore_session: true,
            show_status_bar: true,
            show_toolbar: true,
        }
    }
}

impl EditorPreferences {
    fn validate(&self) -> Result<(), String> {
        let code_font = |name: &str| {
            matches!(
                name,
                "mono" | "consolas" | "cascadia" | "jetbrains" | "fira" | "source-code"
            )
        };
        if !matches!(self.font_family.as_str(), "system" | "serif" | "mono")
            || !(12..=32).contains(&self.font_size)
            || !code_font(&self.code_font_family)
            || !(10..=32).contains(&self.code_font_size)
            || !(self.line_number_font_family == "code" || code_font(&self.line_number_font_family))
            || !(10..=32).contains(&self.line_number_font_size)
            || !(1.2..=2.4).contains(&self.line_height)
            || !(480..=1200).contains(&self.line_width)
            || !matches!(self.tab_size, 2 | 4 | 8)
            || !matches!(self.default_mode.as_str(), "live" | "source" | "reading")
            || !(250..=5000).contains(&self.autosave_delay)
        {
            return Err("Invalid editor preferences".into());
        }
        Ok(())
    }
}

#[derive(Deserialize, Serialize)]
#[serde(default)]
struct Settings {
    theme: String,
    language: String,
    /// The MinerU token used by PDF and Word import. Stored in plain text because this application
    /// has no keychain integration; it is only ever sent by the Rust side.
    #[serde(rename = "mineruKey")]
    mineru_key: String,
    #[serde(rename = "mineruEnabled")]
    mineru_enabled: bool,
    /// OCR language hint for MinerU (`auto`, `ch`, `en`, `japan`, …). `auto` lets the model
    /// decide; the settings page exposes the usual choices.
    #[serde(rename = "mineruLanguage")]
    mineru_language: String,
    editor: EditorPreferences,
}

fn default_language() -> String {
    "en".into()
}

fn default_mineru_language() -> String {
    MINERU_LANGUAGES[0].into()
}

/// The languages MinerU accepts for its OCR hint, in the order the settings page shows them.
/// `auto` sends no hint at all and lets the VLM read the document as it is.
pub const MINERU_LANGUAGES: [&str; 10] = [
    "auto",
    "ch",
    "en",
    "japan",
    "korean",
    "chinese_cht",
    "latin",
    "arabic",
    "cyrillic",
    "devanagari",
];

impl Default for Settings {
    fn default() -> Self {
        Self {
            theme: "system".into(),
            language: default_language(),
            mineru_key: String::new(),
            mineru_enabled: false,
            mineru_language: default_mineru_language(),
            editor: EditorPreferences::default(),
        }
    }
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
    #[serde(rename = "mineruKey")]
    mineru_key: String,
    #[serde(rename = "mineruEnabled")]
    mineru_enabled: bool,
    #[serde(rename = "mineruLanguage")]
    mineru_language: String,
    editor: EditorPreferences,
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

    pub fn plugins(&self) -> PathBuf {
        self.0.join("plugins")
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
            self.select("system", "en", "", false, "auto")?;
        }
        Ok((settings, themes))
    }

    pub fn select(
        &self,
        theme: &str,
        language: &str,
        mineru_key: &str,
        mineru_enabled: bool,
        mineru_language: &str,
    ) -> Result<(), String> {
        self.select_with_editor(
            theme,
            language,
            mineru_key,
            mineru_enabled,
            mineru_language,
            None,
        )
    }

    pub fn select_with_editor(
        &self,
        theme: &str,
        language: &str,
        mineru_key: &str,
        mineru_enabled: bool,
        mineru_language: &str,
        editor: Option<EditorPreferences>,
    ) -> Result<(), String> {
        if !matches!(language, "en" | "zh" | "ja" | "fr" | "de" | "ru")
            || !MINERU_LANGUAGES.contains(&mineru_language)
            || theme.is_empty()
            || theme.len() > 1024
        {
            return Err("Invalid preferences".into());
        }
        let mineru_key = mineru_key.trim();
        if mineru_key.len() > 4096 || mineru_key.chars().any(char::is_control) {
            return Err("The MinerU API key is not valid".into());
        }
        if mineru_enabled && mineru_key.is_empty() {
            return Err("Enter a MinerU API key before enabling import".into());
        }
        let editor = match editor {
            Some(editor) => editor,
            None => {
                let path = self.0.join("settings.json");
                if path.try_exists().map_err(|e| e.to_string())? {
                    self.read_settings(&path)?.editor
                } else {
                    EditorPreferences::default()
                }
            }
        };
        editor.validate()?;
        let settings = serde_json::to_string_pretty(&Settings {
            theme: theme.to_owned(),
            language: language.to_owned(),
            mineru_key: mineru_key.to_owned(),
            mineru_enabled,
            mineru_language: mineru_language.to_owned(),
            editor,
        })
        .map_err(|e| e.to_string())?;
        let path = self.0.join("settings.json");
        core::write(&path, &(settings + "\n"))?;
        // The file holds an API token. It is readable by this account only where the platform has
        // POSIX permissions; Windows inherits the per-user ACL of the profile directory.
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&path, fs::Permissions::from_mode(0o600))
                .map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    fn read_settings(&self, path: &Path) -> Result<Settings, String> {
        let text = core::read(path)?;
        let settings: Settings =
            serde_json::from_str(text.strip_prefix('\u{feff}').unwrap_or(&text))
                .map_err(|e| e.to_string())?;
        settings.editor.validate()?;
        Ok(settings)
    }

    /// The import token, whether import is enabled, and the OCR language hint.
    pub fn mineru(&self) -> Result<(String, bool, String), String> {
        let (settings, _) = self.initialize()?;
        let settings = self.read_settings(&settings)?;
        Ok((
            settings.mineru_key,
            settings.mineru_enabled,
            settings.mineru_language,
        ))
    }

    pub fn themes(&self) -> Result<ThemeSettings, String> {
        let (settings, themes) = self.initialize()?;
        let settings = self.read_settings(&settings);
        let mut errors = Vec::new();
        let mut preferences = settings.unwrap_or_else(|error| {
            errors.push(format!("settings.json: {error}"));
            Settings::default()
        });
        if preferences.theme.starts_with("obsidian:") {
            preferences.theme = "system".into();
            errors.push(
                "Obsidian CSS themes are no longer supported; the system theme is now selected."
                    .into(),
            );
        }
        let mut files = Vec::new();
        for entry in fs::read_dir(&themes).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            let filename = entry.file_name();
            let file = Path::new(&filename);
            let kind = entry.file_type().map_err(|e| e.to_string())?;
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
                serde_json::from_str(text.strip_prefix('\u{feff}').unwrap_or(&text))
                    .map_err(|e| e.to_string())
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
            theme: preferences.theme,
            language: preferences.language,
            mineru_key: preferences.mineru_key,
            mineru_enabled: preferences.mineru_enabled,
            mineru_language: preferences.mineru_language,
            editor: preferences.editor,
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
    fn code_typography_survives_settings_save_independently_of_body_typography() {
        let base = std::env::temp_dir().join(format!("mdeditor-code-font-{}", std::process::id()));
        let config = Config::global(&base);
        config.themes().unwrap();
        let editor = serde_json::from_value(serde_json::json!({
            "fontFamily": "serif", "fontSize": 24,
            "codeFontFamily": "consolas", "codeFontSize": 18,
            "lineNumberFontFamily": "cascadia", "lineNumberFontSize": 12
        }))
        .unwrap();
        config
            .select_with_editor("system", "zh", "", false, "auto", Some(editor))
            .unwrap();
        let saved = serde_json::to_value(config.themes().unwrap()).unwrap();
        assert_eq!(saved["editor"]["fontFamily"], "serif");
        assert_eq!(saved["editor"]["fontSize"], 24);
        assert_eq!(saved["editor"]["codeFontFamily"], "consolas");
        assert_eq!(saved["editor"]["codeFontSize"], 18);
        assert_eq!(saved["editor"]["lineNumberFontFamily"], "cascadia");
        assert_eq!(saved["editor"]["lineNumberFontSize"], 12);
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn initializes_global_and_portable_settings_without_overwriting_preferences() {
        let base = std::env::temp_dir().join(format!("mdeditor-config-{}", std::process::id()));
        fs::create_dir_all(&base).unwrap();
        let executable = base.join("MDEditor.app/Contents/MacOS/mdeditor-desktop");
        let global = locate(Ok(executable.clone()), || Ok(base.join("home"))).unwrap();
        assert_eq!(global.themes().unwrap().theme, "system");
        global.select("midnight", "de", "", false, "ch").unwrap();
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
        assert!(serde_json::to_value(&themes)
            .unwrap()
            .get("obsidian")
            .is_none());
        assert_eq!(themes.language, "en");
        assert_eq!(global.themes().unwrap().language, "de");
        assert_eq!(themes.files[0].id, "user:theme");
        assert_eq!(themes.errors.len(), 1);
        assert_eq!(global.themes().unwrap().theme, "midnight");
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn reads_utf8_bom_settings_and_native_theme_files() {
        let base = std::env::temp_dir().join(format!("mdeditor-bom-{}", std::process::id()));
        let config = Config::global(&base);
        let themes = base.join(".mdeditor/themes");
        fs::create_dir_all(&themes).unwrap();
        fs::write(
            base.join(".mdeditor/settings.json"),
            "\u{feff}{\"theme\":\"paper\",\"language\":\"zh\",\"mineruKey\":\"preserved\",\"editor\":{\"fontSize\":22}}",
        ).unwrap();
        fs::write(
            themes.join("bom.json"),
            "\u{feff}{\"name\":\"BOM theme\",\"appearance\":\"dark\",\"colors\":{\"accent\":\"#aabbcc\"}}",
        ).unwrap();
        let loaded = config.themes().unwrap();
        assert!(loaded.errors.is_empty(), "{:?}", loaded.errors);
        assert_eq!(loaded.theme, "paper");
        assert_eq!(loaded.language, "zh");
        assert_eq!(loaded.editor.font_size, 22);
        assert_eq!(loaded.files.len(), 1);
        let (key, enabled, language) = config.mineru().unwrap();
        assert_eq!(key, "preserved");
        config
            .select("nord", "zh", &key, enabled, &language)
            .unwrap();
        let saved = config.themes().unwrap();
        assert_eq!(saved.theme, "nord");
        assert_eq!(saved.editor.font_size, 22);
        assert_eq!(saved.mineru_key, "preserved");
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn loads_and_saves_settings_without_a_theme() {
        let base = tempfile::tempdir().unwrap();
        let config = Config::portable(base.path().to_path_buf());
        let settings = base.path().join("settings.json");
        fs::write(&settings, r#"{"language":"zh"}"#).unwrap();

        let loaded = config.themes().unwrap();
        assert!(loaded.errors.is_empty(), "{:?}", loaded.errors);
        assert_eq!(loaded.theme, "system");
        assert_eq!(loaded.language, "zh");
        assert_eq!(
            loaded.editor.font_size,
            EditorPreferences::default().font_size
        );
        assert_eq!(
            fs::read_to_string(&settings).unwrap(),
            r#"{"language":"zh"}"#
        );

        config.select("system", "zh", "", false, "auto").unwrap();
        let saved = config.themes().unwrap();
        assert!(saved.errors.is_empty());
        assert_eq!(saved.theme, "system");
        assert_eq!(saved.language, "zh");

        fs::write(&settings, r#"{"language": "zh"#).unwrap();
        assert_eq!(config.themes().unwrap().errors.len(), 1);
        assert!(config.select("system", "zh", "", false, "auto").is_err());
    }

    #[test]
    fn reads_old_settings_and_requires_a_key_to_enable_import() {
        let base = std::env::temp_dir().join(format!("mdeditor-settings-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let config = Config::global(&base);
        fs::create_dir_all(base.join(".mdeditor")).unwrap();
        fs::write(
            base.join(".mdeditor/settings.json"),
            r#"{"theme":"system","language":"zh"}"#,
        )
        .unwrap();
        let themes = config.themes().unwrap();
        assert_eq!(themes.language, "zh");
        assert_eq!(themes.mineru_key, "");
        assert!(!themes.mineru_enabled);
        assert_eq!(themes.mineru_language, "auto");
        assert_eq!(
            serde_json::to_value(&themes).unwrap()["editor"],
            serde_json::json!({
                "fontFamily": "system", "fontSize": 16, "lineHeight": 1.75,
                "codeFontFamily": "mono", "codeFontSize": 14,
                "lineNumberFontFamily": "code", "lineNumberFontSize": 12,
                "lineWidth": 720, "readableWidth": true, "lineNumbers": true,
                "activeLine": true, "lineWrapping": true, "tabSize": 2,
                "insertSpaces": true, "spellcheck": false, "autoCloseBrackets": true,
                "defaultMode": "live", "autosave": true, "autosaveDelay": 750,
                "restoreSession": true, "showStatusBar": true, "showToolbar": true
            })
        );

        assert!(config.select("system", "zh", "", true, "ch").is_err());
        assert!(config
            .select("system", "zh", "secret", false, "klingon")
            .is_err());
        config
            .select("system", "zh", "  secret-token  ", true, "en")
            .unwrap();
        let themes = config.themes().unwrap();
        assert_eq!(themes.mineru_key, "secret-token");
        assert!(themes.mineru_enabled);
        assert_eq!(themes.mineru_language, "en");
        let text = fs::read_to_string(base.join(".mdeditor/settings.json")).unwrap();
        assert!(text.contains("\"mineruKey\": \"secret-token\""));
        assert!(text.contains("\"mineruEnabled\": true"));
        assert!(text.contains("\"mineruLanguage\": \"en\""));
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn legacy_theme_changes_preserve_editor_preferences() {
        let base = std::env::temp_dir().join(format!("mdeditor-editor-{}", std::process::id()));
        let config = Config::global(&base);
        fs::create_dir_all(base.join(".mdeditor")).unwrap();
        fs::write(
            base.join(".mdeditor/settings.json"),
            r#"{"theme":"system","editor":{"fontFamily":"serif","fontSize":22,"lineHeight":2.0,"lineWidth":900,"lineNumbers":false,"defaultMode":"source","autosave":false,"showToolbar":false}}"#,
        )
        .unwrap();
        config.select("midnight", "fr", "", false, "auto").unwrap();
        let settings = serde_json::to_value(config.themes().unwrap()).unwrap();
        assert_eq!(settings["theme"], "midnight");
        assert_eq!(settings["editor"]["fontFamily"], "serif");
        assert_eq!(settings["editor"]["fontSize"], 22);
        assert_eq!(settings["editor"]["lineNumbers"], false);
        assert_eq!(settings["editor"]["defaultMode"], "source");
        assert_eq!(settings["editor"]["autosave"], false);
        assert_eq!(settings["editor"]["showToolbar"], false);
        assert_eq!(settings["editor"]["tabSize"], 2);
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn invalid_editor_values_report_settings_errors() {
        let base =
            std::env::temp_dir().join(format!("mdeditor-invalid-editor-{}", std::process::id()));
        let config = Config::global(&base);
        fs::create_dir_all(base.join(".mdeditor")).unwrap();
        for editor in [
            serde_json::json!({"fontSize": 11}),
            serde_json::json!({"fontSize": 33}),
            serde_json::json!({"fontFamily": "unavailable"}),
            serde_json::json!({"codeFontFamily": "unavailable"}),
            serde_json::json!({"codeFontSize": 9}),
            serde_json::json!({"codeFontSize": 33}),
            serde_json::json!({"lineNumberFontFamily": "unavailable"}),
            serde_json::json!({"lineNumberFontSize": 9}),
            serde_json::json!({"lineNumberFontSize": 33}),
            serde_json::json!({"lineHeight": 1.1}),
            serde_json::json!({"lineHeight": 2.5}),
            serde_json::json!({"lineWidth": 479}),
            serde_json::json!({"lineWidth": 1201}),
            serde_json::json!({"tabSize": 3}),
            serde_json::json!({"defaultMode": "edit"}),
            serde_json::json!({"autosaveDelay": 249}),
            serde_json::json!({"autosaveDelay": 5001}),
        ] {
            fs::write(
                base.join(".mdeditor/settings.json"),
                serde_json::to_string(&serde_json::json!({"theme": "system", "editor": editor}))
                    .unwrap(),
            )
            .unwrap();
            let settings = config.themes().unwrap();
            assert_eq!(settings.errors.len(), 1, "accepted {editor}");
            assert!(settings.errors[0].starts_with("settings.json:"));
        }
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn saves_editor_preferences_and_rejects_invalid_changes_without_overwriting() {
        let base =
            std::env::temp_dir().join(format!("mdeditor-save-editor-{}", std::process::id()));
        let config = Config::global(&base);
        config.themes().unwrap();
        config
            .select_with_editor(
                "midnight",
                "ja",
                "token",
                true,
                "japan",
                Some(EditorPreferences {
                    font_family: "mono".into(),
                    font_size: 32,
                    line_height: 2.4,
                    line_width: 1200,
                    tab_size: 8,
                    autosave_delay: 5000,
                    default_mode: "reading".into(),
                    spellcheck: true,
                    ..EditorPreferences::default()
                }),
            )
            .unwrap();
        let settings = serde_json::to_value(config.themes().unwrap()).unwrap();
        assert_eq!(settings["editor"]["fontFamily"], "mono");
        assert_eq!(settings["editor"]["fontSize"], 32);
        assert_eq!(settings["editor"]["lineHeight"], 2.4);
        assert_eq!(settings["editor"]["lineWidth"], 1200);
        assert_eq!(settings["editor"]["tabSize"], 8);
        assert_eq!(settings["editor"]["autosaveDelay"], 5000);
        assert_eq!(settings["editor"]["defaultMode"], "reading");
        assert_eq!(settings["editor"]["spellcheck"], true);
        assert_eq!(
            config.mineru().unwrap(),
            ("token".into(), true, "japan".into())
        );
        let path = base.join(".mdeditor/settings.json");
        let saved = fs::read(&path).unwrap();
        assert!(config
            .select_with_editor(
                "system",
                "en",
                "",
                false,
                "auto",
                Some(EditorPreferences {
                    font_size: 0,
                    ..EditorPreferences::default()
                }),
            )
            .is_err());
        assert_eq!(fs::read(&path).unwrap(), saved);
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn replaced_obsidian_selection_uses_system_and_reports_migration() {
        let base = std::env::temp_dir().join(format!("mdeditor-old-theme-{}", std::process::id()));
        let config = Config::global(&base);
        fs::create_dir_all(base.join(".mdeditor")).unwrap();
        fs::write(
            base.join(".mdeditor/settings.json"),
            r#"{"theme":"obsidian:Old theme"}"#,
        )
        .unwrap();
        let settings = config.themes().unwrap();
        assert_eq!(settings.theme, "system");
        assert_eq!(settings.errors.len(), 1);
        assert!(settings.errors[0].contains("Obsidian"));
        fs::remove_dir_all(base).unwrap();
    }
}
