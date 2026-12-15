//! The menu bar icon (PRD §15): the soonest timer's time left beside it on macOS, and its menu.

use serde::Serialize;
use tauri::menu::{IsMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{TrayIcon, TrayIconBuilder};
use tauri::{AppHandle, Manager, Wry};

use crate::background::{TrayItem, TrayState, tray_menu};
use crate::{Desktop, lock, menu};

/// What the icon shows now.
#[derive(Default)]
pub struct Tray {
    pub state: TrayState,
    shown: Option<Shown>,
}

struct Shown {
    icon: TrayIcon,
    items: Vec<TrayItem>,
    /// The menu's items that can change, by their place in `items`.
    texts: Vec<Option<MenuItem<Wry>>>,
}

/// The icon as a headless run would have shown it.
#[derive(Serialize)]
pub struct Picture {
    title: String,
    tooltip: String,
    menu: Vec<TrayItem>,
}

pub fn picture(state: &TrayState) -> Picture {
    Picture { title: state.title.clone(), tooltip: state.tooltip(), menu: tray_menu(state) }
}

/// Shows `state`. Call on the main thread. A headless run has no icon.
pub fn show(app: &AppHandle, state: TrayState) -> tauri::Result<()> {
    let desktop = app.state::<Desktop>();
    let mut tray = lock(&desktop.tray);
    if !desktop.headless {
        match &mut tray.shown {
            Some(shown) => shown.update(app, &state)?,
            none => *none = Some(Shown::new(app, &state)?),
        }
    }
    tray.state = state;
    Ok(())
}

type Built = (Menu<Wry>, Vec<Option<MenuItem<Wry>>>);

fn build(app: &AppHandle, items: &[TrayItem]) -> tauri::Result<Built> {
    let menu = Menu::new(app)?;
    let mut texts = Vec::new();
    for item in items {
        let text = match item {
            TrayItem::Separator => None,
            TrayItem::Text(text) => Some(MenuItem::new(app, menu::escaped(text), false, None::<&str>)?),
            TrayItem::Button { id, label, enabled } => {
                Some(MenuItem::with_id(app, *id, label, *enabled, None::<&str>)?)
            }
        };
        match &text {
            Some(item) => menu.append(item as &dyn IsMenuItem<Wry>)?,
            None => menu.append(&PredefinedMenuItem::separator(app)?)?,
        }
        texts.push(text);
    }
    Ok((menu, texts))
}

impl Shown {
    fn new(app: &AppHandle, state: &TrayState) -> tauri::Result<Self> {
        let items = tray_menu(state);
        let (menu, texts) = build(app, &items)?;
        let icon = TrayIconBuilder::new()
            // Black and clear: macOS draws it to go with a light or dark menu bar.
            .icon_templated(tauri::include_image!("../build/trayTemplate@2x.png"))
            .menu(&menu)
            .show_menu_on_left_click(cfg!(target_os = "macos"))
            .tooltip(state.tooltip())
            .build(app)?;
        #[cfg(target_os = "macos")]
        {
            icon.with_inner_tray_icon(|icon| icon.ns_status_item().map(|item| macos::style(&item)))?;
            icon.set_title(Some(&state.title))?;
        }
        Ok(Self { icon, items, texts })
    }

    /// A menu with the same lines gets new text in them, so one that is open goes on counting down.
    fn update(&mut self, app: &AppHandle, state: &TrayState) -> tauri::Result<()> {
        #[cfg(target_os = "macos")]
        self.icon.set_title(Some(&state.title))?;
        self.icon.set_tooltip(Some(state.tooltip()))?;
        let items = tray_menu(state);
        let same_line = |(a, b): (&TrayItem, &TrayItem)| match (a, b) {
            (TrayItem::Text(_), TrayItem::Text(_)) => true,
            (a, b) => a == b,
        };
        if items.len() == self.items.len() && items.iter().zip(&self.items).all(same_line) {
            for ((new, old), item) in items.iter().zip(&self.items).zip(&self.texts) {
                if let (TrayItem::Text(text), Some(item)) = (new, item)
                    && new != old
                {
                    item.set_text(menu::escaped(text))?;
                }
            }
        } else {
            let (menu, texts) = build(app, &items)?;
            self.icon.set_menu(Some(menu))?;
            self.texts = texts;
        }
        self.items = items;
        Ok(())
    }
}

#[cfg(target_os = "macos")]
mod macos {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSFont, NSFontWeightRegular, NSStatusItem};
    use objc2_foundation::NSSize;

    /// The picture is drawn for 16 points, and digits of one width keep the icon still while it counts down.
    pub fn style(item: &NSStatusItem) {
        let Some(button) = MainThreadMarker::new().and_then(|main| item.button(main)) else { return };
        if let Some(image) = button.image() {
            image.setSize(NSSize::new(16.0, 16.0));
            button.setImage(Some(&image));
        }
        // SAFETY: a constant of AppKit. A size of 0 is the system's own.
        let weight = unsafe { NSFontWeightRegular };
        button.setFont(Some(&NSFont::monospacedDigitSystemFontOfSize_weight(0.0, weight)));
    }
}
