const DB_NAME = 'peerlink-local';
const DB_VERSION = 1;
const STORES = [
  'conversations',
  'messages',
  'transfer_cache',
  'app_preferences',
  'identity_material',
] as const;

export function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

export function openPeerLinkDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!hasIndexedDb()) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }

    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const storeName of STORES) {
        if (!db.objectStoreNames.contains(storeName)) {
          const keyPath =
            storeName === 'identity_material'
              ? 'peerId'
              : storeName === 'app_preferences'
                ? 'key'
                : 'id';
          db.createObjectStore(storeName, { keyPath });
        }
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
  });
}
