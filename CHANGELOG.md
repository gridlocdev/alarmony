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

## 1.1.0

Alarmony in Firefox and Safari can now open a folder and show the clock in it, and the browser version starts even when the browser won't give it storage.

### What's new

- **Open Folder… in Firefox and Safari.** Pick a folder that holds `clock.json` and Alarmony shows it read-only: every timer, alarm and clock is there, its alarms and timers ring with **Stop** and **Snooze**, and **Export clock.json…** works. These browsers can't write to a folder, so the buttons and commands that would change it are disabled, and pointing at one says why. The desktop app can change it. **Use This Browser's Storage** goes back to the clock kept in the browser, which is left as it was.

### Bugs fixed

- Alarmony starts in a browser whose private storage refuses to open, such as some private windows, instead of showing "Alarmony couldn't start". The clock is kept for that tab, and a notice says nothing is saved after the tab closes.
- A file saved by a newer Alarmony now shows the commands that would change it as disabled, with the reason, instead of refusing them after you choose them.

## 1.0.0

The first release of Alarmony, a clock app for your desktop and your browser: timers, a stopwatch, alarms and a world clock, plus an `alarmony` command for the terminal. Everything lives in one plain `clock.json` in a folder you choose, so you can back it up, sync it, or read it with other tools.

### What's new

- **Timers.** Run as many as you like at once. Type a length the way you'd say it (`5`, `1h30m`, `25:00`), or start one in a click from your presets or 1, 3, 5 and 10 minutes. Each card shows a ring that empties, when it ends, and **Pause**, **Cancel** and **+1 min**. A timer without a label is named by its length, such as "5 min timer".
- **Alarms.** Pick a time, the days it repeats, a label, one of eight sounds and whether it can snooze. An alarm with no days rings once, then turns itself off. Alarms follow your wall clock across time zones and daylight saving changes.
- **A stopwatch with laps.** The fastest and slowest laps are marked once there are three, and the stopwatch keeps running when you close the window.
- **A world clock.** Add places by city, region or abbreviation (`Tokyo`, `EST`), see each one's time on an analog face or in a list, and how far ahead or behind you it is.
- **Ringing that's hard to miss.** The sound grows louder over 30 seconds, with **Stop** and **Snooze** in the window and a system notification. Anything that came due while Alarmony was closed rings if it was in the last 10 minutes, and leaves a "Missed" notice if it's older.
- **Runs in the menu bar.** On the desktop, closing the window keeps Alarmony running so alarms still ring. The menu bar shows the soonest timer's time left, and its menu has **Stop** and **Snooze** while something rings. **Open at login** is in Settings.
- **One file, shared safely.** Every change saves at once to `clock.json`. Put its folder in a synced folder to share your clock between computers. Changes from another window, device or the command line show up within 15 seconds and merge with yours; Alarmony asks only when both changed the same thing. In Chrome and Edge the browser version can use a folder too, and every browser can export and import `clock.json`.
- **The `alarmony` command.** List and change clocks, alarms, timers, presets and the stopwatch from a terminal or a script, with `--json` output. `alarmony timer start 10m --wait` counts down in the terminal. The command runs from the source code for now (`just cli timers`).
- **Keyboard first.** Every action is in the **⌘K** command menu, on right-click and behind the ⋯ button on each timer, alarm and clock, with every shortcut listed under **⌘/**. **⌘Z** takes back any change, even one made elsewhere.
- **Light and dark themes.** Alarmony follows the system, or pick one in Settings, along with a 12- or 24-hour clock. Animations turn off when your system asks for reduced motion.
