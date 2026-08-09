// 数据归档 Firestore 实时监听契约测试
import { beforeEach, describe, expect, it, vi } from 'vitest';

const firestore = vi.hoisted(() => ({
  collection: vi.fn((...args) => ({ type: 'collection', args })),
  deleteDoc: vi.fn(),
  doc: vi.fn((...args) => ({ type: 'doc', args })),
  getDoc: vi.fn(),
  getDocs: vi.fn(),
  limit: vi.fn(value => ({ type: 'limit', value })),
  onSnapshot: vi.fn(() => vi.fn()),
  orderBy: vi.fn((field, direction) => ({ type: 'orderBy', field, direction })),
  query: vi.fn((...args) => ({ type: 'query', args })),
  setDoc: vi.fn(),
}));

vi.mock('firebase/firestore', () => firestore);

import { listenArchiveDays, listenArchiveRecords } from '../services/dataArchive';

describe('archive realtime listeners', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('subscribes to archive days and maps snapshots, errors, and cleanup', () => {
    const onData = vi.fn();
    const onError = vi.fn();
    const unsubscribe = vi.fn();
    firestore.onSnapshot.mockReturnValueOnce(unsubscribe);

    const stop = listenArchiveDays({
      db: {},
      appId: 'app-1',
      userId: 'user-1',
      onData,
      onError,
    });

    expect(firestore.onSnapshot).toHaveBeenCalledTimes(1);
    const [, handleData, handleError] = firestore.onSnapshot.mock.calls[0];
    handleData({ docs: [{ id: '2026-08-03', data: () => ({ recordCount: 10 }) }] });
    handleError(new Error('listener failed'));
    stop();

    expect(onData).toHaveBeenCalledWith([{ id: '2026-08-03', recordCount: 10 }]);
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'listener failed' }));
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('subscribes to the selected day records and returns a no-op without context', () => {
    const onData = vi.fn();
    const unsubscribeDay = vi.fn();
    const unsubscribeRecords = vi.fn();
    firestore.onSnapshot.mockReturnValueOnce(unsubscribeDay).mockReturnValueOnce(unsubscribeRecords);

    const stop = listenArchiveRecords({
      db: {},
      appId: 'app-1',
      userId: 'user-1',
      dayKey: '2026-08-03',
      onData,
    });

    const [, handleDay] = firestore.onSnapshot.mock.calls[0];
    handleDay({ exists: () => true, data: () => ({ activeOfficialVersionId: 'v2' }) });
    const [, handleData] = firestore.onSnapshot.mock.calls[1];
    handleData({ docs: [{ id: 'record-1', data: () => ({ kind: 'quant-market' }) }] });
    stop();

    expect(onData).toHaveBeenCalledWith([{ recordId: 'record-1', kind: 'quant-market' }]);
    expect(firestore.collection.mock.calls.at(-1).slice(-3)).toEqual(['versions', 'v2', 'records']);
    expect(unsubscribeDay).toHaveBeenCalledTimes(1);
    expect(unsubscribeRecords).toHaveBeenCalledTimes(1);
    expect(listenArchiveRecords({ db: null, appId: '', userId: '', dayKey: '', onData })).toEqual(expect.any(Function));
  });
});
