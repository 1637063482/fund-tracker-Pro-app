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
  runTransaction: vi.fn(async (_db, callback) => callback({
    get: vi.fn(async () => ({ exists: () => false, data: () => null })),
    set: vi.fn(),
  })),
  Timestamp: {
    fromDate: vi.fn(date => ({
      __type: 'firestore-timestamp',
      toDate: () => new Date(date.getTime()),
    })),
  },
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
    it('persists retention timestamps and clears summary-only percentiles while merging transactionally', async () => {
      const { evidenceTelemetryDao } = await import('../services/firestoreDao');
      const { addDoc, runTransaction, Timestamp } = await import('firebase/firestore');
      const transactionSet = vi.fn();
      runTransaction.mockImplementationOnce(async (_db, callback) => callback({
        get: vi.fn(async () => ({ exists: () => false, data: () => null })),
        set: transactionSet,
      }));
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
        dayKey: '2026-08-25', eventCount: 1, updatedAt: '2026-08-25T01:00:00.000Z',
        expiresAt: '2027-02-21T01:00:00.000Z', durationMsP50: 12, durationMsP95: 12,
      });

      expect(Timestamp.fromDate).toHaveBeenCalled();
      expect(addDoc).toHaveBeenCalledWith('collection-ref', expect.objectContaining({
        createdAt: expect.objectContaining({ __type: 'firestore-timestamp' }),
        expiresAt: expect.objectContaining({ __type: 'firestore-timestamp' }),
      }));
      expect(runTransaction).toHaveBeenCalledWith({}, expect.any(Function), { maxAttempts: 20 });
      expect(transactionSet).toHaveBeenCalledWith('doc-ref', expect.objectContaining({
        updatedAt: expect.objectContaining({ __type: 'firestore-timestamp' }),
        expiresAt: expect.objectContaining({ __type: 'firestore-timestamp' }),
        durationMsP50: null,
        durationMsP95: null,
      }), { merge: true });
    });

    it('preserves concurrent daily counter deltas through Firestore transaction retries', async () => {
      const { evidenceTelemetryDao } = await import('../services/firestoreDao');
      const { runTransaction } = await import('firebase/firestore');
      vi.clearAllMocks();
      let stored = null;
      let version = 0;
      let activeTransactions = 0;
      let maxActiveTransactions = 0;
      runTransaction.mockImplementation(async (_db, callback) => {
        while (true) {
          const readVersion = version;
          const snapshot = stored ? { ...stored } : null;
          const transactionSet = vi.fn();
          activeTransactions += 1;
          maxActiveTransactions = Math.max(maxActiveTransactions, activeTransactions);
          await callback({
            get: vi.fn(async () => ({
              exists: () => Boolean(snapshot),
              data: () => snapshot,
            })),
            set: transactionSet,
          });
          activeTransactions -= 1;
          await Promise.resolve();
          if (readVersion !== version) continue;
          stored = { ...(stored || {}), ...transactionSet.mock.calls[0][1] };
          version += 1;
          return stored;
        }
      });

      const delta = {
        dayKey: '2026-08-25', eventCount: 1, readyCount: 1,
        updatedAt: '2026-08-25T01:00:00.000Z', expiresAt: '2027-02-21T01:00:00.000Z',
      };
      await Promise.all([
        evidenceTelemetryDao.mergeDailyAggregate('owner-concurrent', '2026-08-25', delta),
        evidenceTelemetryDao.mergeDailyAggregate('owner-concurrent', '2026-08-25', delta),
      ]);

      expect(runTransaction).toHaveBeenCalledTimes(2);
      expect(maxActiveTransactions).toBe(1);
      expect(stored.eventCount).toBe(2);
      expect(stored.readyCount).toBe(2);
    });

    it('writes owner-scoped events and merges owner-scoped daily aggregates', async () => {
      const { evidenceTelemetryDao } = await import('../services/firestoreDao');
      const { addDoc, runTransaction, collection, doc } = await import('firebase/firestore');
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
        dayKey: '2026-08-25', eventCount: 1,
        updatedAt: '2026-08-25T01:00:00.000Z', expiresAt: '2027-02-21T00:00:00.000Z',
      });

      expect(collection).toHaveBeenCalledWith({}, 'artifacts', 'test-app-id', 'users', 'owner-1', 'ai_evidence_events');
      expect(addDoc).toHaveBeenCalledWith('collection-ref', expect.objectContaining({
        ...event,
        createdAt: expect.objectContaining({ __type: 'firestore-timestamp' }),
        expiresAt: expect.objectContaining({ __type: 'firestore-timestamp' }),
      }));
      expect(doc).toHaveBeenCalledWith({}, 'artifacts', 'test-app-id', 'users', 'owner-1', 'ai_evidence_daily', '2026-08-25');
      expect(runTransaction).toHaveBeenCalledWith({}, expect.any(Function), { maxAttempts: 20 });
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
        expect(where).toHaveBeenCalledWith('expiresAt', '<=', expect.objectContaining({ __type: 'firestore-timestamp' }));
        expect(deleteDoc.mock.calls.flat().some(args => String(args[0]).includes('funds'))).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    });

    it.each([
      [29, '2026-08-25T12:00:00.000Z'],
      [30, '2026-08-26T12:00:00.000Z'],
      [31, '2026-08-27T12:00:00.000Z'],
      [179, '2026-08-28T12:00:00.000Z'],
      [180, '2026-08-29T12:00:00.000Z'],
      [181, '2026-08-30T12:00:00.000Z'],
    ])('uses expiresAt <= now at the %s-day retention boundary', async (ageDays, nowIso) => {
      const { evidenceTelemetryDao } = await import('../services/firestoreDao');
      const { getDocs, where, Timestamp } = await import('firebase/firestore');
      vi.clearAllMocks();
      getDocs.mockResolvedValue({ docs: [] });

      await evidenceTelemetryDao.cleanupExpired(`owner-boundary-${ageDays}`, new Date(nowIso));

      const cutoffValues = where.mock.calls.slice(-2).map(([, , cutoff]) => cutoff);
      expect(cutoffValues).toHaveLength(2);
      cutoffValues.forEach(cutoff => {
        expect(cutoff).toEqual(expect.objectContaining({ __type: 'firestore-timestamp' }));
        expect(cutoff.toDate().toISOString()).toBe(nowIso);
      });
      expect(Timestamp.fromDate).toHaveBeenCalled();
    });
  });
});

