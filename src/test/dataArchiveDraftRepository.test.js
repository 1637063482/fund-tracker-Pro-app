// 数据归档 V2 本地草稿测试：锁定单日草稿、24 小时到期和正式保存后清理
import { describe, expect, it } from 'vitest';
import { deleteArchiveDraft, loadArchiveDraft, saveArchiveDraft } from '../services/dataArchiveV2/draftRepository';

const memoryStore = () => { const values = new Map(); return { set: async (key, value) => values.set(key, value), get: async key => values.get(key) || null, delete: async key => values.delete(key) }; };

describe('archive draft repository', () => {
  it('keeps one current draft per day and expires it after 24 hours', async () => {
    const store = memoryStore();
    await saveArchiveDraft({ store, dayKey: '2026-08-07', bundle: { records: [{ id: 1 }] }, now: 1000 });
    await saveArchiveDraft({ store, dayKey: '2026-08-07', bundle: { records: [{ id: 2 }] }, now: 2000 });
    expect((await loadArchiveDraft({ store, dayKey: '2026-08-07', now: 3000 })).bundle.records[0].id).toBe(2);
    expect(await loadArchiveDraft({ store, dayKey: '2026-08-07', now: 2000 + 24 * 60 * 60 * 1000 + 1 })).toBeNull();
  });

  it('deletes a draft explicitly after official publication', async () => {
    const store = memoryStore();
    await saveArchiveDraft({ store, dayKey: '2026-08-07', bundle: {}, now: 1000 });
    await deleteArchiveDraft({ store, dayKey: '2026-08-07' });
    expect(await loadArchiveDraft({ store, dayKey: '2026-08-07', now: 2000 })).toBeNull();
  });
});
