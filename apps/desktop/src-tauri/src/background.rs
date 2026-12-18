//! Running in the background (PRD §15): what the menu bar icon shows, what the app remembers about the questions it
//! asks when the window closes or the app quits, and when a page that crashed is loaded again.

use serde::{Deserialize, Serialize};
use serde_json::Value;
#[cfg(any(target_os = "macos", test))]
use std::time::{Duration, Instant};

use crate::menu;

/// The longest line the menu takes from the page, and the most timers it lists.
const LINE: usize = 120;
const TIMERS: usize = 20;

/// What the page says the menu bar icon shows (`TrayState` in packages/ui).
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct TrayState {
    /// The soonest running timer's time left ("9:41"), or nothing.
    pub title: String,
    pub ringing: bool,
    pub can_snooze: bool,
    /// "Next: Wake up, 7:00 AM".
    pub next: Option<String>,
    /// One line per running timer: "Bread, 9:41 left".
    pub timers: Vec<String>,
    /// An alarm is on or a timer runs: quitting asks first, and the computer stays awake to ring.
    pub armed: bool,
}

fn line(value: &Value) -> Option<String> {
    value.as_str().map(|text| text.chars().take(LINE).collect())
}

impl TrayState {
    /// The page's state, or None when it isn't one. Lines are cut short.
    pub fn parse(raw: &Value) -> Option<Self> {
        Some(Self {
            title: line(&raw["title"])?,
            ringing: raw["ringing"] == true,
            can_snooze: raw["canSnooze"] == true,
            next: line(&raw["next"]),
            timers: raw["timers"].as_array()?.iter().filter_map(line).take(TIMERS).collect(),
            armed: raw["armed"] == true,
        })
    }

    pub fn tooltip(&self) -> String {
        if self.title.is_empty() { "Alarmony".into() } else { format!("Alarmony · {}", self.title) }
    }
}

/// A line of the icon's menu.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum TrayItem {
    Separator,
    /// Information, not a button.
    Text(String),
    Button {
        id: &'static str,
        label: &'static str,
        enabled: bool,
    },
}

/// Stop and Snooze while something rings, the next alarm, running timers with their time left, then Show Alarmony,
/// Pause All Timers, Settings… and Quit Alarmony.
pub fn tray_menu(state: &TrayState) -> Vec<TrayItem> {
    use TrayItem::{Button, Separator, Text};
    let button = |id, label| Button { id, label, enabled: true };
    let mut items = Vec::new();
    if state.ringing {
        items.push(button("ringing.stop", "Stop"));
        if state.can_snooze {
            items.push(button("ringing.snooze", "Snooze"));
        }
        items.push(Separator);
    }
    items.extend(state.next.iter().chain(&state.timers).cloned().map(Text));
    if state.next.is_some() || !state.timers.is_empty() {
        items.push(Separator);
    }
    items.extend([
        button(menu::SHOW, "Show Alarmony"),
        Button { id: "timer.pauseAll", label: "Pause All Timers", enabled: !state.timers.is_empty() },
        button(menu::SETTINGS, "Settings…"),
        Separator,
        button(menu::QUIT, "Quit Alarmony"),
    ]);
    items
}

/// The questions the app may stop asking, kept in `prefs.json`.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Prefs {
    /// Closing the window first says that Alarmony keeps running.
    pub close_note: bool,
    /// Quitting while something would ring asks first.
    pub ask_before_quit: bool,
}

impl Prefs {
    /// Anything that isn't there or isn't a yes or no is a yes.
    pub fn parse(raw: &Value) -> Self {
        Self {
            close_note: raw["closeNote"].as_bool().unwrap_or(true),
            ask_before_quit: raw["askBeforeQuit"].as_bool().unwrap_or(true),
        }
    }
}

/// At most this many loads after the page crashes within `CRASH_WINDOW`; past that it is left to the user.
#[cfg(any(target_os = "macos", test))]
const CRASH_RELOADS: usize = 3;
#[cfg(any(target_os = "macos", test))]
const CRASH_WINDOW: Duration = Duration::from_secs(60);

/// How long to wait before loading the page again after it crashed at `now`, given when it crashed before. Alarms and
/// timers ring from the page, so a dead page in a hidden window would miss them without a word. One that keeps crashing
/// is tried once a minute. Only macOS tells the app that the page crashed.
#[cfg(any(target_os = "macos", test))]
pub fn wait_after_crash(crashes: &mut Vec<Instant>, now: Instant) -> Duration {
    crashes.retain(|&t| now.duration_since(t) < CRASH_WINDOW);
    crashes.push(now);
    if crashes.len() <= CRASH_RELOADS { Duration::ZERO } else { CRASH_WINDOW }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn labels(state: &TrayState) -> Vec<String> {
        let items = tray_menu(state).into_iter().map(|item| match item {
            TrayItem::Separator => "-".into(),
            TrayItem::Text(text) => format!("({text})"),
            TrayItem::Button { label, enabled, .. } => {
                format!("{label}{}", if enabled { "" } else { " (off)" })
            }
        });
        items.collect()
    }

    #[test]
    fn the_menu_always_offers_show_settings_and_quit() {
        let quiet = ["Show Alarmony", "Pause All Timers (off)", "Settings…", "-", "Quit Alarmony"];
        assert_eq!(labels(&TrayState::default()), quiet);
    }

    #[test]
    fn the_next_alarm_and_the_running_timers_come_first() {
        let state = TrayState {
            next: Some("Next: Wake up, 7:00 AM".into()),
            timers: vec!["Bread, 9:41 left".into()],
            ..Default::default()
        };
        let all = [
            "(Next: Wake up, 7:00 AM)",
            "(Bread, 9:41 left)",
            "-",
            "Show Alarmony",
            "Pause All Timers",
            "Settings…",
            "-",
            "Quit Alarmony",
        ];
        assert_eq!(labels(&state), all);
    }

    #[test]
    fn stop_and_snooze_come_first_while_something_rings() {
        let ringing = TrayState { ringing: true, can_snooze: true, ..Default::default() };
        assert_eq!(labels(&ringing)[..3], ["Stop", "Snooze", "-"]);
        let timer = TrayState { ringing: true, ..Default::default() };
        assert_eq!(labels(&timer)[..2], ["Stop", "-"]);
    }

    #[test]
    fn the_pages_state_is_checked_and_its_lines_cut_short() {
        let sent = json!({
            "title": "9:41", "ringing": "yes", "canSnooze": true, "next": "é".repeat(500),
            "timers": vec![json!("Bread"); 30].into_iter().chain([json!(4)]).collect::<Vec<_>>(), "armed": true,
        });
        let state = TrayState::parse(&sent).unwrap();
        assert_eq!((state.ringing, state.can_snooze, state.armed), (false, true, true));
        assert_eq!(state.next.unwrap().chars().count(), LINE);
        assert_eq!(state.timers.len(), TIMERS);
        for bad in [json!(null), json!("x"), json!({ "title": 3, "timers": [] }), json!({ "title": "x" })] {
            assert_eq!(TrayState::parse(&bad), None);
        }
        assert_eq!(TrayState { title: "9:41".into(), ..Default::default() }.tooltip(), "Alarmony · 9:41");
        assert_eq!(TrayState::default().tooltip(), "Alarmony");
    }

    #[test]
    fn questions_are_asked_unless_the_file_says_not_to() {
        let all = Prefs { close_note: true, ask_before_quit: true };
        for raw in [json!(null), json!([]), json!({ "closeNote": "no" })] {
            assert_eq!(Prefs::parse(&raw), all);
        }
        let quiet = Prefs { close_note: false, ..all };
        assert_eq!(Prefs::parse(&json!({ "closeNote": false })), quiet);
        assert_eq!(Prefs::parse(&serde_json::to_value(quiet).unwrap()), quiet);
    }

    #[test]
    fn a_page_that_keeps_crashing_is_loaded_three_times_at_once_then_once_a_minute() {
        let start = Instant::now();
        let mut crashes = Vec::new();
        let mut at = |s| wait_after_crash(&mut crashes, start + Duration::from_secs(s)).as_secs();
        assert_eq!([at(0), at(1), at(2), at(3)], [0, 0, 0, 60]);
        assert_eq!(at(70), 0);
    }
}
