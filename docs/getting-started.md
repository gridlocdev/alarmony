# Getting started

Alarmony runs in your browser or as a desktop app.

## Use it in your browser

Open [gridloc.dev/apps/alarmony](https://gridloc.dev/apps/alarmony/). Your clock is kept in that browser's storage; in Chrome and Edge, **Open Folder…** (**⌘O**) keeps it in a folder instead, and in Firefox and Safari it shows a folder's clock read-only. Keep the tab open for alarms and timers to ring.

## Download

Get the desktop app from the [latest release](https://github.com/gridlocdev/alarmony/releases/latest):

| System                | File                                       |
| --------------------- | ------------------------------------------ |
| macOS (Apple silicon) | `Alarmony-<version>-mac-arm64.dmg`         |
| macOS (Intel)         | `Alarmony-<version>-mac-x64.dmg`           |
| Windows               | `Alarmony-<version>-win-x64.exe`           |
| Linux                 | `Alarmony-<version>-linux-x86_64.AppImage` |

The macOS app isn't notarized by Apple, so the first time you open it macOS refuses. Open **System Settings → Privacy & Security** and click **Open Anyway** next to Alarmony. On Windows, choose **More info → Run anyway** if SmartScreen stops the installer. On Linux, make the AppImage executable (`chmod +x`) and run it.

## Run it from source

You need Node 22.18 or later, pnpm (through `corepack enable`) and [just](https://github.com/casey/just).

```bash
just setup         # corepack enable, then pnpm install
just run-web       # the web app on http://localhost:5173
just run-desktop   # the desktop app
just cli timers    # the alarmony command, from source (just cli man lists every command)
```

## Where your data is kept

| Runs as | File |
| --- | --- |
| Desktop | `clock.json` in the folder you pick on first start (`iCloud Drive/Alarmony`, `Documents/Alarmony` without iCloud Drive, or your own), or the one `ALARMONY_FOLDER` names |
| Browser | The browser's private storage for the site, or in Chrome and Edge a folder you pick with Open Folder… (⌘O); Firefox and Safari open a folder read-only |

It is plain JSON, so you can back it up or sync the folder. In a browser, Export clock.json… and Import clock.json… in the ⌘K menu save and restore a copy. Each device keeps its own settings (theme, time format, volume, whether it rings) and its own record of what it has rung, so two computers sharing the folder never ring each other's timers twice.

## Timers in the browser

A browser plays sound only after you click or press a key on the page, so a timer that finishes before then shows the ringing sheet and asks for a click. A tab in the background can ring up to a minute late. The desktop app has neither limit.

## First run

Alarmony opens on Timers, or on the tab you had open last time. Press `N` to start a timer, `⌘2` for the stopwatch, and `⌘/` to see every shortcut.
