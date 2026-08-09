// 数据归档 V2 草稿仓储：在浏览器本地保留 24 小时的单日采集草稿
export const ARCHIVE_DRAFT_TTL_MS = 24 * 60 * 60 * 1000;
const draftKey = dayKey => `archive-draft:${dayKey}`;

export const saveArchiveDraft = async ({ store, dayKey, bundle, now = Date.now() }) => {
  const draft = { dayKey, bundle, savedAt: now, expiresAt: now + ARCHIVE_DRAFT_TTL_MS };
  await store.set(draftKey(dayKey), draft);
  return draft;
};

export const loadArchiveDraft = async ({ store, dayKey, now = Date.now() }) => {
  const draft = await store.get(draftKey(dayKey));
  if (!draft) return null;
  if (Number(draft.expiresAt) <= now) {
    await store.delete(draftKey(dayKey));
    return null;
  }
  return draft;
};

export const deleteArchiveDraft = ({ store, dayKey }) => store.delete(draftKey(dayKey));

export const createIndexedDbDraftStore = ({ indexedDBImpl = globalThis.indexedDB, dbName = 'fund-tracker-pro-data-archive', storeName = 'drafts' } = {}) => {
  const open = () => new Promise((resolve, reject) => {
    if (!indexedDBImpl) return reject(new Error('IndexedDB unavailable'));
    const request = indexedDBImpl.open(dbName, 1);
    request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains(storeName)) request.result.createObjectStore(storeName); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('IndexedDB open failed'));
  });
  const operate = async (mode, action) => {
    const database = await open();
    try {
      return await new Promise((resolve, reject) => {
        const request = action(database.transaction(storeName, mode).objectStore(storeName));
        request.onsuccess = () => resolve(request.result ?? null);
        request.onerror = () => reject(request.error || new Error('IndexedDB operation failed'));
      });
    } finally { database.close(); }
  };
  return {
    set: (key, value) => operate('readwrite', store => store.put(value, key)),
    get: key => operate('readonly', store => store.get(key)),
    delete: key => operate('readwrite', store => store.delete(key)),
  };
};
