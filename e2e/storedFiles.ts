/**
 * The page's private file system (OPFS) for Playwright's WebKit, which has none, kept in session storage so it outlives
 * a reload. It holds text files only, which is all Alarmony writes. It runs in the page before the app's own scripts, so
 * it refers to nothing outside itself. A folder can't be kept in IndexedDB as the real one can: a scenario that needs
 * that is tagged `@browser-storage`.
 */
export function storedFiles(): void {
  const PREFIX = 'e2e-file:';
  const folder = (path: string) => ({
    kind: 'directory',
    getDirectoryHandle: async (name: string) => folder(`${path}${name}/`),
    getFileHandle: async (name: string, options: { create?: boolean } = {}) => {
      const key = `${PREFIX}${path}${name}`;
      if (sessionStorage.getItem(key) === null) {
        if (!options.create) throw new DOMException(`${name} is not there`, 'NotFoundError');
        sessionStorage.setItem(key, '');
      }
      return {
        kind: 'file',
        // Not a File: WebKit reports an error when the page reloads while one is being read.
        getFile: async () => {
          const text = sessionStorage.getItem(key) ?? '';
          return { text: async () => text, arrayBuffer: async () => new TextEncoder().encode(text).buffer };
        },
        createWritable: async () => {
          let text = '';
          return {
            write: async (data: string | Uint8Array) => {
              text += typeof data === 'string' ? data : new TextDecoder().decode(data);
            },
            close: async () => sessionStorage.setItem(key, text),
          };
        },
      };
    },
  });
  const root = folder('');
  // On the prototype: WebKit lets `navigator.storage` itself go between uses, with anything set on it.
  Object.defineProperty(StorageManager.prototype, 'getDirectory', {
    configurable: true,
    value: async () => root,
  });
}
