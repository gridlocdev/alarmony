/**
 * Which window is open, and the open editor's draft (PRD §7.2, §8.2). Opening or closing a window saves what the
 * editor changed first.
 */
import { signal } from '@preact/signals';
import type { ClockData } from '@alarmony/core';
import type { OpenDraft } from './editDraft.ts';

export type DialogState =
  | { readonly kind: 'menu'; readonly initial: string }
  | { readonly kind: 'shortcuts' }
  | { readonly kind: 'settings' }
  | { readonly kind: 'addClock' }
  | { readonly kind: 'renameClock'; readonly id: string }
  | { readonly kind: 'newTimer' }
  | { readonly kind: 'editTimer'; readonly id: string }
  | { readonly kind: 'newAlarm' }
  | { readonly kind: 'editAlarm'; readonly id: string }
  | { readonly kind: 'renamePreset'; readonly id: string };

const EDITS = {
  editTimer: ['timers', 'timer'],
  editAlarm: ['alarms', 'alarm'],
  renameClock: ['clocks', 'clock'],
  renamePreset: ['presets', 'preset'],
} as const;

export class Dialogs {
  readonly current = signal<DialogState | null>(null);
  #draft: OpenDraft | null = null;

  /** The open editor's fields: made the first time it shows, kept until it closes. */
  draft<D extends OpenDraft>(kind: D['kind'], id: string, make: () => D): D {
    const d = this.#draft;
    if (d?.kind === kind && d.id === id) return d as D;
    const made = make();
    this.#draft = made;
    return made;
  }

  /** Saves what the open editor changed, leaving out a field that doesn't read: for quitting and closing. */
  saveDraft(): void {
    this.#draft?.flush(true);
  }

  open(dialog: DialogState | null): void {
    this.saveDraft();
    this.#draft = null;
    this.current.value = dialog;
  }

  /** Done in an editor: a field that doesn't read keeps it open with the error. */
  finish(): void {
    if (this.#draft && !this.#draft.flush(false)) return;
    this.#draft = null;
    this.current.value = null;
  }

  /** Closes an editor whose item went (undo, Use Theirs, a change made elsewhere); says which kind it was. */
  closeGone(data: ClockData): string | null {
    const d = this.current.peek();
    if (!d || !(d.kind in EDITS)) return null;
    const [list, name] = EDITS[d.kind as keyof typeof EDITS];
    const id = (d as { readonly id: string }).id;
    if (data[list].some((item) => item.id === id)) return null;
    this.#draft = null;
    this.current.value = null;
    return name;
  }
}
