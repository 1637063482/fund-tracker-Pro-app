// Tests for firestoreDao.js - Data Access Layer
import { describe, it, expect, vi } from 'vitest';

// Mock Firebase modules
vi.mock('firebase/firestore', () => ({
  collection: vi.fn(() => 'collection-ref'),
  doc: vi.fn(() => 'doc-ref'),
  setDoc: vi.fn(() => Promise.resolve()),
  deleteDoc: vi.fn(() => Promise.resolve()),
  onSnapshot: vi.fn((q, cb) => {
    cb({
      forEach: () => {
        // simulate no docs
      }
    });
    return vi.fn(); // unsubscribe
  }),
  query: vi.fn((ref) => ref),
  addDoc: vi.fn(() => Promise.resolve({ id: 'new-id' })),
  getDocs: vi.fn(() => Promise.resolve({
    forEach: vi.fn(),
    docs: [],
    empty: true
  })),
  getDoc: vi.fn(() => Promise.resolve({
    exists: () => false,
    data: () => null
  })),
  updateDoc: vi.fn(() => Promise.resolve()),
  orderBy: vi.fn(() => 'order-by'),
  limit: vi.fn(() => 'limit'),
  where: vi.fn(() => 'where')
}));

vi.mock('../config/firebase', () => ({
  db: {},
  appId: 'test-app-id'
}));

describe('firestoreDao', () => {
  describe('buildPath', () => {
    it('should build correct path without docId', async () => {
      const { buildPath } = await import('../services/firestoreDao');
      const path = buildPath('user1', 'funds');
      expect(path).toEqual(['artifacts', 'test-app-id', 'users', 'user1', 'funds']);
    });

    it('should build correct path with docId', async () => {
      const { buildPath } = await import('../services/firestoreDao');
      const path = buildPath('user1', 'funds', 'fund123');
      expect(path).toEqual(['artifacts', 'test-app-id', 'users', 'user1', 'funds', 'fund123']);
    });
  });

  describe('fundsDao', () => {
    it('should have correct CRUD methods', async () => {
      const { fundsDao } = await import('../services/firestoreDao');
      expect(fundsDao).toHaveProperty('getAll');
      expect(fundsDao).toHaveProperty('save');
      expect(fundsDao).toHaveProperty('delete');
      expect(fundsDao.getAll).toBeInstanceOf(Function);
      expect(fundsDao.save).toBeInstanceOf(Function);
      expect(fundsDao.delete).toBeInstanceOf(Function);
    });

    it('getAll should register onSnapshot listener', async () => {
      const { fundsDao } = await import('../services/firestoreDao');
      const cb = vi.fn();
      const unsub = fundsDao.getAll('user1', cb);
      expect(unsub).toBeInstanceOf(Function);
    });

    it('getAll should keep the Firestore document ID as the fund identity', async () => {
      const { fundsDao } = await import('../services/firestoreDao');
      const { onSnapshot } = await import('firebase/firestore');
      const onData = vi.fn();

      onSnapshot.mockImplementationOnce((_query, onNext) => {
        onNext({
          forEach: (visit) => visit({
            id: 'fund-doc-2',
            data: () => ({ id: 'stale-legacy-id', name: '排序后的资产' })
          })
        });
        return vi.fn();
      });

      fundsDao.getAll('user1', onData);

      expect(onData).toHaveBeenCalledWith([
        { id: 'fund-doc-2', name: '排序后的资产' }
      ]);
    });
  });

  describe('todosDao', () => {
    it('should have correct CRUD methods', async () => {
      const { todosDao } = await import('../services/firestoreDao');
      expect(todosDao).toHaveProperty('getAll');
      expect(todosDao).toHaveProperty('add');
      expect(todosDao).toHaveProperty('update');
      expect(todosDao).toHaveProperty('delete');
    });
  });

  describe('settingsDao', () => {
    it('should have get and set methods', async () => {
      const { settingsDao } = await import('../services/firestoreDao');
      expect(settingsDao).toHaveProperty('get');
      expect(settingsDao).toHaveProperty('set');
    });
  });

  describe('memosDao', () => {
    it('should have correct methods', async () => {
      const { memosDao } = await import('../services/firestoreDao');
      expect(memosDao).toHaveProperty('getAll');
      expect(memosDao).toHaveProperty('save');
      expect(memosDao).toHaveProperty('delete');
    });
  });

  describe('conversationsDao', () => {
    it('should have correct methods', async () => {
      const { conversationsDao } = await import('../services/firestoreDao');
      expect(conversationsDao).toHaveProperty('getAll');
      expect(conversationsDao).toHaveProperty('save');
      expect(conversationsDao).toHaveProperty('delete');
      expect(conversationsDao).toHaveProperty('updateTitle');
    });
  });

  describe('scoringDao', () => {
    it('should have correct methods', async () => {
      const { scoringDao } = await import('../services/firestoreDao');
      expect(scoringDao).toHaveProperty('getAll');
      expect(scoringDao).toHaveProperty('save');
      expect(scoringDao).toHaveProperty('delete');
    });
  });

  describe('analysisReportsDao', () => {
    it('should expose owner-scoped cache read and save methods', async () => {
      const { analysisReportsDao } = await import('../services/firestoreDao');
      expect(analysisReportsDao).toHaveProperty('getAll');
      expect(analysisReportsDao).toHaveProperty('save');
      expect(analysisReportsDao.getAll).toBeInstanceOf(Function);
      expect(analysisReportsDao.save).toBeInstanceOf(Function);
    });
  });

  describe('evidenceTelemetryDao', () => {
    it('writes owner-scoped events and merges owner-scoped daily aggregates', async () => {
      const { evidenceTelemetryDao } = await import('../services/firestoreDao');
      const { addDoc, setDoc, collection, doc } = await import('firebase/firestore');
      vi.clearAllMocks();
      const event = {
        route: 'chat', toolName: 'get_market_snapshot', domain: 'core',
        finalStatus: 'READY', reasonCode: null, source: 'test_source', durationMs: 12,
        attemptCount: 1, retried: false, fallbackUsed: false, recovered: false,
        cancelled: false, createdAt: '2026-08-25T01:00:00.000Z',
        expiresAt: '2026-09-24T01:00:00.000Z',
      };

      await evidenceTelemetryDao.recordEvent('owner-1', event);
      await evidenceTelemetryDao.mergeDailyAggregate('owner-1', '2026-08-25', {
        dayKey: '2026-08-25', eventCount: 1, expiresAt: '2027-02-21T00:00:00.000Z',
      });

      expect(collection).toHaveBeenCalledWith({}, 'artifacts', 'test-app-id', 'users', 'owner-1', 'ai_evidence_events');
      expect(addDoc).toHaveBeenCalledWith('collection-ref', event);
      expect(doc).toHaveBeenCalledWith({}, 'artifacts', 'test-app-id', 'users', 'owner-1', 'ai_evidence_daily', '2026-08-25');
      expect(setDoc).toHaveBeenCalledWith('doc-ref', expect.objectContaining({
        dayKey: '2026-08-25', eventCount: 1,
      }), { merge: true });
    });

    it('rejects non-primitive or URL-bearing event fields at the DAO boundary', async () => {
      const { evidenceTelemetryDao } = await import('../services/firestoreDao');
      const safeEvent = {
        route: 'chat', toolName: 'get_market_snapshot', domain: 'core',
        finalStatus: 'READY', reasonCode: null, source: 'test_source', durationMs: 12,
        attemptCount: 1, retried: false, fallbackUsed: false, recovered: false,
        cancelled: false, createdAt: '2026-08-25T01:00:00.000Z',
        expiresAt: '2026-09-24T01:00:00.000Z',
      };

      await expect(evidenceTelemetryDao.recordEvent('owner-1', {
        ...safeEvent,
        source: 'https://example.test/?api_key=secret',
      })).rejects.toThrow(/TELEMETRY_/);
      await expect(evidenceTelemetryDao.recordEvent('owner-1', {
        ...safeEvent,
        route: { prompt: 'never store' },
      })).rejects.toThrow(/TELEMETRY_/);
    });

    it('cleans only expired telemetry in bounded batches and runs once per user per UTC day', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-08-25T12:00:00.000Z'));
      try {
        const { evidenceTelemetryDao } = await import('../services/firestoreDao');
        const { getDocs, deleteDoc, where, limit } = await import('firebase/firestore');
        vi.clearAllMocks();
        getDocs
          .mockResolvedValueOnce({ docs: [{ id: 'event-old-1' }, { id: 'event-old-2' }] })
          .mockResolvedValueOnce({ docs: [{ id: 'daily-old-1' }] });

        const first = await evidenceTelemetryDao.cleanupExpired('owner-cleanup', new Date('2026-08-25T12:00:00.000Z'));
        const second = await evidenceTelemetryDao.cleanupExpired('owner-cleanup', new Date('2026-08-25T20:00:00.000Z'));

        expect(first).toMatchObject({ eventDeleted: 2, dailyDeleted: 1, skipped: false });
        expect(second).toMatchObject({ skipped: true });
        expect(getDocs).toHaveBeenCalledTimes(2);
        expect(deleteDoc).toHaveBeenCalledTimes(3);
        expect(limit).toHaveBeenCalledWith(50);
        expect(where).toHaveBeenCalledWith('expiresAt', '<=', '2026-07-26T12:00:00.000Z');
        expect(where).toHaveBeenCalledWith('expiresAt', '<=', '2026-02-26T12:00:00.000Z');
        expect(deleteDoc.mock.calls.flat().some(args => String(args[0]).includes('funds'))).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    });
  });
});

