// Firestore Rules emulator public-boundary acceptance tests.
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import firebase from 'firebase/compat/app';
import 'firebase/compat/firestore';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing';

const APP_ID = 'demo-fund-tracker-pro';
const OWNER_ID = 'rules-owner';
const OTHER_ID = 'rules-other';
const BASE_PATH = `artifacts/${APP_ID}/users`;
const RULES = readFileSync('src/firestore.rules', 'utf8');
const BASE_TIME = firebase.firestore.Timestamp.fromDate(new Date('2026-08-25T00:00:00.000Z'));
const EVENT_EXPIRY = firebase.firestore.Timestamp.fromDate(new Date('2026-09-24T00:00:00.000Z'));
const DAILY_EXPIRY = firebase.firestore.Timestamp.fromDate(new Date('2027-02-21T00:00:00.000Z'));

let testEnv;
let owner;
let other;
let unauthenticated;
let ownerDb;
let otherDb;
let unauthenticatedDb;

const userPath = (userId, collection, id) => `${BASE_PATH}/${userId}/${collection}/${id}`;

const validEvent = {
  route: 'chat.portfolio',
  toolName: 'market.snapshot',
  domain: 'market',
  finalStatus: 'READY',
  reasonCode: null,
  source: 'emulator',
  durationMs: 42,
  attemptCount: 1,
  retried: false,
  fallbackUsed: false,
  recovered: false,
  cancelled: false,
  createdAt: BASE_TIME,
  expiresAt: EVENT_EXPIRY,
};

const validDaily = {
  dayKey: '2026-08-25',
  eventCount: 1,
  updatedAt: BASE_TIME,
  expiresAt: DAILY_EXPIRY,
};

const activeArchiveDay = {
  dayKey: '2026-08-25',
  activeOfficialVersionId: 'v-active',
  archiveStatus: 'ACTIVE',
};

const archiveVersion = {
  versionId: 'v-active',
  status: 'ACTIVE',
  eligibility: 'ELIGIBLE',
  kind: 'archive-main-fund-flow',
};

const archiveRecord = {
  kind: 'main-fund-flow',
  status: 'READY',
  eligibility: 'ELIGIBLE',
  capturedAt: BASE_TIME,
};

const legacyArchiveRecord = {
  kind: 'archive-northbound',
  status: 'READY',
  eligibility: 'LEGACY_SEMANTICALLY_INVALID',
  capturedAt: BASE_TIME,
};

describe('Firestore Rules emulator public boundary', () => {
  beforeAll(async () => {
    testEnv = await initializeTestEnvironment({
      projectId: APP_ID,
      firestore: {
        host: '127.0.0.1',
        port: 8088,
        rules: RULES,
      },
    });
    owner = testEnv.authenticatedContext(OWNER_ID);
    other = testEnv.authenticatedContext(OTHER_ID);
    unauthenticated = testEnv.unauthenticatedContext();
    ownerDb = owner.firestore();
    otherDb = other.firestore();
    unauthenticatedDb = unauthenticated.firestore();
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
  });

  afterAll(async () => {
    await testEnv.cleanup();
  });

  it('allows an owner to create/read chat content, reasoning and claims only in their scope', async () => {
    const path = userPath(OWNER_ID, 'chat_convs', 'conversation-1');
    const payload = {
      content: '脱敏对话正文',
      reasoning: '脱敏推理折叠内容',
      claims: ['claim-a'],
    };

    await assertSucceeds(ownerDb.doc(path).set(payload));
    const snapshot = await assertSucceeds(ownerDb.doc(path).get());
    expect(snapshot.data()).toEqual(payload);
    await assertFails(otherDb.doc(path).get());
    await assertFails(unauthenticatedDb.doc(path).get());
    await assertFails(otherDb.doc(path).set(payload));
    await assertFails(unauthenticatedDb.doc(path).set(payload));
  });

  it('allows owner writes to todos, ai_memos and valid funds ledger documents only', async () => {
    const writes = [
      [userPath(OWNER_ID, 'todos', 'todo-1'), { title: '脱敏待办', isCompleted: false }],
      [userPath(OWNER_ID, 'ai_memos', 'memo-1'), { title: '脱敏备忘', content: 'memo body' }],
      [userPath(OWNER_ID, 'funds', 'ledger-1'), { name: '脱敏基金', currentValue: 1234.5, updatedAt: BASE_TIME }],
    ];

    for (const [path, payload] of writes) {
      await assertSucceeds(ownerDb.doc(path).set(payload));
      expect((await assertSucceeds(ownerDb.doc(path).get())).exists).toBe(true);
      await assertFails(otherDb.doc(path).set(payload));
      await assertFails(otherDb.doc(path).get());
      await assertFails(unauthenticatedDb.doc(path).set(payload));
      await assertFails(unauthenticatedDb.doc(path).get());
    }
  });

  it('enforces the evidence event allowlist and exact 30-day timestamp boundary', async () => {
    const path = userPath(OWNER_ID, 'ai_evidence_events', 'event-1');
    await assertSucceeds(ownerDb.doc(path).set(validEvent));
    await assertSucceeds(ownerDb.doc(path).get());

    await assertFails(ownerDb.doc(userPath(OWNER_ID, 'ai_evidence_events', 'event-extra')).set({
      ...validEvent,
      reasoning: 'must be rejected',
    }));
    await assertFails(ownerDb.doc(userPath(OWNER_ID, 'ai_evidence_events', 'event-raw')).set({
      ...validEvent,
      raw: { payload: 'must be rejected' },
    }));
    await assertFails(ownerDb.doc(userPath(OWNER_ID, 'ai_evidence_events', 'event-late')).set({
      ...validEvent,
      expiresAt: firebase.firestore.Timestamp.fromDate(new Date('2026-09-24T00:00:00.001Z')),
    }));
    await assertFails(ownerDb.doc(path).update({ durationMs: 43 }));
    await assertFails(otherDb.doc(path).set(validEvent));
    await assertFails(unauthenticatedDb.doc(path).set(validEvent));
  });

  it('enforces the evidence daily allowlist, day key and exact 180-day boundary', async () => {
    const path = userPath(OWNER_ID, 'ai_evidence_daily', '2026-08-25');
    await assertSucceeds(ownerDb.doc(path).set(validDaily));
    await assertSucceeds(ownerDb.doc(path).update({ eventCount: 2, expiresAt: DAILY_EXPIRY }));

    await assertFails(ownerDb.doc(userPath(OWNER_ID, 'ai_evidence_daily', '2026-08-26')).set({
      ...validDaily,
      dayKey: '2026-08-25',
    }));
    await assertFails(ownerDb.doc(userPath(OWNER_ID, 'ai_evidence_daily', 'not-a-day')).set({
      ...validDaily,
      dayKey: 'not-a-day',
    }));
    await assertFails(ownerDb.doc(userPath(OWNER_ID, 'ai_evidence_daily', '2026-08-27')).set({
      ...validDaily,
      dayKey: '2026-08-27',
      expiresAt: firebase.firestore.Timestamp.fromDate(new Date('2027-02-21T00:00:00.001Z')),
    }));
    await assertFails(ownerDb.doc(userPath(OWNER_ID, 'ai_evidence_daily', '2026-08-28')).set({
      ...validDaily,
      dayKey: '2026-08-28',
      reasoning: 'must be rejected',
    }));
    await assertFails(otherDb.doc(path).set(validDaily));
    await assertFails(unauthenticatedDb.doc(path).set(validDaily));
  });

  it('persists concurrent tool events through the owner-scoped telemetry DAO', async () => {
    vi.resetModules();
    vi.doMock('../config/firebase', () => ({ db: ownerDb._delegate, appId: APP_ID }));
    const { evidenceTelemetryDao } = await import('../services/firestoreDao');
    const event = {
      route: 'chat.portfolio',
      toolName: 'market.snapshot',
      domain: 'market',
      finalStatus: 'READY',
      reasonCode: null,
      source: 'emulator',
      durationMs: 42,
      attemptCount: 1,
      retried: false,
      fallbackUsed: false,
      recovered: false,
      cancelled: false,
      createdAt: '2026-08-25T00:00:00.000Z',
      expiresAt: '2026-09-24T00:00:00.000Z',
    };
    const delta = {
      dayKey: '2026-08-25',
      eventCount: 1,
      readyCount: 1,
      coreEligibleCount: 1,
      coreReadyMixedCount: 1,
      updatedAt: '2026-08-25T00:00:00.000Z',
      expiresAt: '2027-02-21T00:00:00.000Z',
    };

    const writes = Array.from({ length: 32 }, async (_, index) => {
      await evidenceTelemetryDao.recordEvent(OWNER_ID, event);
      return evidenceTelemetryDao.mergeDailyAggregate(OWNER_ID, '2026-08-25', index === 0 ? {
        ...delta,
        updatedAt: '2026-08-25T02:00:00.000Z',
        expiresAt: '2027-02-21T02:00:00.000Z',
      } : delta);
    });
    await expect(Promise.all(writes)).resolves.toHaveLength(32);

    const daily = await assertSucceeds(ownerDb.doc(userPath(OWNER_ID, 'ai_evidence_daily', '2026-08-25')).get());
    expect(daily.data()).toMatchObject({
      eventCount: 32,
      readyCount: 32,
      coreEligibleCount: 32,
    });
    expect(daily.data().updatedAt.toDate().toISOString()).toBe('2026-08-25T02:00:00.000Z');
    expect(daily.data().expiresAt.toDate().toISOString()).toBe('2027-02-21T02:00:00.000Z');
  });

  it('allows owner reads of active/eligible archive V2 and legacy records but rejects other readers', async () => {
    const dayPath = userPath(OWNER_ID, 'data_archive_days', '2026-08-25');
    const recordPath = `${dayPath}/records/current-record`;
    const versionPath = `${dayPath}/versions/v-active`;
    const legacyPath = `${versionPath}/records/archive-northbound`;

    await assertSucceeds(ownerDb.doc(dayPath).set(activeArchiveDay));
    await assertSucceeds(ownerDb.doc(recordPath).set(archiveRecord));
    await assertSucceeds(ownerDb.doc(versionPath).set(archiveVersion));
    await assertSucceeds(ownerDb.doc(legacyPath).set(legacyArchiveRecord));

    for (const path of [dayPath, recordPath, versionPath, legacyPath]) {
      await assertSucceeds(ownerDb.doc(path).get());
      await assertFails(otherDb.doc(path).get());
      await assertFails(unauthenticatedDb.doc(path).get());
    }
  });

  it('rejects owner deletion of archive days, records, versions and legacy records', async () => {
    const dayPath = userPath(OWNER_ID, 'data_archive_days', '2026-08-25');
    const recordPath = `${dayPath}/records/current-record`;
    const versionPath = `${dayPath}/versions/v-active`;
    const legacyPath = `${versionPath}/records/archive-northbound`;

    await assertSucceeds(ownerDb.doc(dayPath).set(activeArchiveDay));
    await assertSucceeds(ownerDb.doc(recordPath).set(archiveRecord));
    await assertSucceeds(ownerDb.doc(versionPath).set(archiveVersion));
    await assertSucceeds(ownerDb.doc(legacyPath).set(legacyArchiveRecord));

    for (const path of [dayPath, recordPath, versionPath, legacyPath]) {
      await assertFails(ownerDb.doc(path).delete());
    }
  });

  it('rejects owner, other authenticated users and unauthenticated users in undeclared collections', async () => {
    const ownerPath = userPath(OWNER_ID, 'undeclared_collection', 'doc-1');
    const otherPath = userPath(OTHER_ID, 'undeclared_collection', 'doc-1');
    const payload = { value: 'must be rejected' };

    for (const db of [ownerDb, otherDb, unauthenticatedDb]) {
      await assertFails(db.doc(ownerPath).set(payload));
      await assertFails(db.doc(ownerPath).get());
      await assertFails(db.doc(otherPath).set(payload));
      await assertFails(db.doc(otherPath).get());
    }
  });
});
