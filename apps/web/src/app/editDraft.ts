/**
 * The open Edit Timer or Edit Alarm window's fields (PRD §7.2, §8.2). They live here, not in the window, so whatever
 * closes or replaces the window saves them first: Done, Escape, a click outside, another window, quitting.
 */
import { signal } from '@preact/signals';

/** What a save made of the changed fields: the error for a field that doesn't read, or null when it saved. */
export type DraftSave<F> = (changed: Partial<F>, lenient: boolean) => string | null;

/** What the controller needs of the open editor's draft. */
export interface OpenDraft {
  readonly kind: 'editTimer' | 'editAlarm';
  readonly id: string;
  flush(lenient: boolean): boolean;
}

export class EditDraft<F extends object> implements OpenDraft {
  readonly kind: 'editTimer' | 'editAlarm';
  readonly id: string;
  readonly typed;
  readonly error = signal<string | null>(null);
  #opened: F;
  readonly #save: DraftSave<F>;

  constructor(kind: 'editTimer' | 'editAlarm', id: string, opened: F, save: DraftSave<F>) {
    this.kind = kind;
    this.id = id;
    this.#opened = opened;
    this.#save = save;
    this.typed = signal<F>(opened);
  }

  set(patch: Partial<F>): void {
    this.typed.value = { ...this.typed.peek(), ...patch };
    this.error.value = null;
  }

  /** The fields that differ from when the window opened, not from the item now, so a change made elsewhere stays. */
  changed(): Partial<F> {
    const typed = this.typed.peek();
    const out: Partial<F> = {};
    for (const k of Object.keys(typed) as (keyof F)[])
      if (JSON.stringify(typed[k]) !== JSON.stringify(this.#opened[k])) out[k] = typed[k];
    return out;
  }

  /**
   * Saves the changed fields as one undo step. Strict (Done) keeps the window open on a field that doesn't read and
   * returns false; lenient (Escape, closing) leaves that field out and saves the rest.
   */
  flush(lenient: boolean): boolean {
    const changed = this.changed();
    if (Object.keys(changed).length === 0) return true;
    const error = this.#save(changed, lenient);
    if (error !== null && !lenient) {
      this.error.value = error;
      return false;
    }
    this.#opened = this.typed.peek();
    return true;
  }
}
