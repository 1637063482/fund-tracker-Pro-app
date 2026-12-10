// 数据归档 V2 数据源认证测试：锁定 5/10 日门槛和暂停规则
import { describe, expect, it } from 'vitest';
import { readArchiveMarketHistory } from '../services/dataArchive';
import { advanceCertification, createCertificationProfile } from '../services/dataArchiveV2/certification';
import { adaptLegacyArchiveDay } from '../services/dataArchiveV2/legacyAdapter';

describe('data source certification', () => {
  it('marks legacy f136-f140 northbound records semantically invalid without rewriting history', () => {
    const adapted = adaptLegacyArchiveDay({
      schemaVersion: 'data_archive.v1',
      records: [{
        kind: 'archive-northbound', domainId: 'northbound', status: 'READY',
        data: { raw: { f136: 1, f137: 2, f138: 3, f139: 4, f140: 5 } },
      }],
    });

    expect(adapted.records[0]).toMatchObject({
      evidenceStatus: 'LEGACY_SEMANTICALLY_INVALID',
      certificationStatus: 'LEGACY_SEMANTICALLY_INVALID',
      readOnly: true,
      quality: { status: 'INVALID', reason: 'NORTHBOUND_SEMANTIC_MISMATCH' },
    });
  });

  it('keeps bare legacy northbound records invalid even without raw field hints', () => {
    const adapted = adaptLegacyArchiveDay({
      records: [{ kind: 'northbound', status: 'READY', data: { netFlow: 1 } }],
    });

    expect(adapted.records[0]).toMatchObject({
      evidenceStatus: 'LEGACY_SEMANTICALLY_INVALID',
      certificationStatus: 'LEGACY_SEMANTICALLY_INVALID',
      quality: { status: 'INVALID', reason: 'NORTHBOUND_SEMANTIC_MISMATCH' },
    });
  });

  it('certifies a normal profile after five non-consecutive valid days and one failure exercise', () => {
    let profile = createCertificationProfile({ profileId: 'macro', critical: false, versionKey: 'a1:p1:s1:web' });
    profile = advanceCertification(profile, { type: 'FAILURE_EXERCISE', dayKey: '2026-08-01' });
    ['03', '04', '06', '07', '10'].forEach(day => { profile = advanceCertification(profile, { type: 'VALID_DAY', dayKey: `2026-08-${day}`, versionKey: 'a1:p1:s1:web' }); });
    expect(profile.status).toBe('CERTIFIED');
    expect(profile.validObservedDays).toHaveLength(5);
  });

  it('requires ten valid days for critical profiles', () => {
    let profile = createCertificationProfile({ profileId: 'intraday', critical: true, versionKey: 'a1:p1:s1:web' });
    profile = advanceCertification(profile, { type: 'FAILURE_EXERCISE', dayKey: '2026-08-01' });
    for (let day = 1; day <= 9; day += 1) profile = advanceCertification(profile, { type: 'VALID_DAY', dayKey: `2026-08-${String(day).padStart(2, '0')}`, versionKey: 'a1:p1:s1:web' });
    expect(profile.status).toBe('OBSERVING');
    profile = advanceCertification(profile, { type: 'VALID_DAY', dayKey: '2026-08-10', versionKey: 'a1:p1:s1:web' });
    expect(profile.status).toBe('CERTIFIED');
  });

  it('resets evidence when any versioned runtime route changes', () => {
    let profile = createCertificationProfile({ profileId: 'breadth', critical: true, versionKey: 'a1:p1:s1:web' });
    profile = advanceCertification(profile, { type: 'VALID_DAY', dayKey: '2026-08-03', versionKey: 'a1:p1:s1:web' });
    profile = advanceCertification(profile, { type: 'VALID_DAY', dayKey: '2026-08-04', versionKey: 'a1:p2:s1:web' });
    expect(profile.versionKey).toBe('a1:p2:s1:web');
    expect(profile.validObservedDays).toEqual(['2026-08-04']);
  });

  it('suspends a certified profile after two consecutive anomalies', () => {
    const profile = { ...createCertificationProfile({ profileId: 'macro', critical: true, versionKey: 'a1:p1:s1:web' }), status: 'CERTIFIED' };
    const once = advanceCertification(profile, { type: 'ANOMALY', dayKey: '2026-08-11' });
    const twice = advanceCertification(once, { type: 'ANOMALY', dayKey: '2026-08-12' });
    expect(once.status).toBe('CERTIFIED');
    expect(twice.status).toBe('SUSPENDED');
  });

  it('keeps MAIN_FUND_FLOW as historical direction context without VR or scoring fields', async () => {
    const store = {
      async list(path) {
        const key = path.join('/');
        if (key.endsWith('/data_archive_days')) return [{ id: '2026-08-08', dayKey: '2026-08-08', activeOfficialVersionId: 'v-flow' }];
        if (key.endsWith('/versions')) return [{
          id: 'v-flow', schemaVersion: 'data_archive.v2', lifecycleStatus: 'OFFICIAL_READY',
          publicationStatus: 'OFFICIAL_READY', capturePhase: 'POST_CLOSE', completeness: 'COMPLETE',
          publishedAt: '2026-08-08T09:00:00.000Z', effectiveAvailableAt: '2026-08-08T09:05:00.000Z',
        }];
        if (key.endsWith('/versions/v-flow/records')) return [{
          id: 'flow-ready', recordId: 'flow-ready', schemaVersion: 'data_archive.v2', dayKey: '2026-08-08',
          domainId: 'mainFundFlow', publicationStatus: 'OFFICIAL_READY', capturePhase: 'POST_CLOSE', completeness: 'COMPLETE',
          publishedAt: '2026-08-08T09:00:00.000Z', effectiveAvailableAt: '2026-08-08T09:05:00.000Z',
          data: { direction: 'INFLOW', mainNetDirection: 'INFLOW', vr: 1.5, score: 88, action: 'BUY' },
        }];
        return [];
      },
      async get(path) {
        if (path.join('/').endsWith('/versions/v-flow')) return {
          id: 'v-flow', schemaVersion: 'data_archive.v2', lifecycleStatus: 'OFFICIAL_READY',
          capturePhase: 'POST_CLOSE', completeness: 'COMPLETE', publishedAt: '2026-08-08T09:00:00.000Z',
          effectiveAvailableAt: '2026-08-08T09:05:00.000Z',
        };
        return null;
      },
    };

    const result = await readArchiveMarketHistory({
      store, appId: 'fund-tracker', userId: 'owner-user', domain: 'MAIN_FUND_FLOW',
      startDay: '2026-08-08', endDay: '2026-08-08', asOf: '2026-08-10T08:00:00.000Z', limit: 1,
    });

    expect(result.eligibleRecords).toHaveLength(1);
    expect(result.eligibleRecords[0].data).toMatchObject({ direction: 'INFLOW', mainNetDirection: 'INFLOW' });
    expect(result.eligibleRecords[0].data).not.toHaveProperty('vr');
    expect(result.eligibleRecords[0].data).not.toHaveProperty('score');
    expect(result.eligibleRecords[0].data).not.toHaveProperty('action');
  });

  it('reads only owner-scoped active official post-close complete records available at asOf', async () => {
    const asOf = '2026-08-10T08:00:00.000Z';
    const dayKey = '2026-08-08';
    const versionId = 'v-ready';
    const baseRecord = {
      schemaVersion: 'data_archive.v2',
      dayKey,
      domainId: 'turnover',
      publicationStatus: 'OFFICIAL_READY',
      capturePhase: 'POST_CLOSE',
      completeness: 'COMPLETE',
      publishedAt: '2026-08-08T09:00:00.000Z',
      effectiveAvailableAt: '2026-08-08T09:05:00.000Z',
      fetchedAt: '2026-08-08T09:06:00.000Z',
      source: 'archive-fixture',
      sourceUrls: ['https://example.test/turnover'],
      data: { todayTurnoverYi: 1234, rawPayload: { secret: 'must-not-leak' } },
    };
    const records = [
      { ...baseRecord, id: 'turnover-ready', recordId: 'turnover-ready' },
      { ...baseRecord, id: 'future-published', recordId: 'future-published', publishedAt: '2026-08-11T09:00:00.000Z' },
      { ...baseRecord, id: 'future-effective', recordId: 'future-effective', effectiveAvailableAt: '2026-08-11T09:05:00.000Z' },
      { ...baseRecord, id: 'superseded', recordId: 'superseded', lifecycleStatus: 'SUPERSEDED' },
      { ...baseRecord, id: 'voided', recordId: 'voided', lifecycleStatus: 'VOIDED' },
      { ...baseRecord, id: 'degraded', recordId: 'degraded', publicationStatus: 'OFFICIAL_DEGRADED' },
      { ...baseRecord, id: 'legacy', recordId: 'legacy', schemaVersion: 'data_archive.v1', certificationStatus: 'LEGACY_UNKNOWN' },
      { ...baseRecord, id: 'other-user', recordId: 'other-user', ownerId: 'another-user' },
      { ...baseRecord, id: 'not-post-close', recordId: 'not-post-close', capturePhase: 'INTRADAY' },
      { ...baseRecord, id: 'incomplete', recordId: 'incomplete', completeness: 'PARTIAL' },
      { ...baseRecord, id: 'fetched-only', recordId: 'fetched-only', publishedAt: null, effectiveAvailableAt: null },
      { ...baseRecord, id: 'other-domain', recordId: 'other-domain', domainId: 'market_breadth' },
    ];
    const calls = [];
    const store = {
      async list(path) {
        const key = path.join('/');
        calls.push(['list', key]);
        if (key.endsWith('/data_archive_days')) return [{ id: dayKey, dayKey, activeOfficialVersionId: versionId }];
        if (key.endsWith('/versions')) return [{
          id: versionId, schemaVersion: 'data_archive.v2', lifecycleStatus: 'OFFICIAL_READY',
          publicationStatus: 'OFFICIAL_READY', capturePhase: 'POST_CLOSE', completeness: 'COMPLETE',
          publishedAt: '2026-08-08T09:00:00.000Z', effectiveAvailableAt: '2026-08-08T09:05:00.000Z',
        }];
        if (key.endsWith(`/versions/${versionId}/records`)) return records;
        return [];
      },
      async get(path) {
        const key = path.join('/');
        calls.push(['get', key]);
        if (key.endsWith(`/versions/${versionId}`)) {
          return {
            id: versionId,
            schemaVersion: 'data_archive.v2',
            lifecycleStatus: 'OFFICIAL_READY',
            publicationStatus: 'OFFICIAL_READY',
            capturePhase: 'POST_CLOSE',
            completeness: 'COMPLETE',
            publishedAt: '2026-08-08T09:00:00.000Z',
            effectiveAvailableAt: '2026-08-08T09:05:00.000Z',
          };
        }
        return null;
      },
    };

    const result = await readArchiveMarketHistory({
      store,
      appId: 'fund-tracker',
      userId: 'owner-user',
      domain: 'TURNOVER',
      startDay: dayKey,
      endDay: dayKey,
      asOf,
      limit: 60,
    });

    expect(result.eligibleRecords.map(record => record.recordId)).toEqual(['turnover-ready']);
    expect(result.excludedSummary).toEqual(expect.arrayContaining([
      { reasonCode: 'PUBLISHED_AFTER_AS_OF', count: 1 },
      { reasonCode: 'EFFECTIVE_AFTER_AS_OF', count: 1 },
      { reasonCode: 'SUPERSEDED', count: 1 },
      { reasonCode: 'VOIDED', count: 1 },
      { reasonCode: 'OFFICIAL_DEGRADED', count: 1 },
      { reasonCode: 'LEGACY_UNKNOWN', count: 1 },
      { reasonCode: 'OWNER_MISMATCH', count: 1 },
      { reasonCode: 'CAPTURE_PHASE_NOT_POST_CLOSE', count: 1 },
      { reasonCode: 'COMPLETENESS_NOT_COMPLETE', count: 1 },
      { reasonCode: 'MISSING_PUBLISHED_AT', count: 1 },
      { reasonCode: 'MISSING_EFFECTIVE_AVAILABLE_AT', count: 1 },
    ]));
    expect(result.status).toBe('DEGRADED');
    expect(JSON.stringify(result)).not.toContain('must-not-leak');
    expect(JSON.stringify(result)).not.toContain('rawPayload');
    expect(calls.some(([, path]) => path.includes('/users/another-user/'))).toBe(false);
    expect(calls.some(([, path]) => path.includes('/users/owner-user/'))).toBe(true);
  });

  it('selects the version active at query asOf instead of trusting the current pointer', async () => {
    const dayKey = '2026-08-08';
    const v1PublishedAt = '2026-08-08T09:00:00.000Z';
    const v1EffectiveAt = '2026-08-08T09:05:00.000Z';
    const v2PublishedAt = '2026-08-09T09:00:00.000Z';
    const v2EffectiveAt = '2026-08-09T09:05:00.000Z';
    const versions = [
      {
        id: 'v1', schemaVersion: 'data_archive.v2', lifecycleStatus: 'SUPERSEDED',
        publicationStatus: 'SUPERSEDED', capturePhase: 'POST_CLOSE', completeness: 'COMPLETE',
        publishedAt: v1PublishedAt, effectiveAvailableAt: v1EffectiveAt, supersededAt: v2PublishedAt,
      },
      {
        id: 'v2', schemaVersion: 'data_archive.v2', lifecycleStatus: 'OFFICIAL_READY',
        publicationStatus: 'OFFICIAL_READY', capturePhase: 'POST_CLOSE', completeness: 'COMPLETE',
        publishedAt: v2PublishedAt, effectiveAvailableAt: v2EffectiveAt,
      },
    ];
    const recordsByVersion = {
      v1: [{
        id: 'turnover-v1', recordId: 'turnover-v1', schemaVersion: 'data_archive.v2', dayKey,
        domainId: 'turnover', publicationStatus: 'OFFICIAL_READY', capturePhase: 'POST_CLOSE', completeness: 'COMPLETE',
        publishedAt: v1PublishedAt, effectiveAvailableAt: v1EffectiveAt, sourceUrls: ['https://example.test/v1'],
        data: { todayTurnoverYi: 100 },
      }],
      v2: [{
        id: 'turnover-v2', recordId: 'turnover-v2', schemaVersion: 'data_archive.v2', dayKey,
        domainId: 'turnover', publicationStatus: 'OFFICIAL_READY', capturePhase: 'POST_CLOSE', completeness: 'COMPLETE',
        publishedAt: v2PublishedAt, effectiveAvailableAt: v2EffectiveAt, sourceUrls: ['https://example.test/v2'],
        data: { todayTurnoverYi: 200 },
      }],
    };
    const calls = [];
    const store = {
      async list(path) {
        const key = path.join('/');
        calls.push(['list', key]);
        if (key.endsWith('/data_archive_days')) return [{ id: dayKey, dayKey, activeOfficialVersionId: 'v2' }];
        if (key.endsWith('/versions')) return versions;
        if (key.endsWith('/versions/v1/records')) return recordsByVersion.v1;
        if (key.endsWith('/versions/v2/records')) return recordsByVersion.v2;
        return [];
      },
    };

    const beforeReplacement = await readArchiveMarketHistory({
      store, appId: 'fund-tracker', userId: 'owner-user', domain: 'TURNOVER',
      startDay: dayKey, endDay: dayKey, asOf: '2026-08-08T12:00:00.000Z', limit: 60,
    });
    const afterReplacement = await readArchiveMarketHistory({
      store, appId: 'fund-tracker', userId: 'owner-user', domain: 'TURNOVER',
      startDay: dayKey, endDay: dayKey, asOf: '2026-08-10T12:00:00.000Z', limit: 60,
    });

    expect(beforeReplacement.eligibleRecords).toHaveLength(1);
    expect(beforeReplacement.eligibleRecords[0]).toMatchObject({
      recordId: 'turnover-v1',
      data: { todayTurnoverYi: 100 },
      provenance: { versionId: 'v1' },
    });
    expect(afterReplacement.eligibleRecords).toHaveLength(1);
    expect(afterReplacement.eligibleRecords[0]).toMatchObject({
      recordId: 'turnover-v2',
      data: { todayTurnoverYi: 200 },
      provenance: { versionId: 'v2' },
    });
    expect(calls.filter(([, path]) => path.endsWith('/versions')).length).toBe(2);
  });

  it('marks conservative updatedAt compatibility when a superseded version lacks supersededAt', async () => {
    const dayKey = '2026-08-08';
    const store = {
      async list(path) {
        const key = path.join('/');
        if (key.endsWith('/data_archive_days')) return [{ id: dayKey, dayKey, activeOfficialVersionId: 'v2' }];
        if (key.endsWith('/versions')) return [
          {
            id: 'v1', schemaVersion: 'data_archive.v2', lifecycleStatus: 'SUPERSEDED', publicationStatus: 'SUPERSEDED',
            capturePhase: 'POST_CLOSE', completeness: 'COMPLETE', publishedAt: '2026-08-08T09:00:00.000Z',
            effectiveAvailableAt: '2026-08-08T09:05:00.000Z', updatedAt: '2026-08-09T09:00:00.000Z',
          },
          {
            id: 'v2', schemaVersion: 'data_archive.v2', lifecycleStatus: 'OFFICIAL_READY', publicationStatus: 'OFFICIAL_READY',
            capturePhase: 'POST_CLOSE', completeness: 'COMPLETE', publishedAt: '2026-08-09T09:00:00.000Z',
            effectiveAvailableAt: '2026-08-09T09:05:00.000Z',
          },
        ];
        const versionId = key.includes('/versions/v1/') ? 'v1' : key.includes('/versions/v2/') ? 'v2' : null;
        if (!versionId || !key.endsWith('/records')) return [];
        const publishedAt = versionId === 'v1' ? '2026-08-08T09:00:00.000Z' : '2026-08-09T09:00:00.000Z';
        const effectiveAvailableAt = versionId === 'v1' ? '2026-08-08T09:05:00.000Z' : '2026-08-09T09:05:00.000Z';
        return [{
          id: `turnover-${versionId}`, recordId: `turnover-${versionId}`, schemaVersion: 'data_archive.v2', dayKey,
          domainId: 'turnover', publicationStatus: 'OFFICIAL_READY', capturePhase: 'POST_CLOSE', completeness: 'COMPLETE',
          publishedAt, effectiveAvailableAt, sourceUrls: [`https://example.test/${versionId}`], data: { todayTurnoverYi: versionId === 'v1' ? 100 : 200 },
        }];
      },
      async get() { return null; },
    };

    const result = await readArchiveMarketHistory({
      store, appId: 'fund-tracker', userId: 'owner-user', domain: 'TURNOVER',
      startDay: dayKey, endDay: dayKey, asOf: '2026-08-08T12:00:00.000Z', limit: 60,
    });

    expect(result.eligibleRecords.map(record => record.recordId)).toEqual(['turnover-v1']);
    expect(result.compatibilityFlags).toContain('SUPERSEDED_AT_INFERRED_FROM_UPDATED_AT');
  });

  it('retains the latest limit records and builds inputRefs only from returned records', async () => {
    const days = ['2026-08-06', '2026-08-07', '2026-08-08'];
    const store = {
      async list(path) {
        const key = path.join('/');
        if (key.endsWith('/data_archive_days')) return days.map(dayKey => ({ id: dayKey, dayKey, activeOfficialVersionId: `v-${dayKey}` }));
        const dayKey = days.find(day => key.includes(`/${day}/`));
        if (key.endsWith('/versions')) return [{
          id: `v-${dayKey}`, schemaVersion: 'data_archive.v2', lifecycleStatus: 'OFFICIAL_READY',
          publicationStatus: 'OFFICIAL_READY', capturePhase: 'POST_CLOSE', completeness: 'COMPLETE',
          publishedAt: `${dayKey}T09:00:00.000Z`, effectiveAvailableAt: `${dayKey}T09:05:00.000Z`,
        }];
        if (key.endsWith('/records')) return [{
          id: `turnover-${dayKey}`, recordId: `turnover-${dayKey}`, schemaVersion: 'data_archive.v2', dayKey,
          domainId: 'turnover', publicationStatus: 'OFFICIAL_READY', capturePhase: 'POST_CLOSE', completeness: 'COMPLETE',
          publishedAt: `${dayKey}T09:00:00.000Z`, effectiveAvailableAt: `${dayKey}T09:05:00.000Z`,
          sourceUrls: [`https://example.test/${dayKey}`], data: { todayTurnoverYi: Number(dayKey.slice(-2)) },
        }];
        return [];
      },
      async get() { return null; },
    };

    const result = await readArchiveMarketHistory({
      store, appId: 'fund-tracker', userId: 'owner-user', domain: 'TURNOVER',
      startDay: days[0], endDay: days[2], asOf: '2026-08-10T12:00:00.000Z', limit: 2,
    });

    expect(result.eligibleRecords.map(record => record.recordId)).toEqual(['turnover-2026-08-07', 'turnover-2026-08-08']);
    expect(result.inputRefs).toEqual(expect.arrayContaining([
      'archive:2026-08-07:turnover-2026-08-07',
      'archive:2026-08-08:turnover-2026-08-08',
      'https://example.test/2026-08-07',
      'https://example.test/2026-08-08',
    ]));
    expect(result.inputRefs).not.toContain('archive:2026-08-06:turnover-2026-08-06');
    expect(result.inputRefs).not.toContain('https://example.test/2026-08-06');
  });
});
