/** The sound player as the controller uses it. */
export interface SoundOut {
  readonly allowed: boolean;
  readonly ringing: boolean;
  unlock(): void;
  ring(id: string, volume: number): void;
  /** Called with every tick: keeps a ringing sound going. */
  tick(): void;
  stop(): void;
  preview(id: string, volume: number): void;
}

/** For an app with no sound, as in tests. */
export const SILENT: SoundOut = {
  allowed: true,
  ringing: false,
  unlock: () => undefined,
  ring: () => undefined,
  tick: () => undefined,
  stop: () => undefined,
  preview: () => undefined,
};
