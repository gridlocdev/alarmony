//! Quitting (PRD §15): while something would ring the app asks first; then the page finishes its saves and keeps a
//! snapshot of what it couldn't save, and the app ends.

use serde_json::Value;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Sender, channel};
use std::time::Duration;
use tauri::{AppHandle, Manager};

use crate::dialogs::{self, Question};
use crate::{Desktop, lock, tell_page, window};

/// How long quitting waits for the page to finish saving; after that the recovery snapshot has the rest.
const WAIT: Duration = Duration::from_millis(2500);
/// How long WebKit may take to put the page's last `localStorage` writes on disk (it gathers them for half a second).
/// They are lost if the app ends first: the snapshot of unsaved changes, what has rung, a setting changed just before.
const STORAGE_WAIT: Duration = Duration::from_millis(1000);

#[derive(Default)]
pub struct Quit {
    /// The app is on its way out, for good.
    going: AtomicBool,
    /// The question is on the screen.
    asking: AtomicBool,
    /// The user is logging out or shutting down, which never waits on the question.
    no_question: AtomicBool,
    /// The system asked (the Dock's Quit, logging out, shutting down) and waits for an answer.
    #[cfg(target_os = "macos")]
    system_waits: AtomicBool,
    page_ready: Mutex<Option<Sender<()>>>,
}

impl Quit {
    pub fn going(&self) -> bool {
        self.going.load(Ordering::SeqCst)
    }

    /// The page has nothing left to save, or is gone.
    pub fn page_is_ready(&self) {
        if let Some(sender) = lock(&self.page_ready).take() {
            let _ = sender.send(());
        }
    }
}

/// The user is logging out or shutting down.
#[cfg(target_os = "macos")]
pub fn without_asking(app: &AppHandle) {
    app.state::<Desktop>().quit.no_question.store(true, Ordering::SeqCst);
}

/// A headless run asks only when a check lined up the answer: the default one would keep it running.
fn must_ask(app: &AppHandle) -> bool {
    let desktop = app.state::<Desktop>();
    let asks = lock(&desktop.tray).state.armed && lock(&desktop.prefs).ask_before_quit;
    let answered = !desktop.headless || !lock(&desktop.log).answers.is_empty();
    asks && answered && !desktop.quit.no_question.load(Ordering::SeqCst)
}

/// Quits, once the user agrees and the page has saved.
pub fn quit(app: &AppHandle) {
    let desktop = app.state::<Desktop>();
    if desktop.quit.going() {
        return;
    }
    if !must_ask(app) {
        return start(app);
    }
    if desktop.quit.asking.swap(true, Ordering::SeqCst) {
        return;
    }
    let question = Question {
        warning: true,
        message: "Quit Alarmony?".into(),
        detail: "Alarms won’t ring until you open it again.".into(),
        buttons: vec!["Keep Running".into(), "Quit".into()],
        cancel: 0,
        checkbox: Some("Don’t ask again"),
    };
    dialogs::ask(app, question, |app, answer| {
        let desktop = app.state::<Desktop>();
        desktop.quit.asking.store(false, Ordering::SeqCst);
        if answer.checked {
            desktop.change_prefs(|prefs| prefs.ask_before_quit = false);
        }
        if answer.button == 1 {
            start(app);
        }
    });
}

/// Starts quitting, once. A page that doesn't answer in time doesn't keep the app open.
fn start(app: &AppHandle) {
    let desktop = app.state::<Desktop>();
    if desktop.quit.going.swap(true, Ordering::SeqCst) {
        return;
    }
    let (sender, ready) = channel();
    *lock(&desktop.quit.page_ready) = Some(sender);
    if let Some(window) = window::main(app) {
        window::remember(&window, &desktop.window);
        tell_page(app, "closeRequested", &Value::Null);
    } else {
        desktop.quit.page_is_ready();
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let _ = ready.recv_timeout(WAIT);
        // The user is done; only the storage isn't.
        if let Some(window) = window::main(&app) {
            let _ = window.hide();
            std::thread::sleep(STORAGE_WAIT);
        }
        let on_main = app.clone();
        if app.run_on_main_thread(move || finish(&on_main)).is_err() {
            std::process::exit(0);
        }
    });
}

fn finish(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    if app.state::<Desktop>().quit.system_waits.load(Ordering::SeqCst) {
        return macos::answer();
    }
    app.exit(0);
}

/// Makes the system's own ways to quit ask and wait too.
#[cfg(target_os = "macos")]
pub use macos::listen;

#[cfg(target_os = "macos")]
mod macos {
    use super::{AppHandle, Desktop, Manager, Ordering};
    use objc2::ffi::class_addMethod;
    use objc2::runtime::{AnyObject, Imp, NSObjectProtocol, Sel};
    use objc2::{MainThreadMarker, sel};
    use objc2_app_kit::{NSApplication, NSApplicationTerminateReply as Reply};
    use std::sync::OnceLock;

    static APP: OnceLock<AppHandle> = OnceLock::new();

    extern "C-unwind" fn should_terminate(_: *mut AnyObject, _: Sel, _: *mut AnyObject) -> Reply {
        let Some(app) = APP.get() else { return Reply::TerminateNow };
        if !app.state::<Desktop>().quit.going() && super::must_ask(app) {
            super::quit(app);
            return Reply::TerminateCancel;
        }
        app.state::<Desktop>().quit.system_waits.store(true, Ordering::SeqCst);
        super::start(app);
        Reply::TerminateLater
    }

    /// The window library's app delegate doesn't answer `applicationShouldTerminate:`, which ends the app at once,
    /// so this gives it an answer.
    pub fn listen(app: &AppHandle) {
        let Some(main) = MainThreadMarker::new() else { return };
        let ns_app = NSApplication::sharedApplication(main);
        let Some(delegate) = ns_app.delegate() else { return };
        let selector = sel!(applicationShouldTerminate:);
        if delegate.respondsToSelector(selector) || APP.set(app.clone()).is_err() {
            return;
        }
        let object: &AnyObject = (*delegate).as_ref();
        // SAFETY: the function has the method's signature, which the type string spells out (an NSUInteger from self,
        // the selector and an object), and it lives as long as the program.
        unsafe {
            let method = std::mem::transmute::<
                extern "C-unwind" fn(*mut AnyObject, Sel, *mut AnyObject) -> Reply,
                Imp,
            >(should_terminate);
            let class = std::ptr::from_ref(object.class()).cast_mut();
            class_addMethod(class, selector, method, c"Q@:@".as_ptr());
        }
        // Set again, so the system looks for the method.
        ns_app.setDelegate(Some(&delegate));
    }

    /// Lets the quit the system asked for go on.
    pub fn answer() {
        if let Some(main) = MainThreadMarker::new() {
            NSApplication::sharedApplication(main).replyToApplicationShouldTerminate(true);
        }
    }
}
