//! Opening at login (PRD §15), with the window hidden.

use tauri::{AppHandle, Manager};

use crate::{Desktop, lock};

/// What a start at login passes where the system can't tell.
const HIDDEN: &str = "--hidden";

/// Turns opening at login on or off. Only the packaged app goes in the login items; a headless run only notes it.
pub fn set(app: &AppHandle, on: bool) {
    let desktop = app.state::<Desktop>();
    if desktop.headless {
        return lock(&desktop.log).login_item.push(on);
    }
    if cfg!(debug_assertions) {
        return;
    }
    if let Err(e) = system::set(on) {
        eprintln!("Could not change opening at login: {e}");
    }
}

/// Whether the system started the app at login: it stays in the menu bar. Call while the app starts.
pub fn opened_at_login(args: &[String]) -> bool {
    args.iter().any(|a| a == HIDDEN) || system::opened_at_login()
}

#[cfg(target_os = "macos")]
mod system {
    use objc2::msg_send;
    use objc2::rc::Retained;
    use objc2_foundation::{NSAppleEventDescriptor, NSAppleEventManager};
    use objc2_service_management::SMAppService;

    /// The app itself is the login item, as it was for the Electron versions, so a setting made then goes on.
    pub fn set(on: bool) -> Result<(), String> {
        // SAFETY: plain calls; the system keeps the list.
        let done = unsafe {
            let service = SMAppService::mainAppService();
            if on { service.registerAndReturnError() } else { service.unregisterAndReturnError() }
        };
        done.map_err(|e| e.localizedDescription().to_string())
    }

    const fn code(letters: &[u8; 4]) -> u32 {
        u32::from_be_bytes(*letters)
    }

    /// The event that opened the app says that it is a login item.
    pub fn opened_at_login() -> bool {
        let Some(event) = NSAppleEventManager::sharedAppleEventManager().currentAppleEvent() else {
            return false;
        };
        // SAFETY: both methods take and return what is written here (an OSType is a u32).
        let (id, why): (u32, Option<Retained<NSAppleEventDescriptor>>) = unsafe {
            (msg_send![&*event, eventID], msg_send![&*event, paramDescriptorForKeyword: code(b"prdt")])
        };
        id == code(b"oapp") && why.is_some_and(|why| why.enumCodeValue() == code(b"lgit"))
    }
}

#[cfg(windows)]
mod system {
    use std::os::windows::process::CommandExt;
    use std::process::Command;

    const RUN: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
    const NO_WINDOW: u32 = 0x0800_0000;

    fn reg(args: &[&str]) -> Result<(), String> {
        let done =
            Command::new("reg").args(args).creation_flags(NO_WINDOW).output().map_err(|e| e.to_string())?;
        if done.status.success() { Ok(()) } else { Err(String::from_utf8_lossy(&done.stderr).into_owned()) }
    }

    pub fn set(on: bool) -> Result<(), String> {
        // The Electron versions' entry, which starts the app from where it was. It may not be there.
        let _ = reg(&["delete", RUN, "/v", "electron.app.Alarmony", "/f"]);
        if !on {
            // Not there any more: off already.
            let _ = reg(&["delete", RUN, "/v", "Alarmony", "/f"]);
            return Ok(());
        }
        let app = std::env::current_exe().map_err(|e| e.to_string())?;
        let command = format!("\"{}\" {}", app.display(), super::HIDDEN);
        reg(&["add", RUN, "/v", "Alarmony", "/t", "REG_SZ", "/d", &command, "/f"])
    }

    /// The entry passes `--hidden`.
    pub fn opened_at_login() -> bool {
        false
    }
}

/// The Electron versions had no login item on Linux.
#[cfg(target_os = "linux")]
mod system {
    pub fn set(_on: bool) -> Result<(), String> {
        Ok(())
    }

    pub fn opened_at_login() -> bool {
        false
    }
}
