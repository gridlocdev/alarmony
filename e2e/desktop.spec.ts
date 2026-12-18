// Desktop checks: the built app starts headless (no window, Dock icon, sound or system dialog) on a throwaway folder.
// `just e2e-desktop` builds it first. The throwaway folder matters: the app must never open the owner's real clock.json.
// What the page itself does is covered by the `webkit` and `web` projects.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DesktopApp, type Answer } from './desktopApp.ts';
import { expect, test } from './fixtures.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CLI = path.join(ROOT, 'apps/cli/bin/alarmony.mjs');
const PROFILE = fileURLToPath(new URL('./fixtures/electron-profile', import.meta.url));
const MAC = process.platform === 'darwin';

const CLOCK = {
  format: 1,
  clocks: [],
  alarms: [],
  presets: [],
  timers: [{ id: 't-desk', label: 'Bread', ms: 600_000, state: 'idle', endsAt: null, leftMs: null }],
  stopwatch: { state: 'idle', startedAt: null, elapsedMs: 0, laps: [] },
};

/** A timer that rings `seconds` from now. */
const running = (seconds: number, label = 'Egg') => ({
  id: `t-${label}`,
  label,
  ms: 600_000,
  state: 'running',
  endsAt: new Date(Date.now() + seconds * 1000).toISOString(),
  leftMs: null,
});

let data: string;
let folder: string;
let app: DesktopApp;

/** Starts the app headless on the test's own data folder, and waits until it has drawn. */
async function launch(extra: NodeJS.ProcessEnv = {}): Promise<void> {
  const own = { ALARMONY_HEADLESS: '1', ALARMONY_USER_DATA: data, ALARMONY_FOLDER: folder };
  app = new DesktopApp({ ...process.env, ...own, ...extra });
  await drawn();
}

const writeClock = (clock: object) =>
  writeFileSync(path.join(folder, 'clock.json'), `${JSON.stringify(clock, null, 2)}\n`);
const savedClock = () =>
  JSON.parse(readFileSync(path.join(folder, 'clock.json'), 'utf8')) as {
    format: number;
    timers: { label: string; state: string; endsAt: string | null }[];
  };
const exists = (selector: string) => app.evaluate((s) => document.querySelector(s) !== null, selector);
const drawn = () => expect.poll(() => exists('[role=tablist]'), 'the page has drawn').toBe(true);
const text = (selector = 'body') =>
  app.evaluate((s) => document.querySelector<HTMLElement>(s)?.innerText ?? '', selector);
const dialog = () => text('[role=dialog] h2, [role=alertdialog] h2');
const tab = () => text('[role=tab][aria-selected=true]');
const key = (name: string) => app.evaluate((k) => localStorage.getItem(k), name);
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Presses the first button or tab whose name starts with `name`, once there is one. */
async function press(name: string, within = 'body'): Promise<void> {
  const pressed = () =>
    app.evaluate(
      ([scope, start]) => {
        const all = [...document.querySelectorAll<HTMLElement>(`:is(${scope}) :is(button, [role=tab])`)];
        const found = all.find((el) => (el.ariaLabel ?? el.innerText).trim().startsWith(start!));
        found?.click();
        return found !== undefined;
      },
      [within, name],
    );
  await expect.poll(pressed, `a button named ${name}`).toBe(true);
}

/** Opens the timer's editor and types a new name, without saving it. */
async function typeName(name: string): Promise<void> {
  await press('Timers');
  await expect.poll(() => exists('[data-nav][data-id="t-desk"]')).toBe(true);
  await app.evaluate(() => document.querySelector<HTMLElement>('[data-nav][data-id="t-desk"]')!.focus());
  await app.clickMenu('timer.edit');
  await expect.poll(dialog).toBe('Edit Timer');
  await app.evaluate((value) => {
    const field = [...document.querySelectorAll<HTMLInputElement>('[role=dialog] input')].find(
      (el) => el.value === 'Bread',
    )!;
    field.focus();
    field.select();
    document.execCommand('insertText', false, value);
  }, name);
}

/** What a bridge call answers, or the message of its error. */
const bridge = (call: string, ...args: unknown[]) =>
  app.evaluate(
    async ([name, given]) => {
      const native = (
        globalThis as unknown as { alarmonyNative: Record<string, (...a: unknown[]) => unknown> }
      ).alarmonyNative;
      try {
        return await native[name]!(...given);
      } catch (e) {
        return e instanceof Error ? `Error: ${e.message}` : 'not an Error';
      }
    },
    [call, args] as [string, unknown[]],
  );

/** What the page was told and what it played (muted). */
interface Heard {
  /** When the app called the page. */
  beats: number[];
  /** How often it was told that the computer woke. */
  wakes: number;
  /** When the first note starts, as the page scheduled it. */
  soundAt: number | null;
  /** The sound engine's state, and whether anything but silence came out of it. */
  state: string | null;
  loud: boolean;
}

/** Notes every beat, and every note the page starts. */
const listen = () =>
  app.evaluate(() => {
    const g = globalThis as unknown as {
      heard: Heard;
      alarmonyNative: { onBeat(fn: () => void): void; onWake(fn: () => void): void };
    };
    g.heard = { beats: [], wakes: 0, soundAt: null, state: null, loud: false };
    g.alarmonyNative.onBeat(() => g.heard.beats.push(Date.now()));
    g.alarmonyNative.onWake(() => g.heard.wakes++);
    for (const { prototype } of [OscillatorNode, AudioBufferSourceNode]) {
      const start = prototype.start as (...args: number[]) => void;
      prototype.start = function (this: AudioScheduledSourceNode, when = 0, ...rest: number[]) {
        g.heard.soundAt ??= Date.now() + Math.max(0, when - this.context.currentTime) * 1000;
        start.call(this, when, ...rest);
      };
    }
  });

const heard = () =>
  app.evaluate(() => {
    const g = globalThis as unknown as {
      heard: Heard;
      checkedSound?: { ctx: AudioContext; meter: AnalyserNode };
    };
    if (g.checkedSound) {
      const wave = new Float32Array(g.checkedSound.meter.fftSize);
      g.checkedSound.meter.getFloatTimeDomainData(wave);
      g.heard.loud ||= wave.some((v) => v !== 0);
      g.heard.state = g.checkedSound.ctx.state;
    }
    return g.heard;
  });

/** Waits for sound that comes out, and checks that it started within 3 s of `due`. */
async function rangAt(due: number, timeout = 5000): Promise<void> {
  await expect.poll(async () => (await heard()).loud, { timeout, message: 'sound plays' }).toBe(true);
  const { soundAt, state } = await heard();
  expect(state).toBe('running');
  expect(soundAt! - due, 'it rang too early').toBeGreaterThanOrEqual(-50);
  expect(soundAt! - due, 'how late it rang').toBeLessThan(3000);
}

/** The app has gone on calling the page, with no gap a ring could fall into. */
async function beatsKept(): Promise<void> {
  const { beats } = await heard();
  expect(beats.length, 'the app calls the page').toBeGreaterThan(1);
  const gaps = beats.slice(1).map((at, n) => at - beats[n]!);
  expect(Math.max(...gaps), 'the longest the page went without a beat').toBeLessThan(3000);
}

/** The app's own claims on the Mac staying awake. */
const claims = () =>
  execFileSync('pmset', ['-g', 'assertions'], { encoding: 'utf8' })
    .split('\n')
    .filter((line) => line.includes(`pid ${app.process.pid}(`))
    .join('\n');

test.beforeEach(() => {
  // realpath: macOS's temp folder is behind a symlink, and the app may report the real path.
  data = realpathSync(mkdtempSync(path.join(tmpdir(), 'alarmony-e2e-')));
  folder = path.join(data, 'clock');
  mkdirSync(folder);
  writeClock(CLOCK);
});

test.afterEach(async () => {
  await app.end();
  chmodSync(folder, 0o700);
  rmSync(data, { recursive: true, force: true });
  // The web view keeps a store for each data folder, named for it (`check_storage` in window.rs): remove this one's.
  if (MAC) {
    const hex = createHash('sha256').update(data).digest('hex');
    const id = [0, 8, 12, 16, 20].map((at, i) => hex.slice(at, [8, 12, 16, 20, 32][i])).join('-');
    const store = path.join(homedir(), 'Library/WebKit/alarmony/WebsiteDataStore', id);
    rmSync(store, { recursive: true, force: true });
  }
});

test.describe('Keeping your data', () => {
  test('the desktop app opens clock.json in its folder and saves there', async () => {
    await launch();
    await app.evaluate(() => {
      const w = globalThis as { problems?: string[] };
      w.problems = [];
      addEventListener('error', (e) => w.problems!.push(e.message));
      addEventListener('unhandledrejection', (e) => w.problems!.push(String(e.reason)));
      addEventListener('securitypolicyviolation', (e) => w.problems!.push(`CSP: ${e.violatedDirective}`));
    });
    await press('Timers');
    await expect.poll(text).toContain('Bread');
    await press('Start', 'main, .al-panel');
    await expect.poll(() => savedClock().timers[0]!.state).toBe('running');
    const info = await app.window();
    expect(info.visible, 'no window shows on the screen').toBe(false);
    expect([info.width, info.height]).toEqual([1100, 760]);
    expect(await app.evaluate(() => (globalThis as { problems?: string[] }).problems)).toEqual([]);
    expect(app.stderr).toBe('');
  });

  test('⌘↩ saves an open editor in the desktop app too', async () => {
    test.skip(!MAC, 'sends a macOS key event');
    await launch();
    await typeName('Rolls');
    await app.command(36, '\r');
    await expect.poll(() => savedClock().timers[0]!.label).toBe('Rolls');
    await expect.poll(dialog).toBe('');
  });

  for (const [from, quit] of [
    ['the menu bar', () => app.quit()],
    ['the Dock', () => app.request('terminate').catch(() => null)],
  ] as const) {
    test(`Quit from ${from} waits for the page to save an open editor, then exits`, async () => {
      test.skip(from === 'the Dock' && !MAC, 'other systems have no Dock');
      await launch();
      await typeName('Rolls');
      await wait(500);
      // The typed name is only in the open editor. Quitting asks the page to save and waits for its answer.
      expect(savedClock().timers[0]!.label).toBe('Bread');
      await quit();
      expect(await app.exited).toBe(0);
      expect(savedClock().timers[0]!.label).toBe('Rolls');
    });

    test(`what Quit from ${from} couldn’t save is offered at the next start`, async () => {
      test.skip(from === 'the Dock' && !MAC, 'other systems have no Dock');
      test.skip(process.platform === 'win32', 'folder permissions work another way there');
      await launch();
      await typeName('Rolls');
      chmodSync(folder, 0o500);
      const kept = () =>
        app.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('alarmony.unsaved')));
      expect(await kept(), 'nothing is kept before the quit').toEqual([]);
      await quit();
      expect(await app.exited).toBe(0);
      expect(savedClock().timers[0]!.label).toBe('Bread');
      chmodSync(folder, 0o700);
      await launch();
      await expect.poll(dialog).toBe('Restore unsaved changes?');
      await press('Restore', '[role=dialog], [role=alertdialog]');
      await expect.poll(() => savedClock().timers[0]!.label).toBe('Rolls');
    });
  }

  test('the page has one bridge, which reaches only clock.json', async () => {
    await launch();
    const { version } = JSON.parse(readFileSync(path.join(ROOT, 'apps/desktop/package.json'), 'utf8'));
    const page = await app.evaluate(() => ({
      version: (globalThis as unknown as { alarmonyNative: { version: string } }).alarmonyNative.version,
      node: typeof (globalThis as { require?: unknown }).require,
    }));
    expect(page).toEqual({ version, node: 'undefined' });
    const before = readFileSync(path.join(folder, 'clock.json'), 'utf8');
    expect(await bridge('load')).toMatchObject({ text: before, folder });
    expect(await bridge('save', 'x', 'an old version')).toEqual({ ok: false, reason: 'conflict' });
    expect(readFileSync(path.join(folder, 'clock.json'), 'utf8')).toBe(before);
    // Tauri's own commands (files, shell, windows) aren't open to the page, and a copy's name can't be a path.
    const other = await app.evaluate(async () => {
      const { invoke } = (
        globalThis as unknown as Record<string, { invoke(c: string, a?: object): Promise<unknown> }>
      ).__TAURI_INTERNALS__!;
      const tried: [string, object?][] = [
        ['plugin:dialog|open'],
        ['plugin:opener|open_url'],
        ['plugin:window|close'],
        ['save_copy', { text: 'x', name: '../out' }],
      ];
      return Promise.all(
        tried.map(([name, args]) =>
          invoke(name, args).then(
            () => 'ran',
            () => 'refused',
          ),
        ),
      );
    });
    expect(other).toEqual(['refused', 'refused', 'refused', 'refused']);
  });

  test('an unreadable clock.json is kept under another name', async () => {
    writeFileSync(path.join(folder, 'clock.json'), '{ not json');
    await launch();
    const name = /^clock unreadable \d{4}-\d\d-\d\d-\d{6}\.json$/;
    await expect
      .poll(() => readdirSync(folder).filter((file) => name.test(file)))
      .toEqual([expect.any(String)]);
    const copy = readdirSync(folder).find((file) => name.test(file))!;
    expect(readFileSync(path.join(folder, copy), 'utf8')).toBe('{ not json');
    await expect.poll(() => savedClock().format).toBe(1);
  });

  const firstStart = (...answers: Answer[]) =>
    new DesktopApp({
      ...process.env,
      ALARMONY_HEADLESS: '1',
      ALARMONY_USER_DATA: data,
      ALARMONY_FOLDER: '',
      ALARMONY_ANSWERS: JSON.stringify(answers),
    });
  const remembered = () => JSON.parse(readFileSync(path.join(data, 'folder.json'), 'utf8')).folder;

  test('the first start asks where to keep the clock, and remembers the folder', async () => {
    // Choose Folder…, Cancel there, and then the folder offered.
    app = firstStart({ button: 1 }, { button: 0 });
    await drawn();
    const asked = 'Where should Alarmony keep its clock?';
    expect((await app.log()).dialogs).toEqual([asked, 'Choose Folder', asked]);
    expect(remembered()).toBe(path.join(data, 'Alarmony'));
    await expect.poll(() => existsSync(path.join(data, 'Alarmony/clock.json'))).toBe(true);
    await app.quit();
    await app.exited;

    // The folder is gone: the next start says so, and makes nothing in its place.
    rmSync(path.join(data, 'Alarmony'), { recursive: true });
    app = firstStart({ button: 1 }, { folder });
    await drawn();
    expect((await app.log()).dialogs).toEqual([
      `The folder “${path.join(data, 'Alarmony')}” isn’t there any more.`,
      'Choose Folder',
    ]);
    expect(existsSync(path.join(data, 'Alarmony'))).toBe(false);
    expect(remembered()).toBe(folder);
    await expect.poll(text).toContain('Bread');
  });

  test('Quit at the first question leaves nothing behind', async () => {
    app = firstStart({ button: 2 });
    expect(await app.exited).toBe(0);
    expect(existsSync(path.join(data, 'folder.json'))).toBe(false);
    expect(existsSync(path.join(data, 'Alarmony'))).toBe(false);
  });

  test('Open Folder… shows the clock in another folder', async () => {
    const other = path.join(data, 'other');
    mkdirSync(other);
    const clock = { ...CLOCK, timers: [{ ...CLOCK.timers[0], label: 'Soup' }] };
    writeFileSync(path.join(other, 'clock.json'), JSON.stringify(clock));
    await launch();
    await app.answer({});
    await bridge('openFolder');
    await wait(300);
    expect(await text(), 'Cancel changes nothing').toContain('Bread');
    await app.answer({ folder: other });
    await bridge('openFolder');
    await expect.poll(text).toContain('Soup');
    expect(remembered()).toBe(other);
    expect((await app.log()).dialogs).toEqual(['Open Folder', 'Open Folder']);
  });

  test('settings and unsaved changes of the Electron version are taken over, once', async () => {
    const clock = JSON.parse(readFileSync(path.join(PROFILE, 'clock.json'), 'utf8')) as typeof CLOCK;
    writeClock(clock);
    for (const part of ['Local Storage', 'Preferences'])
      cpSync(path.join(PROFILE, part), path.join(data, part), { recursive: true });
    await launch();
    expect(JSON.parse((await key('alarmony.settings'))!)).toMatchObject({ theme: 'dark', showSeconds: true });
    expect(await tab()).toBe('Timers');
    await expect.poll(dialog).toBe('Restore unsaved changes?');
    await press('Discard', '[role=dialog], [role=alertdialog]');
    await app.evaluate(() => localStorage.setItem('alarmony.settings', '{"theme":"light"}'));
    await app.quit();
    await app.exited;

    await launch();
    expect(JSON.parse((await key('alarmony.settings'))!), 'what this version saved wins').toMatchObject({
      theme: 'light',
    });
    expect(await dialog()).toBe('');
  });
});

test.describe('Commands and shortcuts', () => {
  test("the native menu is built from the app's commands, and choosing an item runs it in the page", async () => {
    await launch();
    const items = async () => (await app.menu()).flatMap((menu) => menu.items);
    await expect.poll(async () => (await items()).some((label) => label.startsWith('Stopwatch'))).toBe(true);
    const menus = (await app.menu()).map((menu) => menu.menu);
    if (MAC) expect(menus[0]).toBe('Alarmony');
    expect(menus).toEqual(expect.arrayContaining(['File', 'Edit', 'View', 'Window', 'Help']));
    await app.clickMenu('view.stopwatch');
    await expect.poll(tab).toBe('Stopwatch');
  });

  test('a ⌘ key the page and the menu bar both know runs once', async () => {
    test.skip(!MAC, 'sends a macOS key event');
    await launch();
    await expect.poll(async () => (await app.menu()).length).toBeGreaterThan(2);
    await app.command(43, ',');
    await expect.poll(dialog).toBe('Settings');
    await wait(300);
    expect(await dialog()).toBe('Settings');
  });

  test('the toolbar moves the window, its controls don’t, and the traffic lights line up with them', async () => {
    test.skip(!MAC, 'other systems have a title bar');
    await launch();
    const middle = await app.evaluate(() => {
      const box = document.querySelector('[role=tab]')!.getBoundingClientRect();
      return box.y + box.height / 2;
    });
    expect(Math.abs((await app.window()).lights! - middle)).toBeLessThanOrEqual(1);
    await press('Timers');
    // A real click on the bare toolbar, then on the Stopwatch tab.
    await app.request('mouse', '300,24');
    await app.click('[role=tab]:nth-of-type(2)');
    await expect.poll(tab).toBe('Stopwatch');
    await app.evaluate(() => {
      const init = { clientX: 300, clientY: 24, detail: 2, button: 0, bubbles: true, cancelable: true };
      document.querySelector('.al-toolbar')!.dispatchEvent(new MouseEvent('mousedown', init));
    });
    await expect.poll(async () => (await app.log()).title_bar).toEqual(['drag', 'double-click']);
  });

  test('nothing but a web link leaves the app', async () => {
    await launch();
    await app.evaluate(() => {
      open('https://github.com/gridlocdev/alarmony', '_blank', 'noopener');
      open('file:///etc/hosts', '_blank');
      location.href = 'https://example.com/';
    });
    const links = async () => (await app.log()).opened_links;
    await expect.poll(links).toEqual(['https://github.com/gridlocdev/alarmony']);
    await wait(300);
    expect(await tab(), 'the page is still there').not.toBe('');
    expect(await links()).toHaveLength(1);
  });
});

test.describe('Command line', () => {
  test('a timer started with the alarmony command shows in the running app, and rings', async () => {
    await launch({ ALARMONY_HIDDEN_PAGE: '1' });
    await press('Timers');
    await listen();
    execFileSync(process.execPath, [CLI, 'timer', 'start', '18s', '--label', 'Pasta', '--dir', folder]);
    // Nothing tells the app: hidden or not, it reads the file every 15 s.
    await expect.poll(text, { timeout: 20_000 }).toContain('Pasta');
    await expect
      .poll(async () => (await app.log()).notifications, { timeout: 10_000 })
      .toEqual(['Pasta · Timer done']);
  });
});

test.describe('Ringing', () => {
  test('a timer and an alarm ring on time in a hidden window, with sound nobody clicked for', async () => {
    // The alarm rings on the minute.
    test.setTimeout(120_000);
    const due = new Date(Date.now() + 70_000);
    due.setSeconds(0, 0);
    const two = (n: number) => String(n).padStart(2, '0');
    const time = `${two(due.getHours())}:${two(due.getMinutes())}`;
    const once = `${due.getFullYear()}-${two(due.getMonth() + 1)}-${two(due.getDate())}T${time}`;
    const alarm = { id: 'a1', time, days: [], label: 'Wake up', sound: 'chimes', snooze: true };
    writeClock({ ...CLOCK, alarms: [{ ...alarm, enabled: true, once }] });
    await launch({ ALARMONY_HIDDEN_PAGE: '1' });
    expect(await app.evaluate(() => document.hidden), 'the page knows it is hidden').toBe(true);
    await app.closeWindow();
    await listen();
    await rangAt(due.getTime(), 90_000);
    await beatsKept();
    const log = await app.log();
    expect(log.notifications).toEqual([expect.stringMatching(/^Wake up · /)]);

    // The menu bar icon stops it, and a click on the notification shows the window.
    const ringing = (await app.tray()).menu.slice(0, 2);
    expect(ringing).toMatchObject([{ button: { label: 'Stop' } }, { button: { label: 'Snooze' } }]);
    await app.clickMenu('ringing.stop');
    await expect.poll(async () => (await app.tray()).menu[0]).toMatchObject({ button: { id: 'app:show' } });
    await app.request('notification-click');
    await expect.poll(async () => (await app.log()).shows).toBe(log.shows + 1);
  });

  test('a timer that ended while the computer slept rings as it wakes', async () => {
    test.skip(!MAC, 'stops the processes the way macOS does');
    writeClock({ ...CLOCK, timers: [running(5)] });
    await launch({ ALARMONY_HIDDEN_PAGE: '1' });
    await listen();
    const page = (await app.request('page-pid')) as number;
    const all = [app.process.pid!, page];
    // Asleep, nothing of the app runs.
    for (const pid of all) process.kill(pid, 'SIGSTOP');
    await wait(7000);
    for (const pid of all) process.kill(pid, 'SIGCONT');
    const woke = Date.now();
    await app.request('woke');
    await rangAt(woke);
    expect((await heard()).wakes, 'the page is told the computer woke').toBe(1);
    expect((await app.log()).notifications).toEqual(['Egg · Timer done']);
  });

  test('a timer rings while a dialog of the system waits for an answer', async () => {
    test.skip(!MAC, 'runs the loop of a macOS dialog');
    writeClock({ ...CLOCK, timers: [running(4)] });
    const due = Date.parse(savedClock().timers[0]!.endsAt!);
    await launch({ ALARMONY_HIDDEN_PAGE: '1' });
    await listen();
    await app.request('modal', String(due - Date.now() + 5000));
    // The page answers while the dialog is up, so this ends before it does.
    await rangAt(due, 8000);
    await beatsKept();
    expect(Date.now(), 'the dialog is still up').toBeLessThan(due + 5000);
  });
});

test.describe('Desktop in the background', () => {
  test('closing the window hides it and the page keeps running', async () => {
    writeClock({ ...CLOCK, timers: [running(600)] });
    await launch();
    // Cancel keeps the window, and the note for next time.
    await app.answer({ button: 1 });
    await app.closeWindow();
    const note = 'Alarmony keeps running in the menu bar so alarms ring.';
    await expect.poll(async () => (await app.log()).dialogs).toEqual([note]);
    await app.closeWindow();
    await expect.poll(async () => (await app.log()).dialogs).toEqual([note, note]);
    // Once it was read, later closes say nothing.
    await app.closeWindow();
    const title = async () => (await app.window()).title;
    const first = await title();
    expect(first).toMatch(/^\d+:\d\d · Alarmony$/);
    await expect.poll(title).not.toBe(first);
    expect((await app.log()).dialogs).toEqual([note, note]);
    // The second start, the Dock and the menu bar icon bring it back.
    const { shows } = await app.log();
    await app.request('show');
    await app.clickMenu('app:show');
    expect((await app.log()).shows).toBe(shows + 2);
    // The desktop Settings has the two menu bar settings; the browser's doesn't.
    await app.clickMenu('app:settings');
    await expect.poll(dialog).toBe('Settings');
    const boxes = () =>
      app.evaluate(() =>
        [...document.querySelectorAll<HTMLInputElement>('[role=dialog] input[type=checkbox]')]
          .map((box) => `${(box.closest('label') ?? box.parentElement)!.innerText.trim()}: ${box.checked}`)
          .filter((line) => /login|menu bar/.test(line)),
      );
    expect(await boxes()).toEqual([
      expect.stringMatching(/Open at login[^]*: false$/),
      expect.stringMatching(/Show countdown in the menu bar[^]*: true$/),
    ]);
    await app.evaluate(() => {
      const box = [...document.querySelectorAll<HTMLInputElement>('[role=dialog] input[type=checkbox]')];
      box.find((el) => el.closest('label')!.innerText.includes('Open at login'))!.click();
    });
    await expect.poll(async () => (await app.log()).login_item).toEqual([true]);
  });

  test('“Don’t show again” lasts, and so does the menu bar icon’s countdown', async () => {
    writeClock({ ...CLOCK, timers: [running(600)] });
    await launch();
    await expect.poll(async () => (await app.tray()).title).toMatch(/^\d+:\d\d$/);
    expect(JSON.stringify((await app.tray()).menu)).toContain('Egg, ');
    await app.answer({ button: 0, checked: true });
    await app.closeWindow();
    const prefs = path.join(data, 'prefs.json');
    await expect
      .poll(() => existsSync(prefs) && JSON.parse(readFileSync(prefs, 'utf8')))
      .toMatchObject({
        closeNote: false,
        askBeforeQuit: true,
      });
    await app.end();
    await launch();
    await app.closeWindow();
    await wait(300);
    expect((await app.log()).dialogs).toEqual([]);
  });

  test('Quit asks first while something would ring, except at log-out', async () => {
    writeClock({ ...CLOCK, timers: [running(600)] });
    await launch();
    await expect.poll(async () => (await app.tray()).title).not.toBe('');
    await app.answer({ button: 0 });
    await app.quit();
    await expect.poll(async () => (await app.log()).dialogs).toEqual(['Quit Alarmony?']);
    if (MAC) {
      await app.answer({ button: 0 });
      await app.request('terminate');
      await expect.poll(async () => (await app.log()).dialogs).toHaveLength(2);
    }
    await wait(500);
    expect(app.process.exitCode, 'Keep Running').toBeNull();
    if (MAC) {
      // An answer waits, so it would ask, and the answer would keep it running; logging out doesn't.
      await app.answer({ button: 0 });
      await app.request('power-off');
      await app.request('terminate').catch(() => null);
    } else {
      await app.answer({ button: 1, checked: true });
      await app.quit();
    }
    expect(await app.exited).toBe(0);
  });

  test('the Mac stays awake by itself only while something would ring', async () => {
    test.skip(!MAC, 'reads the claims macOS lists');
    writeClock({ ...CLOCK, timers: [running(600)] });
    await launch();
    await expect.poll(claims).toContain('An alarm or a timer is on');
    await app.clickMenu('timer.pauseAll');
    await expect.poll(claims).toBe('');
  });

  test('a snoozed one-time alarm keeps the Mac awake, and Quit asks first', async () => {
    // Due two minutes ago: it rings at start, as it came due within the last 10 minutes.
    const due = new Date(Date.now() - 120_000);
    const two = (n: number) => String(n).padStart(2, '0');
    const time = `${two(due.getHours())}:${two(due.getMinutes())}`;
    const once = `${due.getFullYear()}-${two(due.getMonth() + 1)}-${two(due.getDate())}T${time}`;
    const alarm = { id: 'a1', time, days: [], label: 'Wake up', sound: 'chimes', snooze: true };
    writeClock({ ...CLOCK, alarms: [{ ...alarm, enabled: true, once }] });
    await launch();
    await expect
      .poll(async () => (await app.tray()).menu[1])
      .toMatchObject({ button: { id: 'ringing.snooze' } });
    await app.clickMenu('ringing.snooze');
    await expect.poll(async () => (await app.tray()).menu[0]).toMatchObject({ button: { id: 'app:show' } });
    if (MAC) await expect.poll(claims).toContain('An alarm or a timer is on');
    await app.answer({ button: 0 });
    await app.quit();
    await expect.poll(async () => (await app.log()).dialogs).toEqual(['Quit Alarmony?']);
    await wait(500);
    expect(app.process.exitCode, 'Keep Running').toBeNull();
  });

  test('a page that crashes comes back by itself, so its timers still ring', async () => {
    test.skip(!MAC, 'ends the page’s process by its number');
    writeClock({ ...CLOCK, timers: [running(8)] });
    await launch({ ALARMONY_HIDDEN_PAGE: '1' });
    const loads = (await app.request('loads')) as number;
    process.kill((await app.request('page-pid')) as number, 'SIGKILL');
    await expect.poll(() => app.request('loads')).toBe(loads + 1);
    await drawn();
    await expect
      .poll(async () => (await app.log()).notifications, { timeout: 12_000 })
      .toEqual(['Egg · Timer done']);
  });

  test('a page whose process never started is loaded again', async () => {
    test.skip(!MAC, 'ends the page’s process through macOS');
    await launch({ ALARMONY_PAGE_FAILS: '1' });
    expect(app.stderr).toContain('The page stopped.');
    await expect.poll(text).toContain('Bread');
  });

  test('a bug in the app ends a headless run with no dialog', async () => {
    await launch();
    void app.request('panic', 'boom in main').catch(() => null);
    expect(await app.exited).toBe(1);
    expect(app.stderr).toContain('boom in main');
  });
});
