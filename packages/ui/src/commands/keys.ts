/** The page's one key listener and how it reads focus. Every shortcut reaches the catalog from here (PRD §14). */
import type { KeyFocus } from './command.ts';

/** Calls `handler` for every key pressed in the page. Returns a function that stops listening. */
export function listenKeys(target: Document, handler: (e: KeyboardEvent) => void): () => void {
  target.addEventListener('keydown', handler);
  return () => target.removeEventListener('keydown', handler);
}

/** Where keyboard focus is, for `CommandCatalog.forEvent`: a text field, another control, or the page. */
export function keyFocus(el: Element | null): KeyFocus {
  if (!el) return 'list';
  if (el.closest('input, textarea, select, [contenteditable="true"]')) return 'text';
  if (el.closest('button, a[href], [role="tab"], [role="menuitem"]')) return 'control';
  return 'list';
}

/** Where a plain key means something: it types, or picks an option. */
const TAKES_KEYS =
  'input:not([type=checkbox], [type=radio], [type=range]), textarea, select, [contenteditable="true"]';

/**
 * Whether a key that no command takes does nothing where it was pressed: Backspace or a plain character outside a
 * field. Left to WebKit, Backspace goes back a page, which leaves the app, and the others make a Mac app beep.
 */
export function isIdleKey(e: KeyboardEvent): boolean {
  if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return false;
  if (e.key !== 'Backspace' && (e.key.length !== 1 || e.key === ' ')) return false;
  return !(e.target instanceof Element && e.target.closest(TAKES_KEYS));
}
