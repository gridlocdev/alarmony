// The page's clock, with the desktop app's beat standing in for the page's timers.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addTimer } from '@alarmony/core';
import { startClock } from '../src/app/beat.ts';
import { NOW, makeApp } from './helpers.ts';

describe('the desktop app’s beat', () => {
  // The page's own timers are held back for good.
  beforeEach(() => void vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] }));
  afterEach(() => void vi.useRealTimers());

  it('rings what is due when the page’s timers are held back, and does nothing when they just ran', async () => {
    const { app, clock, sound } = await makeApp();
    const { beat } = startClock(app, () => false);
    app.edit(addTimer(app.data.peek(), { id: 't1', label: 'Tea', ms: 1000 }, NOW), 'New timer');
    clock.at = NOW + 500;
    beat();
    expect(app.clock.value, 'the page ticked half a second ago').toBe(NOW);
    clock.at = NOW + 1000;
    beat();
    expect(app.ringing.value.map((r) => r.label)).toEqual(['Tea']);
    expect(sound.calls).toContain('ring chimes');
  });

  it('goes on when the computer’s clock is set back', async () => {
    const { app, clock } = await makeApp();
    const { beat } = startClock(app, () => false);
    clock.at = NOW - 3_600_000;
    beat();
    expect(app.clock.value).toBe(clock.at);
  });

  it('looks for changes made elsewhere every 15 s', async () => {
    const { app, clock } = await makeApp();
    const { beat } = startClock(app, () => false);
    const looked = vi.spyOn(app, 'refreshFromFile');
    for (let s = 1; s <= 47; s++) {
      clock.at = NOW + s * 1000;
      beat();
    }
    expect(looked).toHaveBeenCalledTimes(3);
  });
});
