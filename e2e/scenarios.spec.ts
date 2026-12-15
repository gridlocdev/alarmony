// What a person does with Alarmony, in a real browser, one describe per feature in docs/features.md.
// The page's clock starts at NOW; `page.clock.runFor` moves it on, so a timer finishes without a wait.
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import {
  commandMenu,
  expect,
  newTimer,
  openApp,
  notice,
  readClock,
  loudness,
  runCommand,
  saved,
  test,
  watchErrors,
  where,
  writeClock,
} from './fixtures.ts';

/** The world clocks' names, in order, read from each card's name ("Office, 9:00 AM, Today"). */
const clockNames = (page: Page) =>
  page
    .getByRole('list', { name: 'World clocks' })
    .getByRole('listitem')
    .evaluateAll((els) =>
      els.flatMap((e) => {
        const label = e.getAttribute('aria-label') ?? '';
        return label.includes(',') ? [label.split(',')[0]!] : [];
      }),
    );

async function readStream(stream: NodeJS.ReadableStream): Promise<string> {
  let text = '';
  for await (const chunk of stream) text += String(chunk);
  return text;
}

const card = (page: Page, name: RegExp) =>
  page.getByRole('list', { name: 'Timers' }).getByRole('listitem', { name });
const tab = (page: Page, name: string) => page.getByRole('tab', { name });

/** A folder with a clock.json in it, as Open Folder picks one in Firefox and Safari. */
const FOLDER = fileURLToPath(new URL('folder/Alarmony', import.meta.url));

const place = (page: Page, name: RegExp) =>
  page.getByRole('list', { name: 'World clocks' }).getByRole('listitem', { name });

test.describe('World Clock', () => {
  test('starts with this place, adds two more by search, renames, moves by key and by drag, and deletes with Undo', async ({
    page,
  }) => {
    const errors = watchErrors(page);
    await openApp(page);
    await page.keyboard.press('ControlOrMeta+Digit4');
    await expect(tab(page, 'World Clock')).toHaveAttribute('aria-selected', 'true');
    // The browser runs in UTC at 9:00 AM.
    await expect(place(page, /^UTC, 9:00 AM, Today, same time$/)).toBeVisible();
    // The faded card at the end of the clocks adds one, as N does.
    await page.getByRole('button', { name: '+ Add Clock' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add Clock' });
    const search = dialog.getByRole('combobox', { name: 'City or time zone' });
    await expect(search).toBeFocused();
    await page.keyboard.type('tokyo');
    await page.keyboard.press('Enter');
    await page.keyboard.press('ControlOrMeta+KeyA');
    await page.keyboard.type('sao paulo');
    await page.keyboard.press('Enter');
    await page.keyboard.press('ControlOrMeta+KeyA');
    await page.keyboard.type('tokyo');
    await expect(dialog.getByRole('option', { name: /Tokyo.*Added/ })).toBeVisible();
    // The dialog stays put as the list shrinks, says what to try when nothing matches, and Done closes it.
    const top = (await dialog.boundingBox())!.y;
    await page.keyboard.press('ControlOrMeta+KeyA');
    await page.keyboard.type('zzqx');
    await expect(dialog).toContainText('Try a city or a country.');
    expect((await dialog.boundingBox())!.y).toBe(top);
    await dialog.getByRole('button', { name: 'Done' }).click();
    await expect(dialog).toBeHidden();
    await expect(place(page, /^Tokyo, 6:00 PM, Today, \+9 hrs$/)).toBeVisible();
    await expect(place(page, /^Sao Paulo, 6:00 AM, Today, −3 hrs$/)).toBeVisible();

    await place(page, /^Tokyo/).focus();
    await page.keyboard.press('Enter');
    const rename = page.getByRole('dialog', { name: 'Rename Clock' });
    await expect(rename.getByRole('textbox', { name: 'Name' })).toBeFocused();
    await page.keyboard.type('Office');
    await page.keyboard.press('Enter');
    await expect(rename).toBeHidden();
    const office = place(page, /^Office, 6:00 PM/);
    await expect(office).toBeVisible();
    await expect(office).toContainText('Tokyo');

    await office.focus();
    await page.keyboard.press('Alt+ArrowUp');
    const names = () => clockNames(page);
    await expect.poll(names).toEqual(['Office', 'UTC', 'Sao Paulo']);
    await page.keyboard.press('Delete');
    await expect.poll(names).toEqual(['UTC', 'Sao Paulo']);
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect.poll(names).toEqual(['Office', 'UTC', 'Sao Paulo']);

    // Dragging a clock onto the right half of another puts it after that one.
    const sao = place(page, /^Sao Paulo/);
    const box = (await place(page, /^Office/).boundingBox())!;
    await sao.dragTo(place(page, /^Office/), { targetPosition: { x: box.width - 10, y: box.height / 2 } });
    await expect.poll(names).toEqual(['Office', 'Sao Paulo', 'UTC']);
    await page.keyboard.press('ControlOrMeta+KeyZ');
    await expect.poll(names).toEqual(['Office', 'UTC', 'Sao Paulo']);

    await page.keyboard.press('ControlOrMeta+KeyL');
    await expect.poll(names).toHaveLength(3);
    // In the list, the top half of a row is before it.
    const utcRow = place(page, /^UTC/);
    await place(page, /^Sao Paulo/).dragTo(utcRow, { targetPosition: { x: 20, y: 4 } });
    await expect.poll(names).toEqual(['Office', 'Sao Paulo', 'UTC']);
    await expect(
      page.getByRole('list', { name: 'World clocks' }).locator('svg[viewBox="0 0 100 100"]'),
    ).toHaveCount(0);
    expect(errors).toEqual([]);
  });
});

const alarm = (page: Page, name: RegExp) =>
  page.getByRole('list', { name: 'Alarms' }).getByRole('listitem', { name });

/** Adds an alarm through New Alarm on the Alarms tab, the way a person does. NOW is 9:00 AM UTC. */
async function newAlarm(page: Page, time: string, label: string): Promise<void> {
  await page.keyboard.press('ControlOrMeta+Digit3');
  await page.keyboard.press('KeyN');
  const dialog = page.getByRole('dialog', { name: 'New Alarm' });
  const field = dialog.getByRole('textbox', { name: /^Time/ });
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('');
  await page.keyboard.press('ControlOrMeta+KeyA');
  await page.keyboard.type(time);
  await dialog.getByRole('textbox', { name: 'Label' }).fill(label);
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
}

test.describe('Alarms', () => {
  test('a new alarm rings at its time, snoozes, rings again and turns itself off after Stop', async ({
    page,
  }) => {
    const errors = watchErrors(page);
    await openApp(page);
    await page.keyboard.press('ControlOrMeta+Digit3');
    await expect(page.getByText('No alarms.')).toBeVisible();
    await expect(page.getByText(/Press .+ for a new one/)).toBeVisible();
    await page.getByRole('tabpanel').getByRole('button', { name: 'New Alarm', exact: true }).click();
    await expect(
      page.getByRole('dialog', { name: 'New Alarm' }).getByRole('textbox', { name: /^Time/ }),
    ).toBeFocused();
    await page.keyboard.press('Escape');
    await newAlarm(page, '905', 'Stand up');
    // Once there are alarms, a faded row at the end of the list adds another.
    await expect(page.getByRole('button', { name: '+ New Alarm' })).toBeVisible();
    await expect(alarm(page, /^Stand up, 9:05 AM, Today, on$/)).toBeVisible();
    await expect(alarm(page, /^Stand up/)).toContainText('in 5 min');
    await page.clock.runFor(5 * 60_000);
    const sheet = page.getByRole('alertdialog', { name: 'Stand up · 9:05 AM' });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Snooze 9 min' })).toBeVisible();
    // Keys go to the sheet once it has focus, as they do for someone who sees it come up.
    await expect(sheet.getByRole('button', { name: 'Stop' })).toBeFocused();
    await page.keyboard.press('KeyS');
    await expect(sheet).toBeHidden();
    await expect(notice(page)).toContainText('Snoozed “Stand up” until 9:14');
    await page.clock.runFor(9 * 60_000);
    const again = page.getByRole('alertdialog', { name: 'Stand up · 9:14 AM' });
    await expect(again.getByRole('button', { name: 'Stop' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(again).toBeHidden();
    await expect(alarm(page, /^Stand up, 9:05 AM, .*, off$/)).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('Space turns the selected alarm off, Enter edits it, Delete removes it and Undo brings it back, all in clock.json', async ({
    page,
  }) => {
    const errors = watchErrors(page);
    await openApp(page);
    await newAlarm(page, '7:30 pm', 'Dinner');
    const row = alarm(page, /^Dinner, 7:30 PM/);
    await row.focus();
    await page.keyboard.press('Space');
    await expect(alarm(page, /^Dinner, 7:30 PM, .*, off$/)).toBeVisible();
    await page.keyboard.press('Space');
    await expect(alarm(page, /^Dinner, 7:30 PM, Today, on$/)).toBeVisible();
    // Enter edits; Up on the hour moves it, and the change is saved without Save.
    await page.keyboard.press('Enter');
    const editor = page.getByRole('dialog', { name: 'Edit Alarm' });
    await expect(editor.getByRole('textbox', { name: /^Time/ })).toBeFocused();
    // Not Home: in a Mac app's text field it scrolls and leaves the caret where it is.
    for (const _ of '7:30 PM') await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowUp');
    await expect(editor.getByRole('textbox', { name: /^Time/ })).toHaveValue('8:30 PM');
    await page.keyboard.press('Escape');
    await expect(editor).toBeHidden();
    const moved = alarm(page, /^Dinner, 8:30 PM, Today, on$/);
    await expect(moved).toBeVisible();
    await moved.focus();
    await page.keyboard.press('Delete');
    await expect(moved).toHaveCount(0);
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(moved).toBeVisible();
    await expect
      .poll(
        async () => ((await readClock(page))?.alarms as { time: string; label: string }[] | undefined)?.[0],
      )
      .toMatchObject({ time: '20:30', label: 'Dinner' });
    expect(errors).toEqual([]);
  });

  test('Edit Timer and Edit Alarm keep changes on Escape, and one Undo takes the whole edit back', async ({
    page,
  }) => {
    const errors = watchErrors(page);
    await openApp(page);
    await newTimer(page, '5m', 'Tea');
    await card(page, /^Tea/).click();
    await page.keyboard.press('Enter');
    const timerEditor = page.getByRole('dialog', { name: 'Edit Timer' });
    await expect(timerEditor.getByRole('button', { name: /Cancel|Save/ })).toHaveCount(0);
    await timerEditor.getByRole('textbox', { name: 'Length' }).fill('7m');
    await timerEditor.getByRole('textbox', { name: 'Label' }).fill('Green tea');
    await page.keyboard.press('Escape');
    await expect(timerEditor).toBeHidden();
    const timer = async () => {
      const t = ((await readClock(page))?.timers as { label: string; ms: number }[] | undefined)?.[0];
      return t && { label: t.label, ms: t.ms };
    };
    await expect.poll(timer).toEqual({ label: 'Green tea', ms: 420_000 });
    await page.keyboard.press('ControlOrMeta+KeyZ');
    await expect.poll(timer).toEqual({ label: 'Tea', ms: 300_000 });

    await page.keyboard.press('ControlOrMeta+Digit3');
    await newAlarm(page, '7:30 am', 'Gym');
    await alarm(page, /^Gym, 7:30 AM/).click();
    await page.keyboard.press('Enter');
    const alarmEditor = page.getByRole('dialog', { name: 'Edit Alarm' });
    await alarmEditor.getByRole('textbox', { name: /^Time/ }).fill('6:45 am');
    await alarmEditor.getByRole('button', { name: 'Weekdays' }).click();
    await alarmEditor.getByRole('textbox', { name: 'Label' }).fill('Run');
    // Nothing is saved until the window closes, so the list behind it is unchanged.
    await expect(alarm(page, /^Gym, 7:30 AM/)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(alarmEditor).toBeHidden();
    await expect(alarm(page, /^Run, 6:45 AM, Weekdays/)).toBeVisible();
    await page.keyboard.press('ControlOrMeta+KeyZ');
    await expect(alarm(page, /^Gym, 7:30 AM/)).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('⌘↩ presses the main button from any field, and not when the form would refuse it', async ({
    page,
  }) => {
    const errors = watchErrors(page);
    await openApp(page);
    await newTimer(page, '5m', 'Tea');
    await card(page, /^Tea/).click();
    await page.keyboard.press('Enter');
    const timerEditor = page.getByRole('dialog', { name: 'Edit Timer' });
    await timerEditor.getByRole('textbox', { name: 'Label' }).fill('Green tea');
    await page.keyboard.press('ControlOrMeta+Enter');
    await expect(timerEditor).toBeHidden();
    await expect(card(page, /^Green tea/)).toBeVisible();

    await page.keyboard.press('ControlOrMeta+Digit3');
    await newAlarm(page, '7:30 am', 'Gym');
    await alarm(page, /^Gym, 7:30 AM/).click();
    await page.keyboard.press('Enter');
    const alarmEditor = page.getByRole('dialog', { name: 'Edit Alarm' });
    await alarmEditor.getByRole('combobox', { name: 'Sound' }).focus();
    await page.keyboard.press('ControlOrMeta+Enter');
    await expect(alarmEditor).toBeHidden();

    await alarm(page, /^Gym, 7:30 AM/).click();
    await page.keyboard.press('Enter');
    await alarmEditor.getByRole('textbox', { name: /^Time/ }).fill('soon');
    await alarmEditor.getByRole('checkbox', { name: 'Snooze' }).focus();
    await page.keyboard.press('ControlOrMeta+Enter');
    await expect(alarmEditor).toBeVisible();
    await expect(alarmEditor.getByText(/^Type a time like/)).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('Done keeps an editor open on a time that doesn’t read; Escape drops only that field', async ({
    page,
  }) => {
    await openApp(page);
    await page.keyboard.press('ControlOrMeta+Digit3');
    await newAlarm(page, '7:30 am', 'Gym');
    await alarm(page, /^Gym, 7:30 AM/).click();
    await page.keyboard.press('Enter');
    const editor = page.getByRole('dialog', { name: 'Edit Alarm' });
    await editor.getByRole('textbox', { name: /^Time/ }).fill('soon');
    await editor.getByRole('textbox', { name: 'Label' }).fill('Swim');
    await editor.getByRole('button', { name: 'Done' }).click();
    await expect(editor).toBeVisible();
    await expect(editor.getByText(/^Type a time like/)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(editor).toBeHidden();
    await expect(alarm(page, /^Swim, 7:30 AM/)).toBeVisible();
  });
});

test.describe('Stopwatch', () => {
  test('starts, laps and stops from the keyboard', async ({ page }) => {
    const errors = watchErrors(page);
    await openApp(page);
    await page.keyboard.press('ControlOrMeta+Digit2');
    await expect(tab(page, 'Stopwatch')).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Space');
    await page.clock.runFor(3000);
    await page.keyboard.press('KeyL');
    await page.clock.runFor(2000);
    await page.keyboard.press('Space');
    await expect(page.getByText('Stopwatch stopped at 00:05')).toBeAttached();
    const laps = page.getByRole('list', { name: 'Laps' }).getByRole('listitem');
    await expect(laps).toHaveCount(2);
    await expect(laps.last()).toContainText('Lap 1');
    await expect(page.getByText('grey hand: this lap', { exact: true })).toBeVisible();
    await page.keyboard.press('KeyR');
    await expect(page.getByText('Stopwatch stopped at 00:00')).toBeAttached();
    expect(errors).toEqual([]);
  });
});

test.describe('Timers', () => {
  test('a timer done long ago says so in days, inside a full ring', async ({ page }) => {
    const errors = watchErrors(page);
    await openApp(page);
    await newTimer(page, '1m', 'Eggs');
    await page.clock.runFor(61_000);
    await page.keyboard.press('Escape');
    await page.clock.fastForward(3 * 24 * 60 * 60_000);
    const status = page.getByText('Done 3 days ago', { exact: true });
    await expect(status).toBeVisible();
    // Nothing paints over the status, and its corners sit inside the ring's circle, clear of the stroke.
    const clear = await status.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const ring = el.closest('.al-timer')!.querySelector('.al-timer-ring')!.getBoundingClientRect();
      const ends = [r.left + 1, r.right - 1].map((x) => document.elementFromPoint(x, r.top + r.height / 2));
      const cx = ring.left + ring.width / 2;
      const cy = ring.top + ring.height / 2;
      // The track's inner edge: radius 47 less half the 5-wide stroke, in a 100-wide view box.
      const inner = ((47 - 2.5) / 100) * ring.width;
      const corners = [r.left, r.right].flatMap((x) =>
        [r.top, r.bottom].map((y) => Math.hypot(x - cx, y - cy)),
      );
      return ends.every((hit) => el.contains(hit)) && corners.every((d) => d < inner - 4);
    });
    expect(clear).toBe(true);
    await expect(card(page, /, done$/).locator('circle[stroke-dashoffset="0"]')).toHaveCount(1);
    expect(errors).toEqual([]);
  });

  test('the arrow keys move between the timers and the New Timer card, and wrap', async ({ page }) => {
    const errors = watchErrors(page);
    await openApp(page);
    await newTimer(page, '3m', 'Pasta');
    await newTimer(page, '5m', 'Tea');
    const focused = () =>
      page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        return el?.getAttribute('aria-label') ?? el?.textContent ?? '';
      });
    await card(page, /^Pasta/).focus();
    await page.keyboard.press('ArrowRight');
    await expect.poll(focused).toMatch(/^Tea, /);
    // After the timers come the New Timer card's buttons: the common lengths, then Custom….
    await page.keyboard.press('ArrowRight');
    await expect.poll(focused).toBe('1 min');
    await page.keyboard.press('Enter');
    await expect(card(page, /^1 min timer, 1 minute left$/)).toBeVisible();
    await card(page, /^Pasta/).focus();
    await page.keyboard.press('ArrowLeft');
    await expect.poll(focused).toBe('+ Custom…');
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'New Timer' });
    await expect(dialog.getByRole('textbox', { name: 'Length' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    // ↓ from the tab row goes into the tab.
    await tab(page, 'Timers').focus();
    await page.keyboard.press('ArrowDown');
    await expect.poll(focused).toMatch(/^(Pasta|Tea|1 min timer), /);
    expect(errors).toEqual([]);
  });

  test('a new timer counts down, pauses, and comes back after Delete and Undo', async ({ page }) => {
    const errors = watchErrors(page);
    await openApp(page);
    await page.keyboard.press('ControlOrMeta+Digit1');
    await expect(card(page, /^New timer$/)).toBeVisible();
    await expect(
      page.getByRole('list', { name: 'Timers' }).getByRole('listitem', { name: /, / }),
    ).toHaveCount(0);
    await newTimer(page, '3m', 'Pasta');
    await expect(card(page, /^Pasta, 3 minutes left$/)).toBeVisible();
    await page.clock.runFor(60_000);
    await expect(card(page, /^Pasta, 2 minutes left$/)).toBeVisible();
    await card(page, /^Pasta/).focus();
    await page.keyboard.press('Space');
    // The page's clock keeps going between steps, so a paused timer can read a second or two under 2 minutes.
    const paused = /^Pasta, (2 minutes|1 minute \d+ seconds) left, paused$/;
    await expect(card(page, paused)).toBeVisible();
    await page.keyboard.press('Delete');
    await expect(card(page, /^Pasta/)).toHaveCount(0);
    await expect(notice(page)).toHaveText('Deleted “Pasta”.Undo');
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(card(page, paused)).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('+1 min adds a minute, and the ⋯ button opens the timer menu', async ({ page }) => {
    const errors = watchErrors(page);
    await openApp(page);
    await newTimer(page, '3m', 'Pasta');
    await card(page, /^Pasta/)
      .getByRole('button', { name: '+1 min' })
      .click();
    await expect(card(page, /^Pasta, (4 minutes|3 minutes \d+ seconds) left$/)).toBeVisible();
    await card(page, /^Pasta/)
      .getByRole('button', { name: 'Pasta actions' })
      .click();
    const menu = page.getByRole('menu', { name: 'Timer actions' });
    await expect(menu).toBeVisible();
    await menu.getByRole('menuitem', { name: 'Add 1 Minute' }).click();
    await expect(menu).toBeHidden();
    await expect(card(page, /^Pasta, (5 minutes|4 minutes \d+ seconds) left$/)).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('Delete acts on the card that holds focus, even on one of its buttons', async ({ page }) => {
    await openApp(page);
    await newTimer(page, '3m', 'Pasta');
    await newTimer(page, '5m', 'Tea');
    await card(page, /^Tea/).focus();
    await card(page, /^Pasta/)
      .getByRole('button', { name: 'Pasta actions' })
      .focus();
    await page.keyboard.press('Delete');
    await expect(card(page, /^Pasta/)).toHaveCount(0);
    await expect(card(page, /^Tea/)).toHaveCount(1);
    // Focus moves to the card beside it, so the next Delete goes on from there.
    await expect(card(page, /^Tea/)).toBeFocused();
    await page.keyboard.press('Delete');
    await expect(card(page, /^Tea/)).toHaveCount(0);
  });

  test('a preset saved from New Timer starts from the New Timer card', async ({ page }) => {
    await openApp(page);
    await page.keyboard.press('ControlOrMeta+Digit1');
    await page.keyboard.press('KeyN');
    const dialog = page.getByRole('dialog', { name: 'New Timer' });
    await expect(dialog.getByRole('textbox', { name: 'Length' })).toBeFocused();
    await page.keyboard.type('25:00');
    await dialog.getByRole('textbox', { name: 'Label' }).fill('Focus');
    await dialog.getByRole('button', { name: 'Save as Preset' }).click();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await page
      .getByRole('list', { name: 'Start a timer' })
      .getByRole('button', { name: /^Focus/ })
      .click();
    await expect(card(page, /^Focus, 25 minutes left$/)).toBeVisible();
  });
});

test.describe('Ringing', () => {
  test('a finished timer rings until Stop, and its card says Done', async ({ page }) => {
    const errors = watchErrors(page);
    await openApp(page);
    await newTimer(page, '1m', 'Tea');
    await page.clock.runFor(61_000);
    const sheet = page.getByRole('alertdialog', { name: 'Tea · Timer done' });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Stop' })).toBeFocused();
    await expect(sheet.getByText('Tea', { exact: true }), 'the title already names it').toHaveCount(0);
    await page.keyboard.press('Enter');
    await expect(sheet).toBeHidden();
    await expect(card(page, /^Tea, done$/)).toBeVisible();
    await page.clock.runFor(60_000);
    await expect(sheet, 'it rings once').toBeHidden();
    expect(errors).toEqual([]);
  });

  test('the sound goes on while the page’s timers are held back, and stops with Stop', async ({ page }) => {
    const errors = watchErrors(page);
    await openApp(page);
    await newTimer(page, '1m', 'Tea');
    await page.clock.runFor(61_000);
    const stop = page.getByRole('alertdialog').getByRole('button', { name: 'Stop' });
    await expect(stop).toBeVisible();
    // From here the page's clock stands still, so no timer runs; the sound is real. A cycle of Chimes is 2.6 s.
    await page.waitForTimeout(3000);
    await expect.poll(() => loudness(page), { intervals: [50], timeout: 3000 }).toBeGreaterThan(0.001);
    await stop.click();
    await page.waitForTimeout(300);
    for (let i = 0; i < 10; i++) {
      expect(await loudness(page)).toBe(0);
      await page.waitForTimeout(100);
    }
    expect(errors).toEqual([]);
  });

  test('Esc stops the ringing sheet too', async ({ page }) => {
    const errors = watchErrors(page);
    await openApp(page);
    await newTimer(page, '1m', 'Eggs');
    await page.clock.runFor(61_000);
    const sheet = page.getByRole('alertdialog', { name: 'Eggs · Timer done' });
    await expect(sheet.getByRole('button', { name: 'Stop' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expect(card(page, /^Eggs, done$/)).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('the ringing sheet comes in front of an open dialog, which is still there after Stop', async ({
    page,
  }) => {
    await openApp(page);
    await newTimer(page, '1m', 'Tea');
    await page.keyboard.press('KeyN');
    const dialog = page.getByRole('dialog', { name: 'New Timer' });
    await expect(dialog.getByRole('textbox', { name: 'Length' })).toBeFocused();
    await page.keyboard.type('25');
    await page.clock.runFor(61_000);
    const sheet = page.getByRole('alertdialog', { name: 'Tea · Timer done' });
    await sheet.getByRole('button', { name: 'Stop' }).click({ timeout: 2000 });
    await expect(sheet).toBeHidden();
    await expect(dialog.getByRole('textbox', { name: 'Length' })).toHaveValue('25');
  });
});

test.describe('Keeping your data', () => {
  test('timers are in clock.json, survive a reload and pick up changes made elsewhere', async ({ page }) => {
    await openApp(page);
    await newTimer(page, '10m', 'Laundry');
    await expect(saved(page)).toBeAttached();
    const data = await readClock(page);
    expect(data?.timers).toHaveLength(1);
    await page.reload();
    await expect(card(page, /^Laundry, 10 minutes left$/)).toBeVisible();
    const timers = (data?.timers ?? []) as { label: string }[];
    await writeClock(page, { ...data, timers: timers.map((t) => ({ ...t, label: 'Dishes' })) });
    await expect(card(page, /^Dishes, /)).toBeVisible();
  });

  test('a change made here while another window changed the file is merged with it', async ({ page }) => {
    await openApp(page);
    await newTimer(page, '10m', 'Laundry');
    await expect(saved(page)).toBeAttached();
    const data = await readClock(page);
    const timers = (data?.timers ?? []) as { label: string }[];
    await writeClock(
      page,
      { ...data, timers: timers.map((t) => ({ ...t, label: 'Dishes' })) },
      { reload: false },
    );
    await runCommand(page, 'Pause All Timers');
    await expect(notice(page)).toContainText('Merged with changes made elsewhere.');
    await expect(card(page, /^Dishes, .*paused/i)).toBeVisible();
    const onDisk = (await readClock(page))?.timers as { label: string; state: string }[];
    expect(onDisk.map((t) => [t.label, t.state])).toEqual([['Dishes', 'paused']]);
  });

  test('when both sides changed the same timer, Keep Mine and Use Theirs choose', async ({ page }) => {
    await openApp(page);
    await newTimer(page, '10m', 'Laundry');
    await expect(saved(page)).toBeAttached();
    const data = await readClock(page);
    await writeClock(page, { ...data, timers: [] }, { reload: false });
    await runCommand(page, 'Pause All Timers');
    const ask = page.getByRole('dialog', { name: 'Clock changed somewhere else' });
    await expect(ask.getByRole('listitem')).toHaveText(['Laundry']);
    await expect(ask.getByRole('button', { name: 'Keep Mine' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(ask).toBeVisible();
    // ⌘↩ never overwrites: only a click or Enter on the button itself does.
    await page.keyboard.press('ControlOrMeta+Enter');
    await expect(ask).toBeVisible();
    await ask.getByRole('button', { name: 'Keep Mine' }).click();
    await expect(ask).toBeHidden();
    await expect(saved(page)).toBeAttached();
    expect(((await readClock(page))?.timers as unknown[]).length).toBe(1);

    await writeClock(page, { ...(await readClock(page)), timers: [] }, { reload: false });
    await card(page, /^Laundry, /)
      .getByRole('button', { name: 'Resume' })
      .click();
    await ask.getByRole('button', { name: 'Use Theirs' }).click();
    await expect(ask).toBeHidden();
    await expect(card(page, /^Laundry, /)).toBeHidden();
    await expect(saved(page)).toBeAttached();
    expect((await readClock(page))?.timers).toEqual([]);
  });

  test('a file from a newer Alarmony is shown read-only and left as it is', async ({ page }) => {
    await openApp(page);
    await newTimer(page, '10m', 'Laundry');
    await expect(saved(page)).toBeAttached();
    const newer = { ...(await readClock(page)), format: 99 };
    await writeClock(page, newer);
    await expect(notice(page)).toContainText('made by a newer Alarmony');
    await expect(card(page, /^Laundry, /)).toBeVisible();
    await page.keyboard.press('ControlOrMeta+k');
    await commandMenu(page).getByRole('combobox').fill('Pause All Timers');
    const pause = commandMenu(page).getByRole('option', { name: /Pause All Timers/ });
    await expect(pause).toHaveAttribute('aria-disabled', 'true');
    await expect(pause).toHaveAttribute('title', /made by a newer Alarmony\. To change it, reload the page/);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    await expect(card(page, /^Laundry, .*paused/i)).toBeHidden();
    expect((await readClock(page))?.format).toBe(99);
    await expect(where(page, 'Stored in this browser')).toBeVisible();
    // The presets can't start a timer, and look it.
    const chip = page.getByRole('list', { name: 'Start a timer' }).getByRole('button').first();
    await expect(chip).toBeDisabled();
    await expect(chip).toHaveCSS('opacity', '0.5');
  });

  test('unsaved changes from last time come back, and only Discard throws them away', async ({ page }) => {
    await openApp(page);
    await newTimer(page, '10m', 'Laundry');
    await expect(saved(page)).toBeAttached();
    const data = await readClock(page);
    const timers = (data?.timers ?? []) as { label: string }[];
    const unsaved = { ...data, timers: timers.map((t) => ({ ...t, label: 'Ironing' })) };
    await page.evaluate((text) => localStorage.setItem('alarmony.unsaved', text), JSON.stringify(unsaved));
    await page.reload();
    const ask = page.getByRole('dialog', { name: 'Restore unsaved changes?' });
    await expect(ask.getByRole('button', { name: 'Restore' })).toBeFocused();
    await expect(ask.getByRole('listitem')).toHaveText(['Ironing']);
    await page.keyboard.press('Escape');
    await expect(ask).toBeVisible();
    // ⌘↩ never overwrites: only a click or Enter on the button itself does.
    await page.keyboard.press('ControlOrMeta+Enter');
    await expect(ask).toBeVisible();
    await ask.getByRole('button', { name: 'Restore' }).click();
    await expect(card(page, /^Ironing, /)).toBeVisible();
  });
});

test.describe('Keeping your data', () => {
  test('Export downloads clock.json, and Import replaces the clock until Undo', async ({ page }) => {
    await openApp(page);
    await newTimer(page, '10m', 'Laundry');
    await expect(saved(page)).toBeAttached();
    const download = page.waitForEvent('download');
    await runCommand(page, 'Export clock.json');
    const file = await download;
    expect(file.suggestedFilename()).toBe('clock.json');
    const exported = JSON.parse(await readStream(await file.createReadStream())) as Record<string, unknown>;
    expect(exported).toEqual(await readClock(page));

    const timers = exported.timers as { label: string }[];
    const other = { ...exported, timers: timers.map((t) => ({ ...t, label: 'Dishes' })) };
    const chooser = page.waitForEvent('filechooser');
    await runCommand(page, 'Import clock.json');
    await (
      await chooser
    ).setFiles({
      name: 'clock.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(other)),
    });
    await expect(card(page, /^Dishes, /)).toBeVisible();
    await expect(notice(page)).toContainText('Imported clock.json.');
    await notice(page).getByRole('button', { name: 'Undo' }).click();
    await expect(card(page, /^Laundry, /)).toBeVisible();
  });

  test(
    'Open Folder moves the clock into a picked folder, and back to the browser',
    { tag: '@browser-storage' },
    async ({ page }) => {
      // The folder picker is the browser's own window; here it hands back a folder in the page's storage.
      await page.addInitScript(() => {
        Object.assign(window, {
          showDirectoryPicker: async () =>
            (await navigator.storage.getDirectory()).getDirectoryHandle('picked', { create: true }),
        });
      });
      await openApp(page);
      await newTimer(page, '10m', 'Laundry');
      await expect(saved(page)).toBeAttached();
      const loaded = page.waitForEvent('load');
      await runCommand(page, 'Open Folder');
      await loaded;
      await page.getByRole('tablist', { name: 'Clock' }).waitFor();
      await expect(where(page, 'picked')).toBeVisible();
      await expect(card(page, /^Laundry, /)).toBeVisible();

      await newTimer(page, '5m', 'Tea');
      await expect(saved(page)).toBeAttached();
      const inFolder = await page.evaluate(async () => {
        const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('picked');
        const text = await (await (await dir.getFileHandle('clock.json')).getFile()).text();
        return (JSON.parse(text) as { timers: { label: string }[] }).timers.map((t) => t.label);
      });
      expect(inFolder.sort()).toEqual(['Laundry', 'Tea']);
      expect(((await readClock(page))?.timers as unknown[]).length).toBe(1);

      const back = page.waitForEvent('load');
      await runCommand(page, 'Use This Browser');
      await back;
      await page.getByRole('tablist', { name: 'Clock' }).waitFor();
      await expect(where(page, 'Stored in this browser')).toBeVisible();
      await expect(card(page, /^Tea, /)).toBeVisible();
    },
  );

  test('a browser whose own storage won’t open still starts, keeping the clock for this tab', async ({
    page,
  }) => {
    // Some browsers have the private file system but refuse it, such as a private window or some WebKit builds.
    await page.addInitScript(() => {
      Object.defineProperty(StorageManager.prototype, 'getDirectory', {
        value: () =>
          Promise.reject(
            new DOMException('The operation failed for an unknown transient reason', 'UnknownError'),
          ),
      });
    });
    await openApp(page);
    await expect(notice(page)).toContainText('nothing here is saved after the tab closes');
    await newTimer(page, '10m', 'Laundry');
    await expect(card(page, /^Laundry, /)).toBeVisible();
  });

  test('without the folder picker, Open Folder shows a folder read-only and Use This Browser goes back', async ({
    page,
  }) => {
    // Firefox and Safari have no showDirectoryPicker; they hand over a copy of the folder's files instead.
    await page.addInitScript(() => {
      Object.defineProperty(window, 'showDirectoryPicker', { value: undefined });
    });
    const errors = watchErrors(page);
    await openApp(page);
    await newTimer(page, '10m', 'Laundry');
    await expect(saved(page)).toBeAttached();

    const chooser = page.waitForEvent('filechooser');
    const loaded = page.waitForEvent('load');
    await runCommand(page, 'Open Folder');
    await (await chooser).setFiles(FOLDER);
    await loaded;
    await page.getByRole('tablist', { name: 'Clock' }).waitFor();
    await expect(where(page, 'Alarmony (read-only)')).toBeVisible();
    await expect(notice(page)).toContainText('is read-only in this browser');
    await expect(card(page, /^Pasta, /)).toBeVisible();
    await expect(page.getByRole('button', { name: 'New Timer' })).toBeDisabled();
    await expect(
      page.getByRole('list', { name: 'Start a timer' }).getByRole('button').first(),
    ).toBeDisabled();

    await page.keyboard.press('ControlOrMeta+k');
    await commandMenu(page).getByRole('combobox').fill('New Timer');
    const newTimerOption = commandMenu(page)
      .getByRole('option', { name: /New Timer/ })
      .first();
    await expect(newTimerOption).toHaveAttribute('aria-disabled', 'true');
    await expect(newTimerOption).toHaveAttribute('title', /read-only in this browser/);
    await page.keyboard.press('Escape');

    const download = page.waitForEvent('download');
    await runCommand(page, 'Export clock.json');
    const exported = JSON.parse(await readStream(await (await download).createReadStream())) as {
      timers: { label: string }[];
    };
    expect(exported.timers.map((t) => t.label)).toEqual(['Pasta']);

    await runCommand(page, 'World Clock');
    await expect(place(page, /^Office, /)).toBeVisible();

    const back = page.waitForEvent('load');
    await runCommand(page, 'Use This Browser');
    await back;
    await page.getByRole('tablist', { name: 'Clock' }).waitFor();
    await expect(where(page, 'Stored in this browser')).toBeVisible();
    await runCommand(page, 'Timers');
    await expect(card(page, /^Laundry, /)).toBeVisible();
    expect(errors).toEqual([]);
  });
});

test.describe('Commands and shortcuts', () => {
  test('⌘K runs a command by name and ⌘/ lists the shortcuts', async ({ page }) => {
    const errors = watchErrors(page);
    await openApp(page);
    await expect(tab(page, 'Timers')).toHaveAttribute('aria-selected', 'true');
    await runCommand(page, 'Stopwatch');
    await expect(tab(page, 'Stopwatch')).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('ControlOrMeta+Slash');
    const shortcuts = page.getByRole('dialog', { name: 'Keyboard Shortcuts' });
    await expect(shortcuts.getByText('Start or Stop Stopwatch')).toBeVisible();
    await expect(shortcuts.getByRole('button', { name: 'Done' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(shortcuts).toBeHidden();
    expect(errors).toEqual([]);
  });

  test('← and → move along the tab row, and ⇧⌘Z redoes what ⌘Z undid', async ({ page }) => {
    const errors = watchErrors(page);
    await openApp(page);
    await page.getByRole('tab', { name: 'Timers' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('tab', { name: 'Stopwatch', selected: true })).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByRole('tab', { name: 'Timers', selected: true })).toBeFocused();
    await newTimer(page, '5m', 'Rice');
    await card(page, /^Rice/).focus();
    await page.keyboard.press('Delete');
    await expect(card(page, /^Rice/)).toHaveCount(0);
    await page.keyboard.press('ControlOrMeta+KeyZ');
    await expect(card(page, /^Rice/)).toHaveCount(1);
    await page.keyboard.press('ControlOrMeta+Shift+KeyZ');
    await expect(card(page, /^Rice/)).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('Press a Shortcut says what a key runs without running it, and Esc always gets out', async ({
    page,
  }) => {
    const errors = watchErrors(page);
    await openApp(page);
    await runCommand(page, 'Stopwatch');
    await page.keyboard.press('ControlOrMeta+Slash');
    const shortcuts = page.getByRole('dialog', { name: 'Keyboard Shortcuts' });
    await shortcuts.getByRole('button', { name: 'Press a Shortcut…' }).click();
    const answer = shortcuts.getByRole('status');
    await expect(answer).toContainText('Press a key');
    await page.keyboard.press('Space');
    await expect(answer).toContainText('Start or Stop Stopwatch');
    await page.keyboard.press('ControlOrMeta+k');
    await expect(answer).toContainText('runs Command Menu');
    await expect(commandMenu(page)).toBeHidden();
    await page.keyboard.press('ControlOrMeta+Alt+j');
    await expect(answer).toContainText('runs no command.');
    await shortcuts.getByRole('button', { name: 'Stop' }).click();
    await expect(answer).toBeHidden();
    await expect(page.getByText(/^Stopwatch stopped/)).toBeAttached();
    await shortcuts.getByRole('button', { name: 'Press a Shortcut…' }).click();
    await page.keyboard.press('Escape');
    await expect(shortcuts).toBeHidden();
    await page.keyboard.press('ControlOrMeta+k');
    await expect(commandMenu(page)).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('right-click menus act on their item, and Shift+F10 opens one from the keyboard', async ({ page }) => {
    const errors = watchErrors(page);
    await openApp(page);
    await newTimer(page, '3m', 'Pasta');
    const menu = page.getByRole('menu', { name: 'Timer actions' });
    await card(page, /^Pasta/).click({ button: 'right' });
    await expect(menu.getByRole('menuitem', { name: 'Pause' })).toBeFocused();
    await expect(menu.getByRole('menuitem', { name: 'Cancel Timer' })).toBeVisible();
    await menu.getByRole('menuitem', { name: 'Save as Preset' }).click();
    await expect(menu).toBeHidden();
    const chip = page.getByRole('list', { name: 'Start a timer' }).getByRole('listitem').first();
    await chip.click({ button: 'right' });
    await page
      .getByRole('menu', { name: 'Preset actions' })
      .getByRole('menuitem', { name: 'Rename…' })
      .click();
    const rename = page.getByRole('dialog', { name: 'Rename Preset' });
    await rename.getByRole('textbox', { name: 'Label' }).fill('Spaghetti');
    await rename.getByRole('button', { name: 'Rename' }).click();
    await expect(chip).toContainText('Spaghetti');
    await card(page, /^Pasta/).focus();
    await page.keyboard.press('Shift+F10');
    await expect(menu).toBeVisible();
    await page.keyboard.press('ArrowUp');
    await expect(menu.getByRole('menuitem', { name: 'Delete' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(card(page, /^Pasta/)).toBeFocused();
    await page.keyboard.press('Shift+F10');
    await page.keyboard.press('Enter');
    await expect(card(page, /^Pasta, .* paused$/)).toBeVisible();
    expect(errors).toEqual([]);
  });
});

test.describe('Look', () => {
  test('the theme setting sticks after a reload', async ({ page }) => {
    await openApp(page);
    await page.keyboard.press('ControlOrMeta+Comma');
    const settings = page.getByRole('dialog', { name: 'Settings' });
    await settings.getByRole('combobox', { name: 'Theme' }).selectOption('dark');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.keyboard.press('Escape');
    await openApp(page);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  });

  test('every dropdown, checkbox and slider is drawn by the app, with room for the chevron', async ({
    page,
  }) => {
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await openApp(page);
      await page.keyboard.press('ControlOrMeta+Comma');
      const settings = page.getByRole('dialog', { name: 'Settings' });
      await expect(settings).toBeVisible();
      const looks = await settings.evaluate((root) =>
        [...root.querySelectorAll('select, input[type=checkbox], input[type=range]')].map((el) => {
          const css = getComputedStyle(el);
          return {
            tag: el.tagName === 'SELECT' ? 'select' : (el as HTMLInputElement).type,
            appearance: css.appearance,
            chevron: css.backgroundImage.includes('svg'),
            room: parseFloat(css.paddingRight) - parseFloat(css.backgroundSize) - 10,
          };
        }),
      );
      expect(looks.filter((l) => l.tag === 'select')).toHaveLength(3);
      for (const l of looks) {
        expect(l.appearance, `${l.tag} in ${scheme}`).toBe('none');
        if (l.tag === 'select') {
          expect(l.chevron, `select chevron in ${scheme}`).toBe(true);
          expect(l.room, `space between a select's text and its chevron in ${scheme}`).toBeGreaterThanOrEqual(
            4,
          );
        }
      }
    }
  });

  test('an alarm switch that is off still stands out from its card in dark mode', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await openApp(page);
    await page.keyboard.press('ControlOrMeta+Digit3');
    await newAlarm(page, '905', 'Stand up');
    const sw = page.getByRole('switch').first();
    await sw.click();
    await expect(sw).toHaveAttribute('aria-checked', 'false');
    const ratios = await sw.evaluate((el) => {
      const rgb = (c: string) => (c.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
      const lum = (c: string) => {
        const [r, g, b] = rgb(c).map((v) => {
          const x = v / 255;
          return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
      };
      const ratio = (a: string, b: string) => {
        const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
        return (hi! + 0.05) / (lo! + 0.05);
      };
      const card = getComputedStyle(el.closest('.al-alarm')!).backgroundColor;
      const knob = getComputedStyle(el.querySelector('.al-switch-knob')!).backgroundColor;
      return [ratio(getComputedStyle(el).borderTopColor, card), ratio(knob, card)];
    });
    for (const r of ratios) expect(r).toBeGreaterThanOrEqual(3);
  });

  test('at phone width each tab fits on one line and the + sits beside them', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 700 });
    await openApp(page);
    const tabs = await page
      .getByRole('tab')
      .evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON()));
    const plus = (await page.getByRole('banner').getByRole('button', { name: /^New/ }).boundingBox())!;
    const bar = (await page.getByRole('banner').boundingBox())!;
    for (const t of tabs) {
      expect(t.height).toBeLessThan(32);
      expect(t.right).toBeLessThanOrEqual(plus.x);
      expect(t.top).toBeGreaterThanOrEqual(bar.y);
    }
  });

  test('the selected tab is a filled accent pill with no line along its rounded bottom', async ({ page }) => {
    await openApp(page);
    const look = await page.getByRole('tab', { selected: true }).evaluate((el) => {
      const probe = document.createElement('span');
      probe.style.color = 'var(--al-accent)';
      document.body.append(probe);
      const accent = getComputedStyle(probe).color;
      probe.remove();
      const s = getComputedStyle(el);
      return { fill: s.backgroundColor, accent, shadow: s.boxShadow, border: s.borderBottomWidth };
    });
    expect(look.fill).toBe(look.accent);
    expect(look.shadow).not.toContain('inset');
    expect(look.border).toBe('0px');
  });
});

test.describe('Commands and shortcuts', () => {
  /** What has focus, and how it shows: the browser's own ring has outline-style auto; the app's is solid. */
  const focusLook = (page: Page) =>
    page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      const css = getComputedStyle(el);
      return {
        name: el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 30) ?? el.tagName,
        outline: css.outlineStyle,
        width: parseFloat(css.outlineWidth),
        appRing: el.classList.contains('al-focus'),
      };
    });

  for (const scheme of ['light', 'dark'] as const)
    test(`Tab never shows the browser's own focus ring, and always shows the app's (${scheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      const errors = watchErrors(page);
      await openApp(page);
      await newTimer(page, '3m', 'Pasta');
      await newTimer(page, '5m', 'Tea');
      for (const t of ['Timers', 'Stopwatch', 'Alarms', 'World Clock']) {
        await tab(page, t).click();
        await page.locator('body').click({ position: { x: 2, y: 2 } });
        for (let i = 0; i < 14; i++) {
          await page.keyboard.press('Tab');
          const look = await focusLook(page);
          if (!look) continue;
          expect(look.outline, `${t}: ${look.name}`).not.toBe('auto');
          expect(look.appRing || (look.outline === 'solid' && look.width > 0), `${t}: ${look.name}`).toBe(
            true,
          );
        }
      }
      expect(errors).toEqual([]);
    });

  test('the arrow keys move the selection and the focus ring together, and Tab finds only the selected card', async ({
    page,
  }) => {
    const errors = watchErrors(page);
    await openApp(page);
    await newTimer(page, '3m', 'Pasta');
    await newTimer(page, '5m', 'Tea');
    const pasta = card(page, /^Pasta/);
    const tea = card(page, /^Tea/);
    await pasta.click();
    await expect(pasta).toHaveClass(/al-selected/);
    await expect(pasta).toHaveClass(/al-focus/);
    await page.keyboard.press('ArrowRight');
    await expect(tea).toBeFocused();
    await expect(tea).toHaveClass(/al-selected/);
    await expect(tea).toHaveClass(/al-focus/);
    await expect(pasta).not.toHaveClass(/al-selected|al-focus/);
    await expect(tea).toHaveAttribute('tabindex', '0');
    await expect(pasta).toHaveAttribute('tabindex', '-1');
    // Leaving the card for the tab row takes the ring away and keeps the selection.
    await tab(page, 'Timers').focus();
    await expect(tea).not.toHaveClass(/al-focus/);
    await expect(tea).toHaveClass(/al-selected/);
    // A command that selects something moves focus there: Undo brings back a deleted card, selected.
    await tea.focus();
    await page.keyboard.press('Delete');
    await expect(tea).toHaveCount(0);
    await expect(pasta).toBeFocused();
    await expect(pasta).toHaveClass(/al-focus/);
    expect(errors).toEqual([]);
  });

  test('closing a dialog puts focus back on the selected card', async ({ page }) => {
    const errors = watchErrors(page);
    await openApp(page);
    await newTimer(page, '3m', 'Pasta');
    await newTimer(page, '5m', 'Tea');
    const pasta = card(page, /^Pasta/);
    await pasta.click();
    await page.keyboard.press('Enter');
    const edit = page.getByRole('dialog', { name: 'Edit Timer' });
    await expect(edit.getByRole('textbox', { name: 'Length' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(edit).toBeHidden();
    await expect(pasta).toBeFocused();
    await expect(pasta).toHaveClass(/al-focus/);
    // A dialog that selects something new hands focus to it, not back to where it opened from.
    await page.keyboard.press('KeyN');
    const add = page.getByRole('dialog', { name: 'New Timer' });
    await expect(add.getByRole('textbox', { name: 'Length' })).toBeFocused();
    await page.keyboard.type('1m');
    await add.getByRole('textbox', { name: 'Label' }).fill('Eggs');
    await page.keyboard.press('Enter');
    await expect(add).toBeHidden();
    const eggs = card(page, /^Eggs/);
    await expect(eggs).toHaveClass(/al-selected/);
    await expect(eggs).toBeFocused();
    await expect(eggs).toHaveClass(/al-focus/);
    await expect(pasta).not.toHaveClass(/al-selected|al-focus/);
    expect(errors).toEqual([]);
  });

  test('Tab and a click give a control the keyboard, and a key that does nothing is kept from the browser', async ({
    page,
  }) => {
    const errors = watchErrors(page);
    await openApp(page);
    const plus = page.getByRole('button', { name: 'New Timer' });
    const tab = page.getByRole('tab', { name: 'Timers' });
    await tab.click();
    await expect(tab).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(plus).toBeFocused();
    await tab.click();
    await plus.click();
    const add = page.getByRole('dialog', { name: 'New Timer' });
    await expect(add.getByRole('textbox', { name: 'Length' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(add).toBeHidden();
    await expect(plus, 'a dialog gives the keyboard back to the button that opened it').toBeFocused();

    await page.keyboard.press('ControlOrMeta+Comma');
    const settings = page.getByRole('dialog', { name: 'Settings' });
    const volume = settings.getByRole('slider', { name: 'Volume' });
    await volume.click();
    await expect(volume).toBeFocused();
    const ring = settings.getByRole('checkbox', { name: 'Ring on this device' });
    await ring.click();
    await expect(ring).toBeFocused();
    await page.keyboard.press('Space');
    await expect(ring).toBeChecked();
    await page.keyboard.press('Escape');

    // Left to WebKit, Backspace goes back a page and a plain key makes a Mac app beep.
    await page.evaluate(() => {
      const taken: string[] = [];
      Object.assign(globalThis, { taken });
      addEventListener('keydown', (e) => void (e.defaultPrevented && taken.push(e.key)));
      (document.activeElement as HTMLElement | null)?.blur();
    });
    for (const key of ['Backspace', 'q', 'Tab']) await page.keyboard.press(key);
    expect(await page.evaluate(() => (globalThis as unknown as { taken: string[] }).taken)).toEqual([
      'Backspace',
      'q',
    ]);
    expect(errors).toEqual([]);
  });

  test('with reduced motion, a menu opened from the keyboard takes focus at once and Esc closes it', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const errors = watchErrors(page);
    await openApp(page);
    await newTimer(page, '3m', 'Pasta');
    const pasta = card(page, /^Pasta/);
    await pasta.focus();
    await page.keyboard.press('Shift+F10');
    const menu = page.getByRole('menu', { name: 'Timer actions' });
    await expect(menu.getByRole('menuitem').first()).toBeFocused();
    // Nothing transitions: even a tiny duration animates every property, visibility included, and a popup
    // that is still becoming visible can't take focus.
    const moving = await page.evaluate(() =>
      [...document.querySelectorAll('[role=menu], [role=menu] *, [role=listitem]')]
        .map((el) => getComputedStyle(el).transitionDuration)
        .filter((d) => d.split(',').some((part) => parseFloat(part) > 0)),
    );
    expect(moving).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(pasta).toBeFocused();
    await expect(pasta).toHaveClass(/al-selected/);
    expect(errors).toEqual([]);
  });
});

test.describe('Look', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('on a touch phone the menus leave out key hints', async ({ page }) => {
    await openApp(page);
    await newTimer(page, '3m', 'Pasta');
    await card(page, /^Pasta/).click({ button: 'right' });
    const menu = page.getByRole('menu', { name: 'Timer actions' });
    await expect(menu).toBeVisible();
    await expect(menu.locator('kbd').first()).toBeHidden();
  });
});
