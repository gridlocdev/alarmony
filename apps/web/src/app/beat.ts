/**
 * The page's clock: it moves the countdowns, rings what is due and looks for changes made elsewhere (PRD §3.5, §9.5).
 * The page's own timers drive it. On the desktop the app also calls `beat` every second, because the system holds back
 * a hidden page's timers, by most of a minute, and an alarm mustn't ring late.
 */
import { every } from '@alarmony/ui';
import type { AppController } from './controller.ts';

/** How often an open window looks for changes made elsewhere (PRD §3.5). */
const REFRESH_MS = 15_000;
/** The countdowns move, and due timers are checked, once a second (PRD §9.5). */
const TICK_MS = 1000;
/** A beat does only what the page's own timers haven't just done. */
const LATE_MS = 50;

export interface PageClock {
  /** Looks for changes made elsewhere now. */
  readonly refresh: () => void;
  readonly beat: () => void;
}

/** Starts the clock. `hidden` tells whether the page is out of sight, where it looks for changes less often. */
export function startClock(app: AppController, hidden: () => boolean): PageClock {
  let refreshedAt = app.now();
  const refresh = () => {
    refreshedAt = app.now();
    void app.refreshFromFile(hidden());
  };
  // A clock set back counts as late too.
  const passed = (since: number) => Math.abs(app.now() - since);
  const beat = () => {
    if (passed(app.clock.peek()) >= TICK_MS - LATE_MS) app.tick();
    if (passed(refreshedAt) >= REFRESH_MS - LATE_MS) refresh();
  };
  app.tick();
  every(TICK_MS, () => app.tick());
  every(REFRESH_MS, refresh);
  return { refresh, beat };
}
