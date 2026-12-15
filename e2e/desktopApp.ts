// Drives the desktop app for the checks. The app is a native program around the system's web view, which
// Playwright can't attach to, so a debug build answers requests on its stdin (apps/desktop/src-tauri/src/checks.rs).
import { spawn, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const BINARY = fileURLToPath(
  new URL(
    `../apps/desktop/src-tauri/target/debug/alarmony${process.platform === 'win32' ? '.exe' : ''}`,
    import.meta.url,
  ),
);

/** What a headless run would have shown (`HeadlessLog` in main.rs). */
export interface HeadlessLog {
  readonly opened_links: readonly string[];
  readonly dialogs: readonly string[];
  readonly notifications: readonly string[];
  /** Changes to opening at login. */
  readonly login_item: readonly boolean[];
  /** How many times the window would have come to the front, the first time included. */
  readonly shows: number;
  /** What the mouse did on the title bar: 'drag' or 'double-click'. */
  readonly title_bar: readonly string[];
}

/** The menu bar icon (`tray::Picture`). */
export interface TrayPicture {
  readonly title: string;
  readonly tooltip: string;
  readonly menu: readonly (
    | 'separator'
    | { readonly text: string }
    | { readonly button: { id: string; label: string; enabled: boolean } }
  )[];
}

/** An answer lined up for a dialog: the button's place, the checkbox, and the folder the picker gives. */
export interface Answer {
  readonly button?: number;
  readonly checked?: boolean;
  readonly folder?: string;
}

/** One menu of the menu bar, with its items' labels. */
export interface MenuInfo {
  readonly menu: string;
  readonly items: readonly string[];
}

export interface WindowInfo {
  readonly visible: boolean;
  readonly title: string;
  /** How far down the middle of the traffic lights is (macOS only). */
  readonly lights: number | null;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface Waiting {
  resolve(value: unknown): void;
  reject(error: Error): void;
}

export class DesktopApp {
  readonly process: ChildProcess;
  stderr = '';
  readonly exited: Promise<number | null>;
  readonly #waiting = new Map<number, Waiting>();
  #next = 1;

  constructor(env: NodeJS.ProcessEnv, args: readonly string[] = []) {
    this.process = spawn(BINARY, args, { env, stdio: ['pipe', 'pipe', 'pipe'] });
    this.process.stderr!.on('data', (chunk: Buffer) => (this.stderr += chunk.toString()));
    createInterface({ input: this.process.stdout! }).on('line', (line) => {
      const reply = JSON.parse(line) as { id: number; value?: unknown; error?: string };
      const waiting = this.#waiting.get(reply.id);
      this.#waiting.delete(reply.id);
      if (reply.error !== undefined) waiting?.reject(new Error(reply.error));
      else waiting?.resolve(reply.value);
    });
    this.exited = new Promise((resolve) => {
      this.process.once('exit', (code) => {
        for (const w of this.#waiting.values())
          w.reject(new Error(`The app quit (${code}).\n${this.stderr}`));
        this.#waiting.clear();
        resolve(code);
      });
    });
  }

  request(op: string, arg = ''): Promise<unknown> {
    const id = this.#next++;
    return new Promise((resolve, reject) => {
      this.#waiting.set(id, { resolve, reject });
      this.process.stdin!.write(`${JSON.stringify({ id, op, arg })}\n`);
    });
  }

  /** Runs `fn` in the page with `arg`, waiting for a promise it returns. A page loaded again meanwhile gets it again. */
  async evaluate<A, R>(fn: (arg: A) => R | Promise<R>, arg?: A): Promise<R> {
    const slot = `check${this.#next}`;
    const script = `globalThis.${slot} = 'running';
      Promise.resolve().then(() => (${fn.toString()})(${JSON.stringify(arg) ?? ''}))
        .then((value) => ({ value }), (e) => ({ error: String(e) })).then((r) => { globalThis.${slot} = r; }); true`;
    await this.request('eval', script);
    for (;;) {
      const done = (await this.request('eval', `globalThis.${slot}`)) as
        { value: R; error?: string } | 'running' | null;
      if (done === null) await this.request('eval', script);
      else if (done !== 'running') {
        if (done.error !== undefined) throw new Error(done.error);
        return done.value;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  /** Clicks the middle of an element with the real mouse events of the system (macOS only). */
  async click(selector: string): Promise<void> {
    const middle = await this.evaluate((s) => {
      const box = document.querySelector(s)!.getBoundingClientRect();
      return `${box.x + box.width / 2},${box.y + box.height / 2}`;
    }, selector);
    await this.request('mouse', middle);
  }

  /** Types into the focused field, as the keyboard does. */
  type = (text: string) =>
    this.evaluate((t) => {
      for (const key of t) {
        const target = document.activeElement ?? document.body;
        const down = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
        if (target.dispatchEvent(down)) document.execCommand('insertText', false, key);
      }
    }, text);

  /** Presses Enter in the focused field, which sends its form. */
  enter = () =>
    this.evaluate(() => {
      const target = document.activeElement ?? document.body;
      const down = new KeyboardEvent('keydown', {
        key: 'Enter',
        code: 'Enter',
        bubbles: true,
        cancelable: true,
      });
      if (target.dispatchEvent(down)) target.closest('form')?.requestSubmit();
    });

  /** Presses ⌘ and a key the way macOS does: the page first, then the menu bar. `code` is the key's number. */
  command = (code: number, letter: string) => this.request('key', `${code},${letter}`);

  window = () => this.request('window') as Promise<WindowInfo>;
  log = () => this.request('log') as Promise<HeadlessLog>;
  menu = () => this.request('menu') as Promise<readonly MenuInfo[]>;
  /** How many times a page has loaded: once for each window. */
  loads = () => this.request('loads') as Promise<number>;
  tray = () => this.request('tray') as Promise<TrayPicture>;
  /** Lines up the answer to the next dialog. */
  answer = (answer: Answer) => this.request('answer', JSON.stringify(answer));
  /** Whether a menu item is ticked; null when there is no such item (yet). */
  checked = (command: string) => this.request('checked', command) as Promise<boolean | null>;
  clickMenu = (command: string) => this.request('click', command);

  /** Closes the window as the user does, which hides it. */
  closeWindow = () => this.request('close');

  /** Quits as the menu bar does. */
  quit = () => this.request('click', 'app:quit').catch(() => null);

  /** Waits until the app has ended, and ends it if a check left it running. */
  async end(): Promise<void> {
    if (this.process.exitCode === null && this.process.signalCode === null) this.process.kill();
    await this.exited;
  }
}
