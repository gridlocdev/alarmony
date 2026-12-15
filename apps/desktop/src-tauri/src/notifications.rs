//! System notifications (PRD §9.2): the title of what rings, with no sound of their own. A click brings the window
//! back, so this uses each system's own notifications: Tauri's plugin shows one on a computer but doesn't say when it's
//! clicked.

use tauri::{AppHandle, Manager};

use crate::{Desktop, lock};

/// The longest title the page may show.
const TITLE: usize = 200;

/// Shows `title`. A headless run only notes it for the checks, and never asks for permission.
pub fn show(app: &AppHandle, title: &str) {
    let title: String = title.chars().take(TITLE).collect();
    let desktop = app.state::<Desktop>();
    if desktop.headless {
        lock(&desktop.log).notifications.push(title);
    } else {
        system::show(app, title);
    }
}

/// Gets clicks on notifications delivered to `app`. Asks for nothing.
pub fn listen(app: &AppHandle) {
    if !app.state::<Desktop>().headless {
        system::listen(app);
    }
}

/// A notification was clicked, on whatever thread.
pub fn clicked(app: &AppHandle) {
    let on_main = app.clone();
    if let Err(e) = app.run_on_main_thread(move || crate::show_window(&on_main)) {
        eprintln!("A click on a notification was lost: {e}");
    }
}

#[cfg(target_os = "macos")]
mod system {
    use super::AppHandle;
    use block2::{DynBlock, RcBlock};
    use objc2::rc::Retained;
    use objc2::runtime::{Bool, ProtocolObject};
    use objc2::{AnyThread, DefinedClass, define_class, msg_send};
    use objc2_foundation::{NSBundle, NSError, NSObject, NSObjectProtocol, NSString};
    use objc2_user_notifications::{
        UNAuthorizationOptions, UNMutableNotificationContent, UNNotification,
        UNNotificationPresentationOptions, UNNotificationRequest, UNNotificationResponse,
        UNUserNotificationCenter, UNUserNotificationCenterDelegate,
    };
    use std::sync::atomic::{AtomicU64, Ordering};

    define_class!(
        // SAFETY: NSObject has no subclassing requirements, and there is no Drop.
        #[unsafe(super(NSObject))]
        #[name = "AlarmonyNotificationDelegate"]
        #[ivars = AppHandle]
        struct Delegate;

        unsafe impl NSObjectProtocol for Delegate {}

        unsafe impl UNUserNotificationCenterDelegate for Delegate {
            /// With Alarmony in front, the system shows nothing unless the app says so.
            #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
            fn will_present(
                &self,
                _center: &UNUserNotificationCenter,
                _notification: &UNNotification,
                done: &DynBlock<dyn Fn(UNNotificationPresentationOptions)>,
            ) {
                use UNNotificationPresentationOptions as Show;
                done.call((Show::Banner | Show::List,));
            }

            #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
            fn clicked(
                &self,
                _center: &UNUserNotificationCenter,
                _response: &UNNotificationResponse,
                done: &DynBlock<dyn Fn()>,
            ) {
                super::clicked(self.ivars());
                done.call(());
            }
        }
    );

    /// The system's notification centre, or None outside an app bundle (a development build), where asking for it
    /// stops the program.
    fn centre() -> Option<Retained<UNUserNotificationCenter>> {
        let path = NSBundle::mainBundle().bundlePath().to_string();
        path.ends_with(".app").then(UNUserNotificationCenter::currentNotificationCenter)
    }

    pub fn listen(app: &AppHandle) {
        let Some(centre) = centre() else { return };
        let delegate = Delegate::alloc().set_ivars(app.clone());
        let delegate: Retained<Delegate> = unsafe { msg_send![super(delegate), init] };
        centre.setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
        // The centre doesn't keep its delegate; this one is needed as long as the app runs.
        std::mem::forget(delegate);
    }

    fn failed(error: *mut NSError) -> Option<String> {
        // SAFETY: the system passes an error or null, valid during the call.
        unsafe { error.as_ref() }.map(|e| e.localizedDescription().to_string())
    }

    /// The first one asks the user to allow notifications; the system remembers the answer.
    pub fn show(_app: &AppHandle, title: String) {
        let Some(centre) = centre() else {
            return eprintln!("No notification for “{title}”: this isn’t a packaged app.");
        };
        let answered = RcBlock::new(move |allowed: Bool, error: *mut NSError| {
            if allowed.as_bool() {
                deliver(&title);
            } else if let Some(reason) = failed(error) {
                eprintln!("Notifications are off: {reason}");
            }
        });
        centre.requestAuthorizationWithOptions_completionHandler(UNAuthorizationOptions::Alert, &answered);
    }

    fn deliver(title: &str) {
        static SHOWN: AtomicU64 = AtomicU64::new(0);
        let content = UNMutableNotificationContent::new();
        content.setTitle(&NSString::from_str(title));
        // Each its own: one with the id of another takes its place.
        let shown = SHOWN.fetch_add(1, Ordering::Relaxed);
        let id = NSString::from_str(&format!("{}-{shown}", std::process::id()));
        // No trigger: now.
        let request = UNNotificationRequest::requestWithIdentifier_content_trigger(&id, &content, None);
        let delivered = RcBlock::new(|error: *mut NSError| {
            if let Some(reason) = failed(error) {
                eprintln!("Could not show a notification: {reason}");
            }
        });
        UNUserNotificationCenter::currentNotificationCenter()
            .addNotificationRequest_withCompletionHandler(&request, Some(&delivered));
    }
}

#[cfg(target_os = "linux")]
mod system {
    use super::AppHandle;
    use notify_rust::{Hint, Notification};

    /// Each notification waits for its own click.
    pub fn listen(_app: &AppHandle) {}

    pub fn show(app: &AppHandle, title: String) {
        let app = app.clone();
        // Waiting for the click blocks, until the notification closes.
        std::thread::spawn(move || {
            let shown = Notification::new()
                .appname("Alarmony")
                .icon("alarmony")
                .summary(&title)
                .hint(Hint::SuppressSound(true))
                .action("default", "Show")
                .show();
            match shown {
                Ok(handle) => handle.wait_for_action(|action| {
                    if action == "default" {
                        super::clicked(&app);
                    }
                }),
                Err(e) => eprintln!("Could not show a notification: {e}"),
            }
        });
    }
}

#[cfg(windows)]
mod system {
    use super::AppHandle;
    use tauri_winrt_notification::Toast;

    /// Each notification has its own click handler.
    pub fn listen(_app: &AppHandle) {}

    pub fn show(app: &AppHandle, title: String) {
        // The installer gives the Start menu shortcut this id, which Windows needs to show anything.
        let toast = Toast::new(&app.config().identifier).title(&title).sound(None);
        let app = app.clone();
        let shown = toast
            .on_activated(move |_| {
                super::clicked(&app);
                Ok(())
            })
            .show();
        if let Err(e) = shown {
            eprintln!("Could not show a notification: {e}");
        }
    }
}
