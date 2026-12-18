// The desktop menu bar icon's state, as the page works it out (PRD §15).
import { describe, expect, it } from 'vitest';
import { addAlarm, addTimer, deleteAlarm, toggleAlarm } from '@alarmony/core';
import { deviceMemory } from '@alarmony/ui';
import { NOW, makeApp } from './helpers.ts';

describe('the menu bar icon', () => {
  it('is empty and not armed when nothing would ring', async () => {
    const { app } = await makeApp();
    expect(app.tray.value).toEqual({
      title: '',
      ringing: false,
      canSnooze: false,
      next: null,
      timers: [],
      armed: false,
    });
  });

  it('counts down the soonest timer and lists every running one', async () => {
    const { app, clock } = await makeApp();
    app.edit(addTimer(app.data.peek(), { id: 't1', label: 'Bread', ms: 600_000 }, NOW), 'New timer');
    app.edit(addTimer(app.data.peek(), { id: 't2', label: '', ms: 60_000 }, NOW), 'New timer');
    clock.at = NOW + 1000;
    app.tick();
    expect(app.tray.value.title).toBe('0:59');
    expect(app.tray.value.timers).toEqual(['Bread, 9:59 left', '1 min timer, 0:59 left']);
    expect(app.tray.value.armed).toBe(true);
    app.setSettings({ menuBarCountdown: false });
    expect(app.tray.value.title).toBe('');
  });

  it('names the next alarm, and offers Stop and Snooze while it rings', async () => {
    const { app, clock } = await makeApp();
    app.setSettings({ timeFormat: '12' });
    const fields = { time: '12:30', days: [], label: 'Lunch', sound: 'bells', snooze: true };
    app.edit(addAlarm(app.data.peek(), 'a1', fields, NOW, app.zone), 'New alarm');
    expect(app.tray.value.next).toBe('Next: Lunch, 12:30 PM');
    expect(app.tray.value.armed).toBe(true);
    clock.at = NOW + 30 * 60_000;
    app.tick();
    expect(app.tray.value).toMatchObject({ ringing: true, canSnooze: true });
    app.stopAll();
    // A one-time alarm that has rung is off.
    expect(app.tray.value).toMatchObject({ ringing: false, next: null, armed: false });
    app.edit(toggleAlarm(app.data.peek(), 'a1', clock.at, app.zone)!, 'Turn on');
    expect(app.tray.value).toMatchObject({ next: 'Next: Lunch, 12:30 PM', armed: true });
  });

  it('stays armed while a one-time alarm is snoozed, until its snooze has rung and been stopped', async () => {
    const { app, clock, catalog } = await makeApp();
    const fields = { time: '12:30', days: [], label: 'Lunch', sound: 'bells', snooze: true };
    app.edit(addAlarm(app.data.peek(), 'a1', fields, NOW, app.zone), 'New alarm');
    clock.at = NOW + 30 * 60_000;
    app.tick();
    catalog.run('ringing.snooze');
    expect(app.tray.value).toMatchObject({ ringing: false, next: null, armed: true });
    clock.at = NOW + 39 * 60_000;
    app.tick();
    expect(app.tray.value).toMatchObject({ ringing: true, armed: true });
    app.stopAll();
    expect(app.tray.value.armed).toBe(false);
  });

  it('is armed at start for a snooze this device remembers', async () => {
    const memory = deviceMemory(false);
    memory.setSnoozes([{ id: 'a1', label: 'Lunch', sound: 'bells', at: NOW + 60_000 }]);
    const { app } = await makeApp(null, { memory });
    expect(app.tray.value.armed).toBe(true);
  });

  it('stops counting a snooze once its alarm is deleted', async () => {
    const { app, clock, catalog } = await makeApp();
    const fields = { time: '12:30', days: [], label: 'Lunch', sound: 'bells', snooze: true };
    app.edit(addAlarm(app.data.peek(), 'a1', fields, NOW, app.zone), 'New alarm');
    clock.at = NOW + 30 * 60_000;
    app.tick();
    catalog.run('ringing.snooze');
    app.edit(deleteAlarm(app.data.peek(), 'a1')!, 'Delete alarm');
    expect(app.tray.value.armed).toBe(false);
  });
});
