//! Alarmony desktop (PRD §15): one window running the web build, with `clock.json` in the folder chosen at the first
//! start. The page reaches the disk only through `alarmonyNative` (bridge.js), which calls the commands below. Closing
//! the window hides it, so the page keeps ringing; the menu bar icon brings it back.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod awake;
mod background;
#[cfg(debug_assertions)]
mod checks;
mod data_file;
mod dialogs;
mod electron_import;
mod folder;
mod login_item;
#[cfg(target_os = "macos")]
mod mac;
mod menu;
mod notifications;
mod paths;
mod quit;
#[cfg(test)]
mod testing;
mod tray;
mod window;
mod window_state;

use serde::Serialize;
use serde_json::{Value, json};
use std::collections::VecDeque;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard, PoisonError};
#[cfg(target_os = "macos")]
use std::time::Instant;
use std::time::SystemTime;
use tauri::{AppHandle, Manager, RunEvent, State, WebviewWindow, WindowEvent};
use tauri_plugin_opener::OpenerExt;

use background::{Prefs, TrayState};
use data_file::{DataFile, Saved};
use dialogs::{Question, Scripted};
use paths::DataPaths;

/// Native UI a headless run would have shown, for the checks to read instead.
#[derive(Default, Serialize)]
pub struct HeadlessLog {
    /// Links that would have opened in the browser.
    pub opened_links: Vec<String>,
    /// Dialogs that would have been shown.
    pub dialogs: Vec<String>,
    /// The answers a check lined up for the next ones.
    #[serde(skip)]
    pub answers: VecDeque<Scripted>,
    pub notifications: Vec<String>,
    /// Changes to opening at login.
    pub login_item: Vec<bool>,
    /// How many times the window would have come to the front.
    pub shows: usize,
    /// What the mouse did on the title bar.
    pub title_bar: Vec<String>,
}

pub struct Desktop {
    pub headless: bool,
    /// A check's page sees that its window is hidden, as the real page does. Others would mostly draw nothing.
    pub knows_it_is_hidden: bool,
    paths: DataPaths,
    /// The folder `clock.json` is in: settled before the window opens, changed by Open Folder… (PRD §3.7).
    folder: Mutex<PathBuf>,
    prefs: Mutex<Prefs>,
    pub log: Mutex<HeadlessLog>,
    pub window: window::WindowMemory,
    /// Opened at login: the window waits until it is asked for.
    stays_hidden: AtomicBool,
    pub tray: Mutex<tray::Tray>,
    /// Held while an alarm is on or a timer runs.
    hold: Mutex<Option<awake::Hold>>,
    quit: quit::Quit,
    /// The close note has been shown: once a run, before the first hide.
    close_note_shown: AtomicBool,
    /// When the page crashed lately. Only macOS tells the app that the page's process ended (`page_died`).
    #[cfg(target_os = "macos")]
    crashes: Mutex<Vec<Instant>>,
}

impl Desktop {
    fn data_file(&self) -> PathBuf {
        lock(&self.folder).join("clock.json")
    }

    /// Remembers the folder, so the next start and the command line use it.
    fn use_folder(&self, chosen: PathBuf) -> std::io::Result<()> {
        folder::remember(&self.paths.data.join(folder::FILE), &chosen)?;
        *lock(&self.folder) = chosen;
        Ok(())
    }

    pub fn change_prefs(&self, change: impl FnOnce(&mut Prefs)) {
        let mut prefs = lock(&self.prefs);
        change(&mut prefs);
        if let Err(e) = data_file::write_json(&self.paths.data.join("prefs.json"), &*prefs) {
            eprintln!("Could not save the choice: {e}");
        }
    }
}

/// A lock that another thread's panic doesn't poison for good.
pub fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

fn text<E: std::fmt::Display>(error: E) -> String {
    error.to_string()
}

/// The file the page gets, with the folder it shows.
#[derive(Serialize)]
struct Loaded {
    #[serde(flatten)]
    file: DataFile,
    folder: PathBuf,
}

#[tauri::command(async)]
fn load(desktop: State<Desktop>) -> Result<Loaded, String> {
    let file = data_file::read(&desktop.data_file()).map_err(text)?;
    Ok(Loaded { file, folder: lock(&desktop.folder).clone() })
}

#[tauri::command(async)]
fn save(desktop: State<Desktop>, text: &str, expected: Option<&str>) -> Result<Value, String> {
    Ok(match data_file::write(&desktop.data_file(), text, expected).map_err(|e| e.to_string())? {
        Saved::Version(version) => json!({ "ok": true, "version": version }),
        Saved::Conflict => json!({ "ok": false, "reason": "conflict" }),
    })
}

/// `clock unreadable 2026-11-19-090507`, and nothing else: the name becomes a file's.
fn is_copy_name(name: &str) -> bool {
    name.strip_prefix("clock unreadable ").is_some_and(|stamp| {
        stamp.len() == 17
            && stamp
                .bytes()
                .enumerate()
                .all(|(n, b)| if matches!(n, 4 | 7 | 10) { b == b'-' } else { b.is_ascii_digit() })
    })
}

/// Keeps an unreadable file's `text` beside `clock.json`, and returns that copy's file name (PRD §3.3).
#[tauri::command(async)]
fn save_copy(desktop: State<Desktop>, text: &str, name: &str) -> Result<String, String> {
    if !is_copy_name(name) {
        return Err(format!("Not a name for a copy: {name}"));
    }
    data_file::write_copy(&desktop.data_file(), text, name).map_err(|e| e.to_string())
}

/// Open Folder… (PRD §3.7): once another folder is chosen, the page loads again from it.
#[tauri::command]
fn open_folder(app: AppHandle, desktop: State<Desktop>) {
    let from = lock(&desktop.folder).clone();
    dialogs::pick_folder(&app, "Open Folder", "Open", Some(&from), |app, chosen| {
        let Some(chosen) = chosen else { return };
        if let Err(e) = app.state::<Desktop>().use_folder(chosen) {
            return eprintln!("Could not remember the folder: {e}");
        }
        if let Some(Err(e)) = window::main(app).map(|window| window.reload()) {
            eprintln!("The page could not be loaded again: {e}");
        }
    });
}

#[tauri::command]
fn set_menu(app: AppHandle, items: Vec<Value>) -> Result<(), String> {
    show_menu(&app, menu::page_items(&items)).map_err(text)
}

fn show_menu(app: &AppHandle, page: Vec<menu::Item>) -> tauri::Result<()> {
    let menus = menu::with_standard_menus(page, cfg!(target_os = "macos"), cfg!(debug_assertions));
    // A bad accelerator, say, leaves the menu bar there is.
    app.set_menu(menu::build(app, &menus)?)?;
    Ok(())
}

/// What the menu bar icon shows, and whether the computer must stay awake to ring.
#[tauri::command]
fn set_tray(app: AppHandle, desktop: State<Desktop>, state: Value) -> Result<(), String> {
    let state = TrayState::parse(&state).ok_or("Not a state of the menu bar icon.")?;
    let mut hold = lock(&desktop.hold);
    match (state.armed, hold.is_some()) {
        (true, false) => *hold = awake::Hold::new(),
        (false, true) => *hold = None,
        _ => {}
    }
    drop(hold);
    tray::show(&app, state).map_err(text)
}

#[tauri::command]
fn set_open_at_login(app: AppHandle, on: bool) {
    login_item::set(&app, on);
}

#[tauri::command]
fn notify(app: AppHandle, title: &str) {
    notifications::show(&app, title);
}

/// The page has saved, so the app that asked it to may go.
#[tauri::command]
fn close_ready(desktop: State<Desktop>) {
    desktop.quit.page_is_ready();
}

#[tauri::command]
fn drag_window(window: WebviewWindow, desktop: State<Desktop>) -> Result<(), String> {
    if desktop.headless {
        lock(&desktop.log).title_bar.push("drag".into());
        return Ok(());
    }
    window.start_dragging().map_err(text)
}

#[tauri::command]
fn title_bar_double_click(window: WebviewWindow, desktop: State<Desktop>) -> Result<(), String> {
    if desktop.headless {
        lock(&desktop.log).title_bar.push("double-click".into());
        return Ok(());
    }
    window::title_bar_double_click(&window).map_err(text)
}

/// An item of the menu bar or of the menu bar icon's menu was chosen: the app's own, or a command for the page.
pub fn run_menu_item(app: &AppHandle, id: &str) {
    match id {
        menu::QUIT => return quit::quit(app),
        menu::SHOW => return show_window(app),
        menu::SETTINGS => {
            show_window(app);
            return tell_page(app, "command", &json!("app.settings"));
        }
        _ => {}
    }
    let Some(window) = window::main(app) else { return };
    let desktop = app.state::<Desktop>();
    let done = match id {
        menu::ZOOM_RESET => window::zoom(&window, &desktop.window, |_| 1.0),
        menu::ZOOM_IN => window::zoom(&window, &desktop.window, |z| z * window::zoom_step()),
        menu::ZOOM_OUT => window::zoom(&window, &desktop.window, |z| z / window::zoom_step()),
        menu::FULL_SCREEN => window.is_fullscreen().and_then(|on| window.set_fullscreen(!on)),
        menu::MINIMIZE => window.minimize(),
        menu::MAXIMIZE => window::toggle_maximized(&window),
        #[cfg(debug_assertions)]
        menu::DEV_TOOLS => {
            if window.is_devtools_open() {
                window.close_devtools();
            } else {
                window.open_devtools();
            }
            Ok(())
        }
        id => {
            // The system flips the tick of the item chosen. Only the page knows whether it should be there.
            if let Some(item) = menu::checkbox(app, id) {
                let _ = item.is_checked().and_then(|on| item.set_checked(!on));
            }
            tell_page(app, "command", &json!(id));
            Ok(())
        }
    };
    if let Err(e) = done {
        eprintln!("{id} failed: {e}");
    }
}

/// Runs the page's listeners for `event` (bridge.js).
pub fn tell_page(app: &AppHandle, event: &str, value: &Value) {
    let Some(window) = window::main(app) else { return };
    if let Err(e) = window.eval(format!("__alarmonyHost.send({}, {value})", json!(event))) {
        eprintln!("The page could not be told about {event}: {e}");
    }
}

/// Opens a link from the page in the browser or the mail app; anything else is refused.
fn open_link(app: &AppHandle, url: &tauri::Url) {
    if !matches!(url.scheme(), "http" | "https" | "mailto") {
        return;
    }
    let desktop = app.state::<Desktop>();
    if desktop.headless {
        lock(&desktop.log).opened_links.push(url.to_string());
    } else if let Err(e) = app.opener().open_url(url.as_str(), None::<&str>) {
        eprintln!("Could not open {url}: {e}");
    }
}

/// Brings the window back: the Dock icon, the menu bar icon's Show, a notification or a second start.
pub fn show_window(app: &AppHandle) {
    if let Some(window) = window::main(app) {
        window::show(&window);
    }
}

/// Closing hides the window; the page keeps running so alarms ring. The first close of a run says so, and Cancel there
/// keeps the window open and the note for next time.
fn hide_window(window: &WebviewWindow) {
    let desktop = window.state::<Desktop>();
    window::remember(window, &desktop.window);
    if !lock(&desktop.prefs).close_note || desktop.close_note_shown.swap(true, Ordering::SeqCst) {
        return hide(window);
    }
    let note = Question {
        warning: false,
        message: "Alarmony keeps running in the menu bar so alarms ring.".into(),
        detail: String::new(),
        buttons: vec!["OK".into(), "Cancel".into()],
        cancel: 1,
        checkbox: Some("Don’t show again"),
    };
    let window = window.clone();
    dialogs::ask(&window.app_handle().clone(), note, move |app, answer| {
        let desktop = app.state::<Desktop>();
        if answer.button == 1 {
            desktop.close_note_shown.store(false, Ordering::SeqCst);
            return;
        }
        if answer.checked {
            desktop.change_prefs(|prefs| prefs.close_note = false);
        }
        hide(&window);
    });
}

fn hide(window: &WebviewWindow) {
    if let Err(e) = window.hide() {
        eprintln!("Could not hide the window: {e}");
    }
}

fn on_window_event(window: &WebviewWindow, event: &WindowEvent) {
    let desktop = window.state::<Desktop>();
    match event {
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            if !desktop.quit.going() {
                hide_window(window);
            }
        }
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
            // Full screen hides the traffic lights, so the page drops the room it keeps for them.
            if let Some(on) = window::full_screen_changed(window, &desktop.window) {
                tell_page(window.app_handle(), "fullScreen", &json!(on));
            }
            window::note(&desktop.window);
        }
        _ => {}
    }
}

/// The page's process ended. Alarms and timers ring from the page, so it is loaded again.
#[cfg(target_os = "macos")]
fn page_died(webview: &tauri::Webview) {
    let desktop = webview.state::<Desktop>();
    if desktop.quit.going() {
        return desktop.quit.page_is_ready();
    }
    eprintln!("The page stopped.");
    let wait = background::wait_after_crash(&mut lock(&desktop.crashes), Instant::now());
    if wait.is_zero() {
        return load_page(webview);
    }
    let webview = webview.clone();
    std::thread::spawn(move || {
        std::thread::sleep(wait);
        load_page(&webview);
    });
}

/// Opens the app's page by its address. Reloading does nothing when the page's process died, or never started, before
/// the first page: the window stays empty and no alarm rings.
#[cfg(target_os = "macos")]
fn load_page(webview: &tauri::Webview) {
    let loaded =
        "tauri://localhost/".parse().map_err(text).and_then(|url| webview.navigate(url).map_err(text));
    if let Err(e) = loaded {
        eprintln!("The page could not be loaded again: {e}");
    }
}

/// The folder is settled: the window, and everything that rings, can start.
fn open(app: &AppHandle) -> tauri::Result<()> {
    let window = window::create(app)?;
    #[cfg(all(debug_assertions, target_os = "macos"))]
    checks::stop_first_page(&window);
    let for_events = window.clone();
    window.on_window_event(move |event| on_window_event(&for_events, event));
    awake::start(app);
    tray::show(app, TrayState::default())
}

fn setup(
    app: &AppHandle,
    env: &paths::Env,
    args: &[String],
    headless: bool,
) -> Result<(), Box<dyn std::error::Error>> {
    let paths = paths::data_paths(env, headless, &app.path().config_dir()?, || {
        let temp = std::env::temp_dir();
        paths::remove_stale_profiles(&temp, SystemTime::now());
        temp.join(format!("{}{}", paths::HEADLESS_PREFIX, std::process::id()))
    });
    #[cfg(debug_assertions)]
    let (paths, answers) = checks::first_start(env, headless, paths);
    #[cfg(not(debug_assertions))]
    let answers = VecDeque::new();
    std::fs::create_dir_all(&paths.data)?;
    let saved = |name| data_file::read_json(&paths.data.join(name)).unwrap_or_default();
    let start = folder::start(&paths, folder::parse(&saved(folder::FILE)), |folder| folder.is_dir());
    app.manage(Desktop {
        headless,
        knows_it_is_hidden: env.get("ALARMONY_HIDDEN_PAGE").is_some_and(|v| v == "1"),
        folder: Mutex::default(),
        prefs: Mutex::new(Prefs::parse(&saved("prefs.json"))),
        log: Mutex::new(HeadlessLog { answers, ..Default::default() }),
        window: window::WindowMemory::load(&paths.data, !headless),
        stays_hidden: AtomicBool::new(login_item::opened_at_login(args)),
        tray: Mutex::default(),
        hold: Mutex::default(),
        quit: quit::Quit::default(),
        close_note_shown: AtomicBool::new(false),
        #[cfg(target_os = "macos")]
        crashes: Mutex::default(),
        paths,
    });
    #[cfg(target_os = "macos")]
    {
        mac::spell_as_a_browser_does();
        quit::listen(app);
    }
    notifications::listen(app);
    show_menu(app, Vec::new())?;
    let desktop = app.state::<Desktop>();
    match start {
        folder::Start::Use(folder) => {
            *lock(&desktop.folder) = folder;
            open(app)?;
        }
        folder::Start::Ask { gone } => ask_for_folder(app, gone)?,
    }
    Ok(())
}

fn ask_for_folder(app: &AppHandle, gone: Option<PathBuf>) -> tauri::Result<()> {
    let desktop = app.state::<Desktop>();
    let home = app.path().home_dir()?;
    // A check never gets iCloud Drive or the owner's Documents.
    let parent = if desktop.paths.overridden {
        paths::DefaultParent { folder: desktop.paths.data.clone(), label: "Documents" }
    } else {
        let documents = app.path().document_dir().unwrap_or_else(|_| home.join("Documents"));
        paths::default_parent(cfg!(target_os = "macos"), &home, documents, |folder| folder.is_dir())
    };
    folder::ask(app, gone, parent, |app, chosen| {
        let Some(chosen) = chosen else { return app.exit(0) };
        let opened =
            app.state::<Desktop>().use_folder(chosen).map_err(text).and_then(|()| open(app).map_err(text));
        if let Err(e) = opened {
            eprintln!("Alarmony could not start: {e}");
            app.exit(1);
        }
    });
    Ok(())
}

/// A headless run that hits a bug says so on stderr and exits with code 1, on whatever thread it happens, so the
/// check fails. Aborting instead would make the system show its crash report.
fn exit_on_panic() {
    let print = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |panic| {
        print(panic);
        std::process::exit(1);
    }));
}

fn on_run_event(app: &AppHandle, event: RunEvent) {
    match event {
        // `code` is None when the last window closed, as when there is none yet: only Quit ends the app.
        RunEvent::ExitRequested { code: None, api, .. } => api.prevent_exit(),
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => show_window(app),
        _ => {
            let _ = app;
        }
    }
}

fn main() {
    let env = std::env::vars_os()
        .filter_map(|(k, v)| Some((k.into_string().ok()?, v.into_string().ok()?)))
        .collect::<paths::Env>();
    let args = std::env::args_os().filter_map(|a| a.into_string().ok()).collect::<Vec<_>>();
    let headless = paths::is_headless(&args, &env);
    if headless {
        exit_on_panic();
    }

    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        // Its own click handler would take every link and call a command the page may not: `open_link` opens them.
        .plugin(tauri_plugin_opener::Builder::new().open_js_links_on_click(false).build())
        // The app builds its own menu bar; until the page sends its part, it has only the standard one.
        .enable_macos_default_menu(false);
    // A check never meets the owner's running copy.
    if !headless && paths::named(&env, "ALARMONY_USER_DATA").is_none() {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_window(app)));
    }
    #[cfg(target_os = "macos")]
    {
        builder = builder.on_web_content_process_terminate(page_died);
    }
    builder
        .invoke_handler(tauri::generate_handler![
            load,
            save,
            save_copy,
            open_folder,
            set_menu,
            set_tray,
            set_open_at_login,
            notify,
            close_ready,
            drag_window,
            title_bar_double_click,
        ])
        .on_menu_event(|app, event| run_menu_item(app, event.id().as_ref()))
        .setup(move |app| {
            #[cfg(target_os = "macos")]
            if headless {
                app.set_activation_policy(tauri::ActivationPolicy::Prohibited);
            }
            setup(app.handle(), &env, &args, headless)
        })
        .build(tauri::generate_context!())
        .expect("Alarmony could not start")
        .run(on_run_event);
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_copy_is_named_as_the_command_line_names_it_and_stays_in_its_folder() {
        assert!(super::is_copy_name("clock unreadable 2026-11-19-090507"));
        for bad in
            ["clock", "clock unreadable ../../x", "clock unreadable 2026-11-19-09050x", "x 2026-11-19-090507"]
        {
            assert!(!super::is_copy_name(bad), "{bad}");
        }
    }
}
