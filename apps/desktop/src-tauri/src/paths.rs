//! Where the desktop app keeps its files (PRD §12).

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

/// The start of the name of each headless run's profile folder in the system's temporary folder.
pub const HEADLESS_PREFIX: &str = "alarmony-headless-";
/// A profile younger than this may belong to a run that is still going.
const STALE: Duration = Duration::from_secs(60 * 60);

/// The environment variables the app reads, gathered once so tests can pass their own.
pub type Env = HashMap<String, String>;

/// `--headless` or ALARMONY_HEADLESS=1, for automated checks: nothing is ever shown, heard or asked.
pub fn is_headless(args: &[String], env: &Env) -> bool {
    args.iter().any(|a| a == "--headless") || env.get("ALARMONY_HEADLESS").is_some_and(|v| v == "1")
}

#[derive(Debug, PartialEq)]
pub struct DataPaths {
    /// The app's own small files: the window's place, the chosen folder, the questions not to ask again.
    pub data: PathBuf,
    /// True for a check's own data folder.
    pub overridden: bool,
    /// The folder `clock.json` is in, for a check: nobody is asked.
    pub fixed_folder: Option<PathBuf>,
}

/// The path in an environment variable, if it holds one.
pub fn named(env: &Env, name: &str) -> Option<PathBuf> {
    let path = env.get(name).filter(|path| !path.is_empty())?;
    Some(std::path::absolute(path).unwrap_or_else(|_| PathBuf::from(path)))
}

/// Where everything is. ALARMONY_USER_DATA moves the app's files to another folder, and the clock with them unless
/// ALARMONY_FOLDER says otherwise; a headless run without it gets a fresh one from `make_temp`. So a check never
/// touches the owner's files. `config` is the system's folder for app settings: `Alarmony` inside it is where the
/// Electron versions kept theirs, and where the command line looks.
pub fn data_paths(
    env: &Env,
    headless: bool,
    config: &Path,
    make_temp: impl FnOnce() -> PathBuf,
) -> DataPaths {
    let own = named(env, "ALARMONY_USER_DATA").or_else(|| headless.then(make_temp));
    let fixed_folder =
        named(env, "ALARMONY_FOLDER").or_else(|| own.as_ref().map(|data| data.join("Alarmony")));
    DataPaths {
        overridden: own.is_some(),
        data: own.unwrap_or_else(|| config.join("Alarmony")),
        fixed_folder,
    }
}

/// The folder the default Alarmony folder goes in, and its name for the first-start question (PRD §3.7).
#[derive(Clone, Debug, PartialEq)]
pub struct DefaultParent {
    pub folder: PathBuf,
    pub label: &'static str,
}

/// The root of iCloud Drive on a Mac that has it turned on (shown in Finder as iCloud Drive), otherwise Documents.
pub fn default_parent(
    mac: bool,
    home: &Path,
    documents: PathBuf,
    exists: impl Fn(&Path) -> bool,
) -> DefaultParent {
    let icloud = home.join("Library").join("Mobile Documents").join("com~apple~CloudDocs");
    if mac && exists(&icloud) {
        return DefaultParent { folder: icloud, label: "iCloud Drive" };
    }
    DefaultParent { folder: documents, label: "Documents" }
}

/// Removes earlier headless runs' profiles from `temp`: folders named for them that are over an hour old.
pub fn remove_stale_profiles(temp: &Path, now: SystemTime) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(temp) else { return Vec::new() };
    entries
        .flatten()
        .filter(|e| e.file_name().to_string_lossy().starts_with(HEADLESS_PREFIX))
        .filter(|e| {
            e.metadata().is_ok_and(|m| {
                m.is_dir() && m.modified().is_ok_and(|t| now.duration_since(t).is_ok_and(|age| age > STALE))
            })
        })
        .map(|e| e.path())
        .filter(|folder| std::fs::remove_dir_all(folder).is_ok())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn env(pairs: &[(&str, &str)]) -> Env {
        pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()
    }

    #[test]
    fn headless_comes_from_the_flag_or_the_variable() {
        assert!(is_headless(&["alarmony".into(), "--headless".into()], &env(&[])));
        assert!(is_headless(&[], &env(&[("ALARMONY_HEADLESS", "1")])));
        assert!(!is_headless(&["alarmony".into()], &env(&[("ALARMONY_HEADLESS", "0")])));
    }

    #[test]
    fn a_check_never_uses_the_owners_files() {
        let paths = |vars, headless| {
            data_paths(&env(vars), headless, Path::new("/config"), || PathBuf::from("/temp/run"))
        };
        let own = paths(&[], false);
        assert_eq!(own, DataPaths { data: "/config/Alarmony".into(), overridden: false, fixed_folder: None });
        let check = DataPaths {
            data: "/temp/run".into(),
            overridden: true,
            fixed_folder: Some("/temp/run/Alarmony".into()),
        };
        assert_eq!(paths(&[], true), check);
        // Absolute paths on every system: on Windows "/profile" has no drive and would gain the current one.
        let (profile, clock) = (std::env::temp_dir().join("profile"), std::env::temp_dir().join("clock"));
        let given = paths(
            &[
                ("ALARMONY_USER_DATA", profile.to_str().unwrap()),
                ("ALARMONY_FOLDER", clock.to_str().unwrap()),
            ],
            false,
        );
        assert_eq!((given.data.as_path(), given.overridden), (profile.as_path(), true));
        assert_eq!(given.fixed_folder, Some(clock));
    }

    #[test]
    fn the_default_folder_is_in_icloud_drive_on_a_mac_that_has_it() {
        let (home, docs) = (Path::new("/home"), PathBuf::from("/home/Documents"));
        let documents = DefaultParent { folder: docs.clone(), label: "Documents" };
        let icloud = default_parent(true, home, docs.clone(), |_| true);
        assert_eq!(icloud.label, "iCloud Drive");
        assert!(icloud.folder.ends_with("Library/Mobile Documents/com~apple~CloudDocs"));
        assert_eq!(default_parent(true, home, docs.clone(), |_| false), documents);
        assert_eq!(default_parent(false, home, docs, |_| true), documents);
    }

    #[test]
    fn only_old_headless_profiles_are_removed() {
        let temp = crate::testing::temp_dir();
        let old = temp.path().join("alarmony-headless-1");
        std::fs::create_dir(&old).unwrap();
        std::fs::create_dir(temp.path().join("other")).unwrap();
        assert!(remove_stale_profiles(temp.path(), SystemTime::now()).is_empty());
        let later = SystemTime::now() + STALE * 2;
        assert_eq!(remove_stale_profiles(temp.path(), later), [old]);
        assert!(temp.path().join("other").exists());
    }
}
