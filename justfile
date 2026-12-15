# Alarmony — run `just` to list recipes.
set shell := ["bash", "-cu"]

app_name := "Alarmony"
release := "apps/desktop/release"

default:
    @just --list --unsorted

# ── Run (dev) ─────────────────────────────────────────────────────────────

# Web client dev server (http://localhost:5173). The page keeps clock.json in the browser's own storage.
[group('run')]
run-web:
    pnpm --filter @alarmony/web dev

# Desktop app in dev mode (builds the web client first).
[group('run')]
run-desktop: build-web
    pnpm --filter @alarmony/desktop start

# Desktop app with no window, Dock icon or sound, on throwaway data, answering requests on stdin, for automated checks.
[group('run')]
run-desktop-headless: build-desktop
    #!/usr/bin/env bash
    set -euo pipefail
    dir=$(mktemp -d "${TMPDIR:-/tmp}/alarmony-headless.XXXXXX")
    trap 'rm -rf "$dir"' EXIT
    echo "Throwaway data in $dir (removed on exit)"
    ALARMONY_HEADLESS=1 ALARMONY_USER_DATA="$dir" apps/desktop/src-tauri/target/debug/alarmony

# The command line on this checkout's code: just cli alarms --dir ~/Clock
[group('run')]
[no-cd]
[positional-arguments]
cli *args:
    node "{{ justfile_directory() }}/apps/cli/src/main.ts" "$@"

# ── Build and package ─────────────────────────────────────────────────────

# Build everything: the web client and the desktop app.
[group('build')]
build:
    pnpm build

# Build the web client into apps/web/dist.
[group('build')]
build-web:
    pnpm --filter @alarmony/web build

# Regenerate the app icon files in apps/desktop/build from assets/icon.svg (needs Inkscape; .icns needs macOS).
[group('build')]
icons:
    apps/desktop/scripts/make-icons.sh

# Build the desktop app for testing (a debug build, not packaged).
[group('build')]
build-desktop: build-web
    pnpm --filter @alarmony/desktop build:debug

# Package the desktop app for this OS into apps/desktop/release (.dmg and .zip on macOS).
[group('build')]
package-desktop: build-web
    pnpm --filter @alarmony/desktop package

# macOS: package the .app only (faster; for local testing).
[group('build')]
package-desktop-dir: build-web
    pnpm --filter @alarmony/desktop package --dir

# Package and install into /Applications (macOS). The old copy goes to the Trash.
[group('build')]
[macos]
install-desktop: package-desktop-dir
    #!/usr/bin/env bash
    set -euo pipefail
    target="/Applications/{{ app_name }}.app"
    built=$(ls -d "{{ release }}"/mac*/"{{ app_name }}.app" | head -1)
    # Anchored, so a shell command that merely mentions the path does not count.
    running() { pgrep -f "^$target/Contents/MacOS/" >/dev/null; }
    restart=""
    if running; then
      # Ask in a native dialog; Cancel (or Escape) makes osascript fail, and the install stops.
      if ! osascript >/dev/null 2>&1 <<'APPLESCRIPT'
    display dialog "{{ app_name }} is running. Quit it, install the new version and open it again? Unsaved work is saved first." with title "Install {{ app_name }}" buttons {"Cancel", "Install and Restart"} default button "Install and Restart" cancel button "Cancel" with icon caution
    APPLESCRIPT
      then
        echo "Not installed: {{ app_name }} is still running." >&2
        exit 1
      fi
      # A normal quit, so every window saves before it closes (the same as ⌘Q).
      osascript -e "tell application \"$target\" to quit" >/dev/null
      for _ in $(seq 60); do running || break; sleep 0.5; done
      if running; then
        echo "{{ app_name }} didn't quit (a window may be asking something). Quit it, then run this again." >&2
        exit 1
      fi
      echo "Quit {{ app_name }}."
      restart=1
    fi
    trashed=""
    if [ -d "$target" ]; then
      trashed="$HOME/.Trash/{{ app_name }} $(date '+%Y-%m-%d %H.%M.%S').app"
      mv "$target" "$trashed"
      echo "Moved the old app to the Trash."
    fi
    ditto "$built" "$target"
    lsregister=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister
    # Only the installed copy should answer "Open With" for the app's file types.
    "$lsregister" -u "$PWD/$built" 2>/dev/null || true
    if [ -n "$trashed" ]; then "$lsregister" -u "$trashed" 2>/dev/null || true; fi
    "$lsregister" -f "$target"
    echo "Installed $target"
    if [ -n "$restart" ]; then
      open "$target"
      echo "Reopened {{ app_name }}."
    fi

# ── Quality ───────────────────────────────────────────────────────────────

# Everything CI checks: format, lint, typecheck, tests, build, the desktop app's Rust code.
[group('quality')]
check:
    pnpm check

# Architecture rules only: layers, entry points, platform APIs, swallowed errors, file size. Part of `check`.
[group('quality')]
check-arch:
    pnpm vitest run test/architecture.test.ts

# Record today's architecture violations and exceptions (once, when adopting the rules; refuses after that).
[group('quality')]
arch-baseline:
    ARCH_BASELINE=write pnpm vitest run test/architecture.test.ts

# Redraw the save-session diagram in docs/architecture.md from the table in saveChart.ts.
[group('quality')]
diagram:
    WRITE_DIAGRAM=1 pnpm vitest run packages/ui/test/saveChart.test.ts -t "is drawn"

# Random-operation tests on many seeds (FUZZ_SEED=<n> just fuzz repeats one; FUZZ_SEED_BASE picks where to start).
[group('quality')]
fuzz runs="500":
    FUZZ_RUNS={{ runs }} pnpm vitest run -t random --testTimeout=0

# Browser scenarios against the built client, each in a fresh browser with empty storage.
[group('quality')]
[positional-arguments]
e2e *args: build-web
    pnpm exec playwright test -c e2e/playwright.config.ts --project=web "$@"

# The same scenarios on WebKit, the engine of Safari and of the desktop app on macOS and Linux.
[group('quality')]
[positional-arguments]
e2e-webkit *args: build-web
    pnpm exec playwright test -c e2e/playwright.config.ts --project=webkit "$@"

# Accept the current screenshots as the new baseline (macOS; look at the diff in .e2e-results first).
[group('quality')]
[positional-arguments]
e2e-update *args: build-web
    pnpm exec playwright test -c e2e/playwright.config.ts --project=web --update-snapshots "$@"

# Drive the app headlessly for a quick look: just drive cmd:"Stopwatch" key:Space shot:after aria
[group('quality')]
[positional-arguments]
drive *steps: build-web
    node e2e/drive.ts "$@"

# Long random runs on new seeds, on this machine: before a release, or while you're away. No CI minutes.
[group('quality')]
soak runs="1000": build-web
    #!/usr/bin/env bash
    # Both halves run even when the first fails, and the recipe fails if either did.
    set -uo pipefail
    status=0
    base=$(date +%s)
    echo "Seeds start at $base (FUZZ_SEED=<n> replays one)."
    FUZZ_RUNS={{ runs }} FUZZ_SEED_BASE=$base pnpm vitest run -t random --testTimeout=0 --silent=passed-only || status=1
    # Its own folder: a replay or the next soak clears .e2e-results, not this run's screenshots and traces.
    echo "Random-use failures keep their screenshots and traces in .e2e-soak/$base."
    FUZZ_RUNS=25 FUZZ_SEED_BASE=$base pnpm exec playwright test -c e2e/playwright.config.ts --project=web -g random --output=".e2e-soak/$base" || status=1
    exit $status

# Desktop checks: the built app, headless and silent, on throwaway data folders.
[group('quality')]
[positional-arguments]
e2e-desktop *args: build-desktop
    pnpm exec playwright test -c e2e/playwright.config.ts --project=desktop "$@"

# Run the tests once (pass a file or -t "name" to narrow them).
[group('quality')]
test *args:
    pnpm vitest run {{ args }}

# Run the tests in watch mode.
[group('quality')]
test-watch *args:
    pnpm vitest {{ args }}

# Lint with ESLint.
[group('quality')]
lint:
    pnpm lint

# Typecheck every package.
[group('quality')]
typecheck:
    pnpm typecheck

# Format every file, the Rust code too.
[group('quality')]
fmt:
    pnpm format
    cd apps/desktop/src-tauri && cargo fmt

# Check formatting without changing anything.
[group('quality')]
fmt-check:
    pnpm format:check

# ── Housekeeping ──────────────────────────────────────────────────────────

# Install dependencies (pnpm via corepack).
[group('housekeeping')]
setup:
    corepack enable
    pnpm install

# Remove build output.
[group('housekeeping')]
clean:
    rm -rf apps/web/dist "{{ release }}" apps/desktop/src-tauri/gen
    cd apps/desktop/src-tauri && cargo clean -p alarmony
    find . -name '*.tsbuildinfo' -not -path '*/node_modules/*' -delete
    rm -rf .e2e-results .e2e-report .e2e-soak .types-e2e

# Remove build output and every node_modules (run `just setup` after).
[group('housekeeping')]
clean-all: clean
    find . -name node_modules -type d -prune -exec rm -rf {} +

# Earlier names, kept so nothing that uses them breaks.
alias web := run-web
alias desktop := run-desktop
alias package := package-desktop
