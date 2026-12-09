/** Where the desktop app keeps its files (PRD §12). No Electron imports, so the tests run it in Node. */
import path from 'node:path';

export interface DataPaths {
  /** Overrides Electron's user-data folder (window place), or null for the default. */
  readonly userData: string | null;
  /** The folder clock.json is in, unless the first-start question picks another. */
  readonly folder: string;
  /** The folder came from ALARMONY_FOLDER or ALARMONY_USER_DATA (a check), so nobody is asked. */
  readonly fixed: boolean;
}

/** The folder the default Alarmony folder goes in, and its name for the first-start question (PRD §3.7). */
export interface DefaultParent {
  readonly folder: string;
  readonly label: 'iCloud Drive' | 'Documents';
}

export interface DefaultParentInput {
  readonly platform: string;
  readonly home: string;
  readonly documents: string;
  /** A check or a headless run: never the real iCloud Drive. */
  readonly override: boolean;
  readonly exists: (folder: string) => boolean;
}

/**
 * The root of iCloud Drive on a Mac that has it turned on (shown in Finder as iCloud Drive), otherwise Documents.
 * A check or a headless run always gets Documents (which it has moved), never the owner's iCloud Drive.
 */
export function defaultParent(input: DefaultParentInput): DefaultParent {
  const { platform, home, documents, override, exists } = input;
  if (!override && platform === 'darwin') {
    const icloud = path.join(home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs');
    if (exists(icloud)) return { folder: icloud, label: 'iCloud Drive' };
  }
  return { folder: documents, label: 'Documents' };
}

/**
 * ALARMONY_FOLDER names the folder clock.json is in; without it, the file is in Alarmony inside `parent`, the
 * folder `defaultParent` picks (PRD §3.7). ALARMONY_USER_DATA moves the window place to a throwaway folder for
 * checks, and the clock with it unless ALARMONY_FOLDER says otherwise, so a check never touches the owner's
 * iCloud Drive or Documents.
 */
export function dataPaths(env: NodeJS.ProcessEnv, parent: string): DataPaths {
  const userData = env.ALARMONY_USER_DATA ? path.resolve(env.ALARMONY_USER_DATA) : null;
  const folder = env.ALARMONY_FOLDER
    ? path.resolve(env.ALARMONY_FOLDER)
    : path.join(userData ?? parent, 'Alarmony');
  return { userData, folder, fixed: !!(env.ALARMONY_FOLDER || env.ALARMONY_USER_DATA) };
}

/** Where clock.json is at start: a folder to use, or the question to ask first (PRD §3.7). */
export type StartFolder =
  { readonly kind: 'use'; readonly folder: string } | { readonly kind: 'ask'; readonly gone: string | null };

/**
 * A folder set for a check, or a headless run, is used as it is. Otherwise the folder remembered in folder.json,
 * while it is still there. A first start asks; so does a remembered folder that is gone, naming it, and nothing is
 * made in its place.
 */
export function startFolder(
  paths: DataPaths,
  headless: boolean,
  remembered: string | null,
  exists: (folder: string) => boolean,
): StartFolder {
  if (paths.fixed || headless) return { kind: 'use', folder: paths.folder };
  if (remembered && exists(remembered)) return { kind: 'use', folder: remembered };
  return { kind: 'ask', gone: remembered };
}

/** Only our own page may use the bridge or be navigated to. */
export function isAppUrl(url: string | undefined | null): boolean {
  return typeof url === 'string' && url.startsWith('app://alarmony/');
}

/** The file under `root` that an app:// path names, or null when it would leave `root`. */
export function appFile(root: string, pathname: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  const file = path.normalize(path.join(root, decoded === '/' ? '/index.html' : decoded));
  return file.startsWith(root + path.sep) ? file : null;
}
