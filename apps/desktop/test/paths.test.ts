import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { appFile, dataPaths, defaultParent, isAppUrl, startFolder } from '../src/paths.ts';

describe('defaultParent', () => {
  const home = '/Users/me';
  const documents = '/Users/me/Documents';
  const icloud = '/Users/me/Library/Mobile Documents/com~apple~CloudDocs';
  const base = { home, documents, override: false };
  const there = (folders: string[]) => (f: string) => folders.includes(f);

  it('uses the root of iCloud Drive on a Mac that has it', () => {
    expect(defaultParent({ ...base, platform: 'darwin', exists: there([icloud]) })).toEqual({
      folder: icloud,
      label: 'iCloud Drive',
    });
  });

  it('uses Documents on a Mac with iCloud Drive off', () => {
    expect(defaultParent({ ...base, platform: 'darwin', exists: there([]) })).toEqual({
      folder: documents,
      label: 'Documents',
    });
  });

  it('uses Documents on Linux and Windows', () => {
    const linux = { ...base, home: '/home/me', documents: '/home/me/Documents', exists: () => true };
    expect(defaultParent({ ...linux, platform: 'linux' })).toEqual({
      folder: '/home/me/Documents',
      label: 'Documents',
    });
    expect(defaultParent({ ...linux, platform: 'win32' }).label).toBe('Documents');
  });

  it('never picks iCloud Drive during a check or a headless run', () => {
    expect(defaultParent({ ...base, platform: 'darwin', override: true, exists: there([icloud]) })).toEqual({
      folder: documents,
      label: 'Documents',
    });
  });
});

describe('dataPaths', () => {
  const documents = '/Users/me/Documents';

  it('keeps clock.json in Alarmony inside the default parent', () => {
    expect(dataPaths({}, documents)).toEqual({
      userData: null,
      folder: `${documents}/Alarmony`,
      fixed: false,
    });
  });

  it('keeps a check inside its throwaway folder', () => {
    expect(dataPaths({ ALARMONY_USER_DATA: '/tmp/check' }, documents)).toEqual({
      userData: '/tmp/check',
      folder: '/tmp/check/Alarmony',
      fixed: true,
    });
  });

  it('uses the folder ALARMONY_FOLDER names', () => {
    const env = { ALARMONY_USER_DATA: '/tmp/check', ALARMONY_FOLDER: '/tmp/shared' };
    expect(dataPaths(env, documents).folder).toBe('/tmp/shared');
  });
});

describe('the folder at start', () => {
  const documents = '/Users/me/Documents';
  const plain = dataPaths({}, documents);
  const there = (folders: string[]) => (f: string) => folders.includes(f);

  it('asks on the first start', () => {
    expect(startFolder(plain, false, null, there([]))).toEqual({ kind: 'ask', gone: null });
  });

  it('reopens the remembered folder while it is there', () => {
    expect(startFolder(plain, false, '/Volumes/Sync/Clock', there(['/Volumes/Sync/Clock']))).toEqual({
      kind: 'use',
      folder: '/Volumes/Sync/Clock',
    });
  });

  it('asks again, naming it, when the remembered folder is gone', () => {
    expect(startFolder(plain, false, '/Volumes/Sync/Clock', there([]))).toEqual({
      kind: 'ask',
      gone: '/Volumes/Sync/Clock',
    });
  });

  it('never asks during a check or a headless run', () => {
    const check = dataPaths({ ALARMONY_USER_DATA: '/tmp/check' }, documents);
    expect(startFolder(check, false, '/elsewhere', there(['/elsewhere']))).toEqual({
      kind: 'use',
      folder: '/tmp/check/Alarmony',
    });
    expect(startFolder(plain, true, null, there([]))).toEqual({ kind: 'use', folder: plain.folder });
  });
});

describe('app:// files', () => {
  const root = path.resolve('/app/web');

  it('serves only inside the web build', () => {
    expect(appFile(root, '/')).toBe(path.join(root, 'index.html'));
    expect(appFile(root, '/assets/index.js')).toBe(path.join(root, 'assets/index.js'));
    expect(appFile(root, '/../main.js')).toBeNull();
    expect(appFile(root, '/%2e%2e/main.js')).toBeNull();
    expect(appFile(root, '/%E0%A4%A')).toBeNull();
  });

  it('trusts only our own page', () => {
    expect(isAppUrl('app://alarmony/index.html')).toBe(true);
    expect(isAppUrl('app://alarmony.evil/index.html')).toBe(false);
    expect(isAppUrl('https://example.com/')).toBe(false);
    expect(isAppUrl(undefined)).toBe(false);
  });
});
