# Changelog

## 2.0.0

### Before you update

- **The Mac app needs macOS 15.4 or later.** It was macOS 13. On an older macOS, stay on Alarmony 1.1.0.
- **On Windows, uninstall the old version before you install this one.** The new installer doesn't replace it, so you would end up with two copies of Alarmony. Uninstalling the old one keeps your settings and files.
- **macOS may ask again about notifications.** The first time something rings, macOS may ask once more whether Alarmony may show notifications. Choose **Allow** to keep them.
- **Check Open at login if you had it on.** On a Mac, look under **System Settings › General › Login Items**. On Windows, turn **Open at login** off and on again in Alarmony's Settings, so that it starts this version.
- **On Linux, the AppImage needs Ubuntu 22.04 or a system at least as new.**
- If you build the desktop app yourself, you now need [Rust](https://rustup.rs) 1.94 or newer and [what Tauri needs on your system](https://tauri.app/start/prerequisites/).

### What's new

- **Find out what a key does.** In the Keyboard Shortcuts window (**⌘/**), click **Press a Shortcut…** and press any key: the window shows which command it runs, without running it. Press Esc or click **Stop** to finish. It also stops by itself after 30 seconds without a key.
- **Keep your clock in iCloud Drive.** On a Mac with iCloud Drive, the first start now offers **Use iCloud Drive/Alarmony**, a folder at the top of iCloud Drive, instead of Documents/Alarmony. Linux, Windows and a Mac with iCloud Drive off still offer Documents/Alarmony. An Alarmony folder you already use is left where it is.
- **⌘↩ saves from any field.** **⌘↩** (**Ctrl+Enter** on Windows and Linux) saves or submits any open window from whichever field you are in, just like its main button. It does nothing while that button is greyed out, or when the button would overwrite something (**Keep Mine**, **Restore**).

### Improvements

- **A much smaller desktop app that uses less memory.** It now runs on your system's own web view instead of bringing a copy of Chromium. Your clock, settings, snoozes and window place carry over the first time it starts.
- **Editing a timer and an alarm works the same way.** **Edit Timer** and **Edit Alarm** have a **Done** button and no Cancel. Your changes are kept however you close the editor (Done, Escape or a click outside), and one Undo takes the whole edit back. A time or length that doesn't read keeps the editor open on Done, and is left as it was on Escape.
- **You can always see where the keyboard is.** The selected clock, alarm or timer shows a focus ring, the arrow keys move the selection and the ring together, and closing a dialog puts the keyboard back on the selected item.
- **Controls match the rest of the app.** Dropdowns, checkboxes and the volume slider have Alarmony's own look in light and dark.
- **Easier to see what is on.** The selected tab is filled with the accent colour. In dark mode, an alarm switch that is off shows clearly, and so does the ring on a timer that isn't running.
- **Empty tabs say what goes there.** World Clock, Alarms and Timers each have one line about what you can add and the key that adds it.
- **Clearer names.** A one-time alarm that has rung or is off says **Once** instead of "Never", a timer's menu says **Cancel Timer** instead of "Cancel", and a timer or preset without a label has the same name everywhere, such as "25 min timer".
- **The ringing window says how long a snooze is.** The button reads "Snooze 9 min", for example, and a single alarm or timer is named once instead of twice.
- **Add Clock stays in place as you type.** It has a **Done** button, and says what to try when nothing matches.
- **Better on a phone.** Tab names stay on one line beside the **+**, and the right-click and command menus no longer show keyboard shortcuts on a touch screen.
- **Restore unsaved changes shows what you'd restore.** It lists the clocks, alarms and timers those changes are about.
- **The Keyboard Shortcuts window is easier to read.** Every key is written the same way, and long ones stay inside their column.
- **Small labels where they help.** The stopwatch dial names its grey lap hand once there are laps, and the desktop status bar says "Folder:" before the folder's name.
- **A file from a newer Alarmony tells you how to update.** The preset buttons look disabled, and the reason says to reload the page in a browser or get the latest desktop release.
- **Changes from elsewhere arrive sooner while the window is closed.** The desktop app looks for them every 15 seconds, where a hidden window used to wait a minute.
- **The desktop app keeps trying to recover.** If the page that rings your alarms stops, it is loaded again once a minute after three quick tries. Before, the app gave up after three.
- If you build Alarmony yourself, `just install-desktop` offers to quit a running Alarmony, installs the new version and opens it again.

### Bugs fixed

- A snoozed alarm, including a one-time one, now counts as on until its snooze has rung and you stop it. Quitting asks first, and the desktop app keeps your Mac awake so the snooze rings.
- A ringing sound no longer breaks up while its tab is in the background.
- In Safari, Tab reaches every button, checkbox and menu, a button you click takes the keyboard, and Backspace with nothing selected no longer goes back a page.
- With reduced motion on, menus and pop-ups take the keyboard as soon as they open.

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
