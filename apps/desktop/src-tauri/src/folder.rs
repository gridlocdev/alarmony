//! The folder `clock.json` is in (PRD §3.7): chosen at the first start, remembered in `folder.json`, where the
//! `alarmony` command finds it too, and changed by Open Folder….

use serde_json::{Value, json};
use std::io;
use std::path::{Path, PathBuf};
use tauri::AppHandle;

use crate::data_file::write_json;
use crate::dialogs::{self, Answer, Question};
use crate::paths::{DataPaths, DefaultParent};

/// The file's name in the app's data folder.
pub const FILE: &str = "folder.json";

/// The folder `folder.json` names, or None when it doesn't name one.
pub fn parse(raw: &Value) -> Option<PathBuf> {
    raw["folder"].as_str().map(PathBuf::from).filter(|folder| folder.is_absolute())
}

pub fn remember(file: &Path, folder: &Path) -> io::Result<()> {
    write_json(file, &json!({ "folder": folder }))
}

/// Where `clock.json` is at start: a folder to use, or the question to ask first.
#[derive(Debug, PartialEq)]
pub enum Start {
    Use(PathBuf),
    Ask { gone: Option<PathBuf> },
}

/// A folder set for a check is used as it is. Otherwise the folder remembered, while it is still there. A first start
/// asks; so does a remembered folder that is gone, naming it, and nothing is made in its place.
pub fn start(paths: &DataPaths, remembered: Option<PathBuf>, exists: impl Fn(&Path) -> bool) -> Start {
    if let Some(folder) = &paths.fixed_folder {
        return Start::Use(folder.clone());
    }
    match remembered {
        Some(folder) if exists(&folder) => Start::Use(folder),
        gone => Start::Ask { gone },
    }
}

fn question(gone: Option<&Path>, parent: &DefaultParent) -> Question {
    Question {
        warning: gone.is_some(),
        message: gone.map_or("Where should Alarmony keep its clock?".into(), |folder| {
            format!("The folder “{}” isn’t there any more.", folder.display())
        }),
        detail: if gone.is_some() {
            "Choose where to keep clock.json now. Nothing is made in place of the missing folder.".into()
        } else {
            "Your clocks, alarms and timers are kept in clock.json in one folder. A synced folder shares them with your other computers.".into()
        },
        buttons: vec![format!("Use {}/Alarmony", parent.label), "Choose Folder…".into(), "Quit".into()],
        cancel: 2,
        checkbox: None,
    }
}

/// Asks where to keep the clock until there is an answer, and passes it on: None to quit. The suggested folder is made
/// only when chosen; a folder that is gone is never made again.
pub fn ask(
    app: &AppHandle,
    gone: Option<PathBuf>,
    parent: DefaultParent,
    done: impl FnOnce(&AppHandle, Option<PathBuf>) + Send + 'static,
) {
    let asked = question(gone.as_deref(), &parent);
    dialogs::ask(app, asked, move |app, Answer { button, .. }| match button {
        0 => {
            let folder = parent.folder.join("Alarmony");
            match std::fs::create_dir_all(&folder) {
                Ok(()) => done(app, Some(folder)),
                Err(e) => {
                    eprintln!("Could not make {}: {e}", folder.display());
                    ask(app, gone, parent, done);
                }
            }
        }
        1 => {
            dialogs::pick_folder(app, "Choose Folder", "Use Folder", None, move |app, chosen| match chosen {
                Some(folder) => done(app, Some(folder)),
                None => ask(app, gone, parent, done),
            })
        }
        _ => done(app, None),
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn paths(fixed: Option<&str>) -> DataPaths {
        DataPaths { data: "/data".into(), overridden: false, fixed_folder: fixed.map(Into::into) }
    }

    #[test]
    fn a_checks_folder_is_used_without_asking() {
        let start = start(&paths(Some("/check")), Some("/remembered".into()), |_| true);
        assert_eq!(start, Start::Use("/check".into()));
    }

    #[test]
    fn the_remembered_folder_is_used_while_it_is_there() {
        assert_eq!(start(&paths(None), Some("/r".into()), |_| true), Start::Use("/r".into()));
        let gone = Start::Ask { gone: Some("/r".into()) };
        assert_eq!(start(&paths(None), Some("/r".into()), |_| false), gone);
        assert_eq!(start(&paths(None), None, |_| true), Start::Ask { gone: None });
    }

    #[test]
    fn the_file_is_the_one_the_command_line_reads() {
        let temp = crate::testing::temp_dir();
        let file = temp.path().join("data").join(FILE);
        remember(&file, temp.path()).unwrap();
        assert_eq!(parse(&crate::data_file::read_json(&file).unwrap()), Some(temp.path().into()));
        for damaged in [json!(null), json!({ "folder": "relative" }), json!({ "folder": 4 })] {
            assert_eq!(parse(&damaged), None);
        }
    }

    #[test]
    fn the_question_names_a_folder_that_is_gone() {
        let parent = DefaultParent { folder: "/docs".into(), label: "Documents" };
        let first = question(None, &parent);
        assert_eq!(first.buttons, ["Use Documents/Alarmony", "Choose Folder…", "Quit"]);
        assert!(!first.warning);
        let gone = question(Some(Path::new("/old")), &parent);
        assert_eq!(gone.message, "The folder “/old” isn’t there any more.");
        assert!(gone.warning);
    }
}
