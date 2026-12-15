// Runs in the page before its own scripts: gives it `alarmonyNative` (`AlarmonyNative` in packages/ui), the only way it
// reaches the desktop app. `__HOST__` is replaced by the version, the window style and the old app's storage.
(() => {
  const host = __HOST__;
  // A command that fails answers with a string; the page expects an `Error`.
  const call = (name, args) =>
    globalThis.__TAURI_INTERNALS__.invoke(name, args).catch((e) => {
      throw new Error(String(e));
    });
  const tell = (name, args) => void call(name, args).catch((e) => console.warn(`${name} failed:`, e));
  const listeners = { command: [], closeRequested: [], fullScreen: [], beat: [], wake: [] };
  const on = (event) => (fn) => void listeners[event].push(fn);
  const send = (event, value) => listeners[event].forEach((fn) => fn(value));

  // What the Electron version kept in its own storage, once; anything this version saved already wins.
  if (!sessionStorage.getItem('alarmony.imported'))
    for (const [key, value] of Object.entries(host.imported))
      if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
  sessionStorage.setItem('alarmony.imported', '1');

  /** The name an unreadable file is kept under, in local time: `clock unreadable 2026-11-19-090507` (PRD §3.3). */
  const copyName = (now) => {
    const two = (n) => String(n).padStart(2, '0');
    const day = [now.getFullYear(), two(now.getMonth() + 1), two(now.getDate())].join('-');
    return `clock unreadable ${day}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
  };

  // Called by the Rust side.
  Object.defineProperty(globalThis, '__alarmonyHost', { value: Object.freeze({ send }) });

  Object.defineProperty(globalThis, 'alarmonyNative', {
    value: Object.freeze({
      version: host.version,
      chrome: host.chrome,
      load: () => call('load'),
      save: (text, expected) => call('save', { text, expected }),
      saveCopy: (text) => call('save_copy', { text, name: copyName(new Date()) }),
      setMenu: (items) => tell('set_menu', { items }),
      onCommand: on('command'),
      onCloseRequested: on('closeRequested'),
      closeReady: () => tell('close_ready'),
      notify: (title) => tell('notify', { title }),
      onFullScreen: on('fullScreen'),
      setTray: (state) => tell('set_tray', { state }),
      setOpenAtLogin: (on) => tell('set_open_at_login', { on }),
      openFolder: () => call('open_folder'),
      onBeat: on('beat'),
      onWake: on('wake'),
    }),
  });

  // The web view's own right-click menu (spelling, Cut, Copy, Paste) belongs on text. The page opens its menus
  // itself; anywhere else the web view would offer to reload the page.
  addEventListener('contextmenu', (e) => {
    const field = e.target instanceof Element && e.target.closest('input, textarea, [contenteditable]');
    if (!field && !getSelection()?.toString().trim()) e.preventDefault();
  });

  // With no title bar, the page's toolbar drags the window, and a double-click on it does what the title bar's does.
  // Styles mark the toolbar (`--app-region: drag`) and the controls in it that don't drag (`no-drag`).
  if (host.chrome === 'unified')
    addEventListener('mousedown', (e) => {
      if (e.button !== 0 || e.defaultPrevented || !(e.target instanceof Element)) return;
      if (getComputedStyle(e.target).getPropertyValue('--app-region').trim() !== 'drag') return;
      e.preventDefault();
      tell(e.detail === 2 ? 'title_bar_double_click' : 'drag_window');
    });
})();
