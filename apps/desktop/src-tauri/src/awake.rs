//! Ringing on time (PRD §9.5, §15). The page does the ringing, and the system holds a hidden page's timers back by most
//! of a minute, so this side calls it every second. It also keeps the system from holding back the app itself, keeps the
//! computer from going to sleep by itself while something would ring, and tells the page when the computer wakes.

use serde_json::Value;
use std::time::Duration;
use tauri::AppHandle;

use crate::tell_page;

const BEAT: Duration = Duration::from_secs(1);

fn beat(app: &AppHandle) {
    tell_page(app, "beat", &Value::Null);
}

/// Starts calling the page, for as long as the app runs.
pub fn start(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    macos::start(app);
    #[cfg(not(target_os = "macos"))]
    {
        let app = app.clone();
        std::thread::spawn(move || {
            loop {
                std::thread::sleep(BEAT);
                beat(&app);
            }
        });
    }
}

#[cfg(target_os = "macos")]
pub use macos::Hold;

#[cfg(target_os = "macos")]
mod macos {
    use super::{AppHandle, BEAT, beat, tell_page};
    use block2::RcBlock;
    use objc2::rc::Retained;
    use objc2::runtime::{NSObjectProtocol, ProtocolObject};
    use objc2_app_kit::{NSWorkspace, NSWorkspaceDidWakeNotification, NSWorkspaceWillPowerOffNotification};
    use objc2_foundation::{
        NSActivityOptions, NSNotification, NSNotificationName, NSProcessInfo, NSRunLoop,
        NSRunLoopCommonModes, NSString, NSTimer, ns_string,
    };
    use serde_json::Value;
    use std::ptr::NonNull;

    type Activity = Retained<ProtocolObject<dyn NSObjectProtocol>>;

    fn activity(options: NSActivityOptions, reason: &NSString) -> Activity {
        NSProcessInfo::processInfo().beginActivityWithOptions_reason(options, reason)
    }

    pub fn start(app: &AppHandle) {
        // No App Nap, which would hold this clock back too. The computer itself may still sleep. Until the app quits.
        std::mem::forget(activity(
            NSActivityOptions::UserInitiatedAllowingIdleSystemSleep,
            ns_string!("Alarms ring on time"),
        ));
        // A timer of the main run loop, in every mode, goes on while a menu is open or a dialog waits for an answer.
        let target = app.clone();
        let block = RcBlock::new(move |_: NonNull<NSTimer>| beat(&target));
        // SAFETY: this is the main thread, whose run loop also runs the block.
        unsafe {
            let timer = NSTimer::timerWithTimeInterval_repeats_block(BEAT.as_secs_f64(), true, &block);
            timer.setTolerance(0.05);
            NSRunLoop::mainRunLoop().addTimer_forMode(&timer, NSRunLoopCommonModes);
        }
        // SAFETY: both names are constants of AppKit.
        let (woke, power_off) =
            unsafe { (NSWorkspaceDidWakeNotification, NSWorkspaceWillPowerOffNotification) };
        // After sleep, due alarms and timers ring (or are missed) at once, not at the next beat.
        observe(app, woke, |app| tell_page(app, "wake", &Value::Null));
        observe(app, power_off, crate::quit::without_asking);
    }

    fn observe(app: &AppHandle, name: &NSNotificationName, then: fn(&AppHandle)) {
        let app = app.clone();
        let block = RcBlock::new(move |_: NonNull<NSNotification>| then(&app));
        let centre = NSWorkspace::sharedWorkspace().notificationCenter();
        // SAFETY: the system posts these on the main thread, where this runs too. The observer lives as long as the app.
        let observer =
            unsafe { centre.addObserverForName_object_queue_usingBlock(Some(name), None, None, &block) };
        std::mem::forget(observer);
    }

    /// Keeps the Mac from going to sleep by itself while it is alive. Closing the lid and Sleep still work.
    pub struct Hold(Activity);

    impl Hold {
        pub fn new() -> Option<Self> {
            Some(Self(activity(NSActivityOptions::UserInitiated, ns_string!("An alarm or a timer is on"))))
        }
    }

    impl Drop for Hold {
        fn drop(&mut self) {
            // SAFETY: the token is the one this activity began with.
            unsafe { NSProcessInfo::processInfo().endActivity(&self.0) };
        }
    }

    // SAFETY: the process info takes activities from any thread, and the token is only handed back to it.
    unsafe impl Send for Hold {}
}

/// Keeps the computer from going to sleep by itself while it is alive.
#[cfg(target_os = "linux")]
pub struct Hold(std::process::Child);

#[cfg(target_os = "linux")]
impl Hold {
    /// The lock lasts as long as `cat`, which reads a pipe that closes with the app, however the app ends.
    pub fn new() -> Option<Self> {
        std::process::Command::new("systemd-inhibit")
            .args(["--what=idle", "--who=Alarmony", "--why=An alarm or a timer is on", "--mode=block", "cat"])
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::null())
            .spawn()
            .map(Self)
            .map_err(|e| eprintln!("The computer may go to sleep before an alarm: {e}"))
            .ok()
    }
}

#[cfg(target_os = "linux")]
impl Drop for Hold {
    fn drop(&mut self) {
        drop(self.0.stdin.take());
        let _ = self.0.wait();
    }
}

/// Keeps the computer from going to sleep by itself while it is alive. Made and dropped on the main thread, whose
/// state Windows looks at.
#[cfg(windows)]
pub struct Hold(());

#[cfg(windows)]
mod windows_power {
    pub const CONTINUOUS: u32 = 0x8000_0000;
    pub const SYSTEM_REQUIRED: u32 = 1;

    #[link(name = "kernel32")]
    unsafe extern "system" {
        pub fn SetThreadExecutionState(flags: u32) -> u32;
    }
}

#[cfg(windows)]
impl Hold {
    pub fn new() -> Option<Self> {
        use windows_power::{CONTINUOUS, SYSTEM_REQUIRED, SetThreadExecutionState};
        // SAFETY: takes flags and returns the ones before, or 0 when it failed.
        let before = unsafe { SetThreadExecutionState(CONTINUOUS | SYSTEM_REQUIRED) };
        (before != 0).then_some(Self(()))
    }
}

#[cfg(windows)]
impl Drop for Hold {
    fn drop(&mut self) {
        // SAFETY: as above.
        unsafe { windows_power::SetThreadExecutionState(windows_power::CONTINUOUS) };
    }
}
