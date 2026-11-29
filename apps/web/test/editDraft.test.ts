import { describe, expect, it } from 'vitest';
import { EditDraft } from '../src/app/editDraft.ts';

interface Fields {
  readonly time: string;
  readonly label: string;
  readonly days: readonly number[];
}

function draft(bad = false) {
  const saved: Partial<Fields>[] = [];
  const d = new EditDraft<Fields>(
    'editAlarm',
    'a1',
    { time: '7:30 AM', label: 'Gym', days: [] },
    (changed) => {
      saved.push(changed);
      return bad && changed.time !== undefined ? 'bad time' : null;
    },
  );
  return { d, saved };
}

describe('an editor that saves as you go', () => {
  it('saves only the fields typed since it opened, once', () => {
    const { d, saved } = draft();
    expect(d.flush(false)).toBe(true);
    d.set({ label: 'Run', days: [1, 2] });
    d.set({ days: [] });
    expect(d.flush(true)).toBe(true);
    expect(saved).toEqual([{ label: 'Run' }]);
    expect(d.flush(true)).toBe(true);
    expect(saved).toHaveLength(1);
  });

  it('Done stays open on a field that doesn’t read; closing saves the rest', () => {
    const { d, saved } = draft(true);
    d.set({ time: 'soon', label: 'Swim' });
    expect(d.flush(false)).toBe(false);
    expect(d.error.value).toBe('bad time');
    expect(d.flush(true)).toBe(true);
    expect(saved).toHaveLength(2);
  });
});
