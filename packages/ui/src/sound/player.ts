/**
 * Plays the engine's sound recipes with Web Audio (PRD §10). One ringing sound at a time, looping, its volume
 * rising over 30 s (PRD §9.2).
 */
import { RAMP_MS, rampVolume, soundFor, type Sound } from '@alarmony/core';
import { after } from '../schedule.ts';

/**
 * Notes are scheduled this far ahead. A hidden page's timers can run most of a minute late, and the sound mustn't
 * stop or stutter meanwhile.
 */
const LOOKAHEAD_S = 90;
const ATTACK_S = 0.01;
/** Every sound's last note has faded by then. */
const PREVIEW_MS = 5000;

export class SoundPlayer {
  readonly #needsClick: boolean;
  #ctx: AudioContext | null = null;
  #ringing: { readonly out: GainNode; readonly keepUp: () => void } | null = null;
  #rest: (() => void) | null = null;

  /** `needsClick`: a browser lets a page play sound only after a click on it. The desktop app may start by itself. */
  constructor({ needsClick = true }: { readonly needsClick?: boolean } = {}) {
    this.#needsClick = needsClick;
  }

  #context(): AudioContext | null {
    if (typeof AudioContext === 'undefined') return null;
    this.#ctx ??= new AudioContext();
    return this.#ctx;
  }

  /** False until the page may play sound (a browser needs a click first, PRD §9.4). */
  get allowed(): boolean {
    return !this.#needsClick || this.#ctx?.state === 'running';
  }

  /** A context that won't resume stays silent; `allowed` stays false, so the ringing sheet says to click. */
  #resume(ctx: AudioContext | null): void {
    this.#rest?.();
    this.#rest = null;
    ctx?.resume().catch((e: unknown) => console.warn('Sound could not start:', e));
  }

  /** Call from a click: lets a browser play sound from then on. */
  unlock(): void {
    this.#resume(this.#context());
  }

  /**
   * Lets go of the speakers once nothing plays: an open sound output, even a silent one, keeps the computer awake.
   * Not in a browser, where starting again could need another click.
   */
  #release(ms: number): void {
    if (this.#needsClick || this.#ringing) return;
    this.#rest?.();
    this.#rest = after(ms, () => {
      this.#rest = null;
      this.#ctx?.suspend().catch((e: unknown) => console.warn('Sound could not stop:', e));
    });
  }

  #cycle(ctx: AudioContext, out: AudioNode, sound: Sound, start: number): void {
    for (const note of sound.notes) {
      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      osc.type = note.wave;
      osc.frequency.value = note.freq;
      const t = start + note.at;
      env.gain.setValueAtTime(0, t);
      env.gain.linearRampToValueAtTime(note.gain, t + ATTACK_S);
      env.gain.exponentialRampToValueAtTime(0.0001, t + note.length);
      osc.connect(env).connect(out);
      osc.start(t);
      osc.stop(t + note.length + 0.05);
    }
  }

  /** Plays one cycle at `volume`: the preview when a sound is picked (PRD §10). */
  preview(id: string, volume: number): void {
    const ctx = this.#context();
    if (!ctx) return;
    if (!this.#needsClick) this.#resume(ctx);
    const out = ctx.createGain();
    out.gain.value = volume;
    out.connect(ctx.destination);
    this.#cycle(ctx, out, soundFor(id), ctx.currentTime + 0.05);
    this.#release(PREVIEW_MS);
  }

  /** Starts ringing `id`, replacing any sound already ringing. */
  ring(id: string, volume: number): void {
    this.stop();
    const ctx = this.#context();
    if (!ctx) return;
    this.#resume(ctx);
    const sound = soundFor(id);
    const out = ctx.createGain();
    out.connect(ctx.destination);
    const begun = ctx.currentTime;
    out.gain.setValueAtTime(rampVolume(volume, 0), begun);
    out.gain.linearRampToValueAtTime(volume, begun + RAMP_MS / 1000);
    let next = begun + 0.05;
    const keepUp = () => {
      while (next < ctx.currentTime + LOOKAHEAD_S) {
        this.#cycle(ctx, out, sound, next);
        next += sound.cycle;
      }
    };
    keepUp();
    this.#ringing = { out, keepUp };
  }

  /** Call every second or so while it rings: schedules what comes next, and starts again if the system stopped it. */
  tick(): void {
    if (!this.#ringing || !this.#ctx) return;
    if (!this.#needsClick && this.#ctx.state !== 'running') this.#resume(this.#ctx);
    this.#ringing.keepUp();
  }

  stop(): void {
    if (!this.#ringing || !this.#ctx) return;
    this.#ringing.out.gain.cancelScheduledValues(this.#ctx.currentTime);
    this.#ringing.out.gain.setValueAtTime(0, this.#ctx.currentTime);
    this.#ringing.out.disconnect();
    this.#ringing = null;
    this.#release(0);
  }

  get ringing(): boolean {
    return this.#ringing !== null;
  }
}
