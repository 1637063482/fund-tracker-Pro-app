// Unified Firestore DAO Layer
// Centralizes all Firestore path building and CRUD operations
import {
  collection, doc, setDoc, deleteDoc, onSnapshot, query, addDoc, getDocs, getDoc,
  where, orderBy, limit, runTransaction, Timestamp,
} from 'firebase/firestore';
import { db, appId } from '../config/firebase';
import { buildConversationPatch } from '../utils/conversationMeta';

// ===== Path Builder =====
function buildPath(userId, subcollection, docId) {
  const base = ['artifacts', appId, 'users', userId, subcollection];
  if (docId) base.push(docId);
  return base;
}

function colRef(userId, subcollection) {
  return collection(db, ...buildPath(userId, subcollection));
}

function docRef(userId, subcollection, docId) {
  return doc(db, ...buildPath(userId, subcollection, docId));
}

const TELEMETRY_EVENT_COLLECTION = 'ai_evidence_events';
const TELEMETRY_DAILY_COLLECTION = 'ai_evidence_daily';
const TELEMETRY_EVENT_FIELDS = [
  'route', 'toolName', 'domain', 'finalStatus', 'reasonCode', 'source',
  'durationMs', 'attemptCount', 'retried', 'fallbackUsed', 'recovered',
  'cancelled', 'createdAt', 'expiresAt',
];
const TELEMETRY_DAILY_FIELDS = [
  'dayKey', 'eventCount', 'readyCount', 'mixedCount', 'degradedCount',
  'missingCount', 'errorCount', 'disabledCount', 'cancelledCount',
  'nonTradingSkipCount', 'optionalUnreferencedCount', 'providerFormatErrorCount',
  'proxyErrorCount', 'coreEligibleCount', 'coreReadyMixedCount',
  'coreMissingErrorCount', 'unexpectedFailureCount', 'recoveryEligibleCount',
  'recoveredCount', 'retryCount', 'fallbackCount', 'durationMsP50',
  'durationMsP95', 'coreReadyMixedRate', 'coreMissingErrorRate',
  'recoverySuccessRate', 'cancellationRate', 'updatedAt', 'expiresAt',
];
const TELEMETRY_CLEANUP_BATCH_SIZE = 50;
const cleanupClaims = new Map();
const dailyMergeQueues = new Map();
const TELEMETRY_DAILY_COUNTER_FIELDS = [
  'eventCount', 'readyCount', 'mixedCount', 'degradedCount', 'missingCount',
  'errorCount', 'disabledCount', 'cancelledCount', 'nonTradingSkipCount',
  'optionalUnreferencedCount', 'providerFormatErrorCount', 'proxyErrorCount',
  'coreEligibleCount', 'coreReadyMixedCount', 'coreMissingErrorCount',
  'unexpectedFailureCount', 'recoveryEligibleCount', 'recoveredCount',
  'retryCount', 'fallbackCount',
];

const requireUserId = userId => {
  if (typeof userId !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(userId.trim())) {
    throw new Error('FIRESTORE_OWNER_REQUIRED');
  }
  return userId.trim();
};

const legalTelemetryPayload = (payload, fields, code) => {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error(code);
  }
  const unknown = Object.keys(payload).filter(key => !fields.includes(key));
  if (unknown.length > 0) throw new Error(`${code}:FIELD_NOT_ALLOWED:${unknown.join(',')}`);
  if (Object.values(payload).some(value => value && typeof value === 'object')) {
    throw new Error(`${code}:NON_PRIMITIVE_FIELD`);
  }
  return { ...payload };
};

const validateTelemetryEventPayload = payload => {
  const event = legalTelemetryPayload(payload, TELEMETRY_EVENT_FIELDS, 'TELEMETRY_EVENT_INVALID');
  const identifierFields = ['route', 'toolName', 'domain', 'source'];
  identifierFields.forEach(field => {
    if (typeof event[field] !== 'string' || !/^[a-z0-9][a-z0-9._:-]{0,95}$/i.test(event[field])) {
      throw new Error(`TELEMETRY_EVENT_INVALID:${field}`);
    }
  });
  if (/\b\d{6}\b/.test(event.source)) throw new Error('TELEMETRY_EVENT_INVALID:source');
  if (!['READY', 'MIXED', 'DEGRADED', 'STALE', 'MISSING', 'ERROR', 'DISABLED', 'CANCELLED', 'SKIPPED'].includes(event.finalStatus)) {
    throw new Error('TELEMETRY_EVENT_INVALID:finalStatus');
  }
  if (event.reasonCode != null && (typeof event.reasonCode !== 'string' || !/^[A-Z0-9][A-Z0-9._:-]{0,95}$/.test(event.reasonCode))) {
    throw new Error('TELEMETRY_EVENT_INVALID:reasonCode');
  }
  if (!Number.isFinite(event.durationMs) || event.durationMs < 0 || !Number.isInteger(event.attemptCount) || event.attemptCount < 1) {
    throw new Error('TELEMETRY_EVENT_INVALID:metrics');
  }
  ['retried', 'fallbackUsed', 'recovered', 'cancelled'].forEach(field => {
    if (typeof event[field] !== 'boolean') throw new Error(`TELEMETRY_EVENT_INVALID:${field}`);
  });
  if (typeof event.createdAt !== 'string' || typeof event.expiresAt !== 'string') {
    throw new Error('TELEMETRY_EVENT_INVALID:timestamps');
  }
  return event;
};

const toIso = value => {
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error('TELEMETRY_CLEANUP_TIME_INVALID');
  return date.toISOString();
};

const toFirestoreTimestamp = (value, code = 'TELEMETRY_TIMESTAMP_INVALID') => {
  const date = value && typeof value.toDate === 'function'
    ? value.toDate()
    : value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) throw new Error(code);
  return Timestamp.fromDate(date);
};

const timestampMillis = value => {
  if (value && typeof value.toDate === 'function') {
    const date = value.toDate();
    return date instanceof Date && !Number.isNaN(date.getTime()) ? date.getTime() : NaN;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? NaN : date.getTime();
};

const collectSnapshotDocs = snapshot => {
  if (Array.isArray(snapshot?.docs)) return snapshot.docs;
  const docs = [];
  snapshot?.forEach?.(item => docs.push(item));
  return docs;
};

const cleanupCollection = async (userId, subcollection, cutoffIso) => {
  const snapshot = await getDocs(query(
    colRef(userId, subcollection),
    where('expiresAt', '<=', cutoffIso),
    orderBy('expiresAt', 'asc'),
    limit(TELEMETRY_CLEANUP_BATCH_SIZE),
  ));
  const docs = collectSnapshotDocs(snapshot).slice(0, TELEMETRY_CLEANUP_BATCH_SIZE);
  await Promise.all(docs.map(item => deleteDoc(docRef(userId, subcollection, item.id))));
  return docs.length;
};

const cleanupDayKey = iso => iso.slice(0, 10);

// Evidence telemetry DAO: all paths remain under artifacts/{appId}/users/{uid}.
export const evidenceTelemetryDao = {
  async recordEvent(userId, event, eventId = null) {
    const owner = requireUserId(userId);
    const payload = validateTelemetryEventPayload(event);
    const firestorePayload = {
      ...payload,
      createdAt: toFirestoreTimestamp(payload.createdAt),
      expiresAt: toFirestoreTimestamp(payload.expiresAt),
    };
    if (eventId) {
      if (!/^[A-Za-z0-9_-]{1,120}$/.test(eventId)) throw new Error('TELEMETRY_EVENT_ID_INVALID');
      return setDoc(docRef(owner, TELEMETRY_EVENT_COLLECTION, eventId), firestorePayload);
    }
    return addDoc(colRef(owner, TELEMETRY_EVENT_COLLECTION), firestorePayload);
  },

  async mergeDailyAggregate(userId, dayKey, aggregate) {
    const owner = requireUserId(userId);
    const parsedDay = new Date(`${dayKey}T00:00:00.000Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dayKey || ''))
      || Number.isNaN(parsedDay.getTime()) || parsedDay.toISOString().slice(0, 10) !== dayKey) {
      throw new Error('TELEMETRY_DAY_KEY_INVALID');
    }
    const payload = legalTelemetryPayload(aggregate, TELEMETRY_DAILY_FIELDS, 'TELEMETRY_DAILY_INVALID');
    if (typeof payload.updatedAt !== 'string' || typeof payload.expiresAt !== 'string') {
      throw new Error('TELEMETRY_DAILY_INVALID:timestamps');
    }
    const firestorePayload = {
      ...payload,
      updatedAt: toFirestoreTimestamp(payload.updatedAt),
      expiresAt: toFirestoreTimestamp(payload.expiresAt),
      // A daily delta has no event-level sample set; summary percentiles cannot
      // be merged exactly without fabricating the last event as the whole day.
      durationMsP50: null,
      durationMsP95: null,
    };
    const key = `${owner}:${dayKey}`;
    const previous = dailyMergeQueues.get(key) || Promise.resolve();
    const current = previous.catch(() => {}).then(() => runTransaction(db, async transaction => {
      const reference = docRef(owner, TELEMETRY_DAILY_COLLECTION, dayKey);
      const currentSnap = await transaction.get(reference);
      const existing = currentSnap?.exists?.() ? (currentSnap.data() || {}) : {};
      const merged = { ...firestorePayload };
      TELEMETRY_DAILY_COUNTER_FIELDS.forEach(field => {
        if (Object.prototype.hasOwnProperty.call(firestorePayload, field) && Number.isFinite(Number(firestorePayload[field]))) {
          merged[field] = Number(existing[field] || 0) + Number(payload[field]);
        }
      });
      const existingUpdatedAt = timestampMillis(existing.updatedAt);
      const incomingUpdatedAt = timestampMillis(firestorePayload.updatedAt);
      if (Number.isFinite(existingUpdatedAt) && existingUpdatedAt > incomingUpdatedAt) {
        merged.updatedAt = existing.updatedAt;
      }
      const existingExpiresAt = timestampMillis(existing.expiresAt);
      const incomingExpiresAt = timestampMillis(firestorePayload.expiresAt);
      if (Number.isFinite(existingExpiresAt) && existingExpiresAt > incomingExpiresAt) {
        merged.expiresAt = existing.expiresAt;
      }
      if (merged.coreEligibleCount > 0) {
        merged.coreReadyMixedRate = merged.coreReadyMixedCount / merged.coreEligibleCount;
        merged.coreMissingErrorRate = merged.coreMissingErrorCount / merged.coreEligibleCount;
      } else {
        merged.coreReadyMixedRate = null;
        merged.coreMissingErrorRate = null;
      }
      merged.recoverySuccessRate = merged.recoveryEligibleCount > 0
        ? merged.recoveredCount / merged.recoveryEligibleCount : null;
      merged.cancellationRate = merged.eventCount > 0
        ? merged.cancelledCount / merged.eventCount : null;
      transaction.set(reference, merged, { merge: true });
      return merged;
    }, { maxAttempts: 20 }));
    dailyMergeQueues.set(key, current);
    try {
      return await current;
    } finally {
      if (dailyMergeQueues.get(key) === current) dailyMergeQueues.delete(key);
    }
  },

  async cleanupExpired(userId, now = new Date()) {
    const owner = requireUserId(userId);
    const nowIso = toIso(now);
    const key = `${owner}:${cleanupDayKey(nowIso)}`;
    const existing = cleanupClaims.get(key);
    if (existing) return existing.then(result => ({ ...result, skipped: true }));

    const current = (async () => {
      const expirationCutoff = toFirestoreTimestamp(nowIso);
      const eventDeleted = await cleanupCollection(owner, TELEMETRY_EVENT_COLLECTION, expirationCutoff);
      const dailyDeleted = await cleanupCollection(owner, TELEMETRY_DAILY_COLLECTION, expirationCutoff);
      return { eventDeleted, dailyDeleted, skipped: false };
    })();
    cleanupClaims.set(key, current);
    try {
      return await current;
    } catch (error) {
      cleanupClaims.delete(key);
      throw error;
    }
  },
};

export const aiEvidenceEventsDao = evidenceTelemetryDao;
export const aiEvidenceDailyDao = evidenceTelemetryDao;

// ===== Funds DAO =====
export const fundsDao = {
  getAll(userId, onData) {
    return onSnapshot(query(colRef(userId, 'funds')), (snapshot) => {
      const data = [];
      // Firestore 文档 ID 是编辑、删除资产的唯一身份，不能被旧数据中的 id 字段覆盖。
      snapshot.forEach(d => data.push({ ...d.data(), id: d.id }));
      onData(data);
    }, (err) => {
      console.error('fundsDao.getAll error:', err);
    });
  },
  async save(userId, fundId, data) {
    return setDoc(docRef(userId, 'funds', fundId), data, { merge: true });
  },
  async delete(userId, fundId) {
    return deleteDoc(docRef(userId, 'funds', fundId));
  },
  colRef(userId) { return colRef(userId, 'funds'); },
  docRef(userId, fundId) { return docRef(userId, 'funds', fundId); }
};

// ===== FOF Dictionary DAO =====
export const fofDictDao = {
  async get(userId, fundCode) {
    const snap = await getDoc(docRef(userId, 'fof_dict', fundCode));
    return snap.exists() ? { id: snap.id, ...snap.data() } : null;
  },
  async set(userId, fundCode, data) {
    return setDoc(docRef(userId, 'fof_dict', fundCode), data, { merge: true });
  },
  async getAll(userId) {
    const snap = await getDocs(colRef(userId, 'fof_dict'));
    const data = {};
    snap.forEach(d => { data[d.id] = d.data(); });
    return data;
  }
};

// ===== Memos DAO =====
export const memosDao = {
  getAll(userId, onData) {
    return onSnapshot(query(colRef(userId, 'ai_memos')), (snapshot) => {
      const data = [];
      snapshot.forEach(d => data.push({ id: d.id, ...d.data() }));
      onData(data);
    }, (err) => {
      console.error('memosDao.getAll error:', err);
    });
  },
  async save(userId, target, data) {
    return setDoc(docRef(userId, 'ai_memos', target), data, { merge: true });
  },
  async delete(userId, target) {
    return deleteDoc(docRef(userId, 'ai_memos', target));
  }
};

// ===== Todos DAO =====
export const todosDao = {
  getAll(userId, onData) {
    return onSnapshot(query(colRef(userId, 'todos')), (snapshot) => {
      const data = [];
      snapshot.forEach(d => data.push({ id: d.id, ...d.data() }));
      onData(data);
    }, (err) => {
      console.error('todosDao.getAll error:', err);
    });
  },
  async add(userId, data) {
    return addDoc(colRef(userId, 'todos'), data);
  },
  async update(userId, id, data) {
    return setDoc(docRef(userId, 'todos', id), data, { merge: true });
  },
  async delete(userId, id) {
    return deleteDoc(docRef(userId, 'todos', id));
  }
};

// ===== Market Opportunities DAO =====
export const marketOpportunitiesDao = {
  getAll(userId, onData) {
    return onSnapshot(query(colRef(userId, 'market_opportunities')), (snapshot) => {
      const data = [];
      snapshot.forEach(d => data.push({ id: d.id, ...d.data() }));
      onData(data);
    }, (err) => {
      console.error('marketOpportunitiesDao.getAll error:', err);
    });
  },
};

// ===== Settings DAO =====
export const settingsDao = {
  async get(userId) {
    const snap = await getDoc(docRef(userId, 'settings', 'general'));
    return snap.exists() ? snap.data() : null;
  },
  getAll(userId, onData) {
    return onSnapshot(docRef(userId, 'settings', 'general'), (docSnap) => {
      if (docSnap.exists()) {
        onData(docSnap.data());
      } else {
        onData(null);
      }
    }, (err) => {
      console.error('settingsDao.getAll error:', err);
    });
  },
  async set(userId, data) {
    return setDoc(docRef(userId, 'settings', 'general'), data, { merge: true });
  }
};

// ===== Scoring Snapshots DAO =====
export const scoringDao = {
  getAll(userId, onData) {
    return onSnapshot(query(colRef(userId, 'scoring_snapshots')), (snapshot) => {
      const data = [];
      snapshot.forEach(d => data.push({ id: d.id, ...d.data() }));
      onData(data);
    }, (err) => {
      console.error('scoringDao.getAll error:', err);
    });
  },
  async save(userId, date, data) {
    return setDoc(docRef(userId, 'scoring_snapshots', date), data, { merge: true });
  },
  async getRecent(userId, days = 30) {
    const snap = await getDocs(query(colRef(userId, 'scoring_snapshots')));
    const data = [];
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - days);
    snap.forEach(d => {
      if (d.data().date >= cutoff.toISOString().split('T')[0]) {
        data.push({ id: d.id, ...d.data() });
      }
    });
    return data.sort((a, b) => b.date?.localeCompare(a.date));
  },
  async delete(userId, id) {
    return deleteDoc(docRef(userId, 'scoring_snapshots', id));
  }
};

// ===== AI Analysis Reports DAO =====
export const analysisReportsDao = {
  getAll(userId, onData) {
    return onSnapshot(query(colRef(userId, 'ai_analysis_reports')), (snapshot) => {
      const data = {};
      snapshot.forEach(d => {
        data[d.id] = { id: d.id, ...d.data() };
      });
      onData(data);
    }, (err) => {
      console.error('analysisReportsDao.getAll error:', err);
    });
  },
  async save(userId, reportId, data) {
    return setDoc(docRef(userId, 'ai_analysis_reports', reportId), data, { merge: true });
  }
};

// ===== Conversations DAO =====
export const conversationsDao = {
  getAll(userId, onData) {
    return onSnapshot(query(colRef(userId, 'chat_convs')), (snapshot) => {
      const data = {};
      snapshot.forEach(d => {
        const docData = d.data();
        if (docData.messages?.length > 0 || docData.title || docData.createdAt) {
          data[d.id] = { ...docData, id: d.id };
        }
      });
      onData(data);
    }, (err) => {
      console.error('conversationsDao.getAll error:', err);
    });
  },
  async save(userId, convId, data) {
    return setDoc(docRef(userId, 'chat_convs', convId), buildConversationPatch(data.messages || [], data), { merge: true });
  },
  async delete(userId, convId) {
    return deleteDoc(docRef(userId, 'chat_convs', convId));
  },
  async updateTitle(userId, convId, title) {
    return setDoc(docRef(userId, 'chat_convs', convId), {
      title,
      titleLocked: true,
      lastActiveAt: new Date().toISOString()
    }, { merge: true });
  }
};

export { buildPath, colRef, docRef };
