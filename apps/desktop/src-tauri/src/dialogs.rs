//! Every system dialog the app shows goes through here (PRD §3.7, §15). A headless run never puts one on the screen:
//! it notes the question for the checks and takes the answer a check lined up, or else the first button.

use serde::Deserialize;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

use crate::{Desktop, lock};

pub struct Question {
    pub warning: bool,
    pub message: String,
    pub detail: String,
    /// The first is the default, which Return chooses.
    pub buttons: Vec<String>,
    /// The button Escape chooses.
    pub cancel: usize,
    /// "Don’t ask again".
    pub checkbox: Option<&'static str>,
}

#[derive(Clone, Copy, Debug)]
pub struct Answer {
    pub button: usize,
    pub checked: bool,
}

/// An answer a check lined up for the next dialog.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub struct Scripted {
    pub button: usize,
    pub checked: bool,
    /// What the folder picker gives; none is Cancel.
    pub folder: Option<PathBuf>,
}

/// A headless run's next answer.
fn skip(app: &AppHandle, shown: &str) -> Scripted {
    let desktop = app.state::<Desktop>();
    let mut log = lock(&desktop.log);
    log.dialogs.push(shown.into());
    log.answers.pop_front().unwrap_or_default()
}

/// Asks, and passes the answer on, on the main thread. The app goes on meanwhile: alarms still ring.
pub fn ask(app: &AppHandle, question: Question, done: impl FnOnce(&AppHandle, Answer) + Send + 'static) {
    if app.state::<Desktop>().headless {
        let Scripted { button, checked, .. } = skip(app, &question.message);
        return on_main(app, move |app| done(app, Answer { button, checked }));
    }
    system::ask(app, question, done);
}

/// Asks for a folder, and passes it on, or None when cancelled.
pub fn pick_folder(
    app: &AppHandle,
    title: &'static str,
    button: &'static str,
    from: Option<&Path>,
    done: impl FnOnce(&AppHandle, Option<PathBuf>) + Send + 'static,
) {
    if app.state::<Desktop>().headless {
        let Scripted { folder, .. } = skip(app, title);
        return on_main(app, move |app| done(app, folder));
    }
    system::pick_folder(app, title, button, from, done);
}

fn on_main(app: &AppHandle, run: impl FnOnce(&AppHandle) + Send + 'static) {
    let target = app.clone();
    if let Err(e) = app.run_on_main_thread(move || run(&target)) {
        eprintln!("An answer was lost: {e}");
    }
}

/// On the window when it shows, else by itself.
#[cfg(target_os = "macos")]
mod system {
    use super::{Answer, AppHandle, Path, PathBuf, Question};
    use crate::window;
    use block2::RcBlock;
    use objc2::MainThreadMarker;
    use objc2::rc::Retained;
    use objc2_app_kit::{
        NSAlert, NSAlertFirstButtonReturn, NSAlertStyle, NSApplication, NSControlStateValueOn,
        NSModalResponse, NSModalResponseOK, NSOpenPanel, NSWindow,
    };
    use objc2_foundation::{NSRunLoop, NSString, NSURL, ns_string};
    use std::cell::Cell;

    /// Runs `show` from the run loop, not inside the window library's own event handling, so that events, the page
    /// and the alarms go on while a dialog with no window is up.
    fn soon(app: &AppHandle, show: impl FnOnce(&AppHandle, MainThreadMarker) + 'static) {
        let (app, show) = (app.clone(), Cell::new(Some(show)));
        let block = RcBlock::new(move || {
            if let (Some(show), Some(main)) = (show.take(), MainThreadMarker::new()) {
                show(&app, main);
            }
        });
        // SAFETY: this is the main thread, where the block also runs.
        unsafe { NSRunLoop::mainRunLoop().performBlock(&block) };
    }

    fn visible_window(app: &AppHandle) -> Option<Retained<NSWindow>> {
        let window = window::main(app).filter(|w| w.is_visible().unwrap_or(false))?;
        // SAFETY: Tauri's window is an NSWindow, and this is the main thread.
        unsafe { Retained::retain(window.ns_window().ok()?.cast()) }
    }

    pub fn ask(app: &AppHandle, question: Question, done: impl FnOnce(&AppHandle, Answer) + Send + 'static) {
        super::on_main(app, move |app| soon(app, move |app, main| show(app, main, &question, done)));
    }

    fn show(
        app: &AppHandle,
        main: MainThreadMarker,
        question: &Question,
        done: impl FnOnce(&AppHandle, Answer) + 'static,
    ) {
        let alert = NSAlert::new(main);
        if question.warning {
            alert.setAlertStyle(NSAlertStyle::Warning);
        }
        alert.setMessageText(&NSString::from_str(&question.message));
        alert.setInformativeText(&NSString::from_str(&question.detail));
        for (n, label) in question.buttons.iter().enumerate() {
            let button = alert.addButtonWithTitle(&NSString::from_str(label));
            // The first button already answers to Return.
            if n == question.cancel && n > 0 {
                button.setKeyEquivalent(ns_string!("\u{1b}"));
            }
        }
        if let Some(label) = question.checkbox {
            alert.setShowsSuppressionButton(true);
            if let Some(checkbox) = alert.suppressionButton() {
                checkbox.setTitle(&NSString::from_str(label));
            }
        }
        let (alert_, app_, cancel) = (alert.clone(), app.clone(), question.cancel);
        let done = Cell::new(Some(done));
        let answer = move |response: NSModalResponse| {
            let checked = alert_.suppressionButton().is_some_and(|b| b.state() == NSControlStateValueOn);
            let button = usize::try_from(response - NSAlertFirstButtonReturn).unwrap_or(cancel);
            if let Some(done) = done.take() {
                done(&app_, Answer { button, checked });
            }
        };
        match visible_window(app) {
            Some(window) => {
                alert.beginSheetModalForWindow_completionHandler(&window, Some(&RcBlock::new(answer)));
            }
            None => {
                NSApplication::sharedApplication(main).activate();
                answer(alert.runModal());
            }
        }
    }

    pub fn pick_folder(
        app: &AppHandle,
        title: &'static str,
        button: &'static str,
        from: Option<&Path>,
        done: impl FnOnce(&AppHandle, Option<PathBuf>) + Send + 'static,
    ) {
        let from = from.map(Path::to_path_buf);
        super::on_main(app, move |app| {
            soon(app, move |app, main| {
                let panel = NSOpenPanel::openPanel(main);
                panel.setTitle(Some(&NSString::from_str(title)));
                panel.setPrompt(Some(&NSString::from_str(button)));
                panel.setCanChooseDirectories(true);
                panel.setCanChooseFiles(false);
                panel.setCanCreateDirectories(true);
                if let Some(from) = from {
                    let path = NSString::from_str(&from.to_string_lossy());
                    panel.setDirectoryURL(Some(&NSURL::fileURLWithPath_isDirectory(&path, true)));
                }
                let (panel_, app_, done) = (panel.clone(), app.clone(), Cell::new(Some(done)));
                let answer = move |response: NSModalResponse| {
                    let chosen = (response == NSModalResponseOK)
                        .then(|| panel_.URLs().firstObject()?.path())
                        .flatten()
                        .map(|path| PathBuf::from(path.to_string()));
                    if let Some(done) = done.take() {
                        done(&app_, chosen);
                    }
                };
                match visible_window(app) {
                    Some(window) => {
                        panel.beginSheetModalForWindow_completionHandler(&window, &RcBlock::new(answer));
                    }
                    None => {
                        NSApplication::sharedApplication(main).activate();
                        answer(panel.runModal());
                    }
                }
            });
        });
    }
}

#[cfg(not(target_os = "macos"))]
mod system {
    use super::{Answer, AppHandle, Path, PathBuf, Question};
    use crate::window;
    use tauri_plugin_dialog::MessageDialogResult as Pressed;
    use tauri_plugin_dialog::{DialogExt, MessageDialogButtons as Buttons, MessageDialogKind as Kind};

    /// The system's message box has no checkbox, so a question that has one gets a button for it: the button it goes
    /// with, and don't ask again.
    fn buttons(question: &Question) -> Vec<(String, Answer)> {
        let plain = |(button, label): (usize, &String)| (label.clone(), Answer { button, checked: false });
        let mut all: Vec<_> = question.buttons.iter().enumerate().map(plain).collect();
        if let Some(checkbox) = question.checkbox {
            let button = usize::from(question.cancel == 0);
            let label = format!("{}. {checkbox}", question.buttons[button]);
            all.insert(button + 1, (label, Answer { button, checked: true }));
        }
        all
    }

    pub fn ask(app: &AppHandle, question: Question, done: impl FnOnce(&AppHandle, Answer) + Send + 'static) {
        let all = buttons(&question);
        let label = |n: usize| all.get(n).map(|(label, _)| label.clone()).unwrap_or_default();
        let shown = match all.len() {
            2 => Buttons::OkCancelCustom(label(0), label(1)),
            _ => Buttons::YesNoCancelCustom(label(0), label(1), label(2)),
        };
        let text = if question.detail.is_empty() {
            question.message
        } else {
            format!("{}\n\n{}", question.message, question.detail)
        };
        let mut dialog = app
            .dialog()
            .message(text)
            .title("Alarmony")
            .buttons(shown)
            .kind(if question.warning { Kind::Warning } else { Kind::Info });
        if let Some(window) = window::main(app).filter(|w| w.is_visible().unwrap_or(false)) {
            dialog = dialog.parent(&window);
        }
        let (app, cancel) = (app.clone(), question.cancel);
        dialog.show_with_result(move |pressed| {
            let found = match pressed {
                Pressed::Custom(label) => all.iter().find(|(l, _)| *l == label).map(|(_, answer)| *answer),
                Pressed::Ok | Pressed::Yes => all.first().map(|(_, answer)| *answer),
                Pressed::No => all.get(1).map(|(_, answer)| *answer),
                Pressed::Cancel => None,
            };
            let answer = found.unwrap_or(Answer { button: cancel, checked: false });
            super::on_main(&app, move |app| done(app, answer));
        });
    }

    pub fn pick_folder(
        app: &AppHandle,
        title: &'static str,
        _button: &'static str,
        from: Option<&Path>,
        done: impl FnOnce(&AppHandle, Option<PathBuf>) + Send + 'static,
    ) {
        let mut picker = app.dialog().file().set_title(title).set_can_create_directories(true);
        if let Some(from) = from {
            picker = picker.set_directory(from);
        }
        if let Some(window) = window::main(app).filter(|w| w.is_visible().unwrap_or(false)) {
            picker = picker.set_parent(&window);
        }
        let app = app.clone();
        picker.pick_folder(move |chosen| {
            let chosen = chosen.and_then(|folder| folder.into_path().ok());
            super::on_main(&app, move |app| done(app, chosen));
        });
    }
}
