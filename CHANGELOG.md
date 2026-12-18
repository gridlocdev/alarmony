# Changelog

## Unreleased

- On a Mac with iCloud Drive, the first start now offers **Use iCloud Drive/Alarmony**, a folder at the top of iCloud Drive, instead of Documents/Alarmony. Linux, Windows and a Mac with iCloud Drive off still offer Documents/Alarmony. An Alarmony folder you already use is left where it is.
- **Edit Timer** and **Edit Alarm** now work the same way: there is a **Done** button and no Cancel, your changes are kept however you close the editor (Done, Escape or a click outside), and one Undo takes the whole edit back. A time or length that doesn't read keeps the editor open on Done, and is left as it was on Escape.
- **⌘↩** (**Ctrl+Enter** on Windows and Linux) saves or submits any open window from whichever field you are in, just like its main button. It does nothing while that button is greyed out, or when the button would overwrite something (**Keep Mine**, **Restore**).
- In Safari, Tab reaches every button, checkbox and menu, a button you click takes the keyboard, and Backspace with nothing selected no longer goes back a page.
- The desktop app is much smaller and uses less memory: it now runs on your system's own web view instead of bringing a copy of Chromium. Your clock, settings, snoozes and window place carry over the first time it starts. On a Mac it needs macOS 15.4 or later. macOS may ask once more whether Alarmony may show notifications, and if you had **Open at login** on, check it under **System Settings › General › Login Items**.
- If the page that rings your alarms stops, the desktop app keeps loading it again, once a minute after three quick tries. Before, it gave up after three.
- A ringing sound no longer breaks up while its tab is in the background.
- A snoozed alarm, including a one-time one, now counts as on until its snooze has rung and you stop it. Quitting asks first, and the desktop app keeps your Mac awake so the snooze rings.

## 1.0.0

- A world clock: add places by city name, rename them, and reorder them by key or by drag.
- Alarms with repeat days, a label, a sound and snooze. They ring until you stop them, on every running copy that has Ring on this device turned on; one missed while Alarmony was closed shows as a notice.
- A stopwatch with laps, and countdown timers with labels and presets, in the browser and as a desktop app. A timer without a label is named by its length ("5 min timer"), shows when it ends, and has **+1 min**, even once it is done.
- On the desktop, closing the window keeps Alarmony in the menu bar with the soonest timer's time left, Stop and Snooze while something rings, and Open at login. Alarms due during sleep ring on wake.
- Everything is saved to one `clock.json`: in a folder you pick on the desktop's first start, or in the browser's own storage. In Chrome and Edge the browser can use a folder too, and every browser can export and import `clock.json`.
- Changes made in another window, on another device or from the command line show up within 15 seconds and merge with yours; Alarmony asks only when both changed the same thing. A file from a newer Alarmony is shown read-only and left as it is.
- The `alarmony` command lists and changes clocks, alarms, timers, presets and the stopwatch from a terminal, with `--json` output.
- Every action is in the ⌘K command menu, on right-click and behind the ⋯ button on each timer, alarm and clock (⇧F10 from the keyboard), with the shortcuts under ⌘/. Undo and redo take back any change.
- Light and dark themes with AA contrast, and a 12- or 24-hour clock.
