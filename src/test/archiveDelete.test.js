import { beforeEach, describe, expect, it, vi } from 'vitest';

const { deleteDoc, getDocs, collection, doc } = vi.hoisted(() => ({
  deleteDoc: vi.fn(() => Promise.resolve()),
  getDocs: vi.fn(),
  collection: vi.fn((...path) => ({ type: 'collection', path })),
  doc: vi.fn((...path) => ({ type: 'doc', path })),
}));

vi.mock('firebase/firestore', () => ({ collection, deleteDoc, doc, getDocs }));

import { deleteArchiveDay } from '../services/dataArchive';

describe('数据归档日删除', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getDocs
      .mockResolvedValueOnce({ docs: [{ id: 'record-1' }] })
      .mockResolvedValueOnce({ docs: [{ id: '0' }, { id: '1' }] });
  });

  it('删除归档日下的记录、分片和日期清单', async () => {
    await deleteArchiveDay({ db: {}, appId: 'app-1', userId: 'user-1', dayKey: '2026-08-03' });

    expect(deleteDoc).toHaveBeenCalledTimes(4);
    expect(deleteDoc.mock.calls.map(([target]) => target.path.slice(1))).toEqual([
      ['artifacts', 'app-1', 'users', 'user-1', 'data_archive_days', '2026-08-03', 'records', 'record-1', 'chunks', '0'],
      ['artifacts', 'app-1', 'users', 'user-1', 'data_archive_days', '2026-08-03', 'records', 'record-1', 'chunks', '1'],
      ['artifacts', 'app-1', 'users', 'user-1', 'data_archive_days', '2026-08-03', 'records', 'record-1'],
      ['artifacts', 'app-1', 'users', 'user-1', 'data_archive_days', '2026-08-03'],
    ]);
  });
});
