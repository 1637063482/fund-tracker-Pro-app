// 数据归档 V2 仓储测试：确保部分失败不发布并支持同日不可变版本
import { describe, expect, it } from 'vitest';
import { saveOfficialArchive, voidOfficialVersion } from '../services/dataArchiveV2/repository';

const makeStore = ({ failPathIncludes = '' } = {}) => {
  const values = new Map();
  const setPaths = [];
  return {
    values,
    setPaths,
    async set(path, value, { merge = false } = {}) {
      if (failPathIncludes && path.includes(failPathIncludes)) throw new Error('injected write failure');
      setPaths.push(path);
      values.set(path, merge ? { ...(values.get(path) || {}), ...value } : structuredClone(value));
    },
    async get(path) { return values.get(path) ? structuredClone(values.get(path)) : null; },
  };
};

const bundle = (capturedAt = '2026-08-07T07:10:20.000Z') => ({
  dayKey: '2026-08-07',
  capturedAt,
  records: [
    { recordId: 'market', domainId: 'market', data: { close: 3000 } },
    { recordId: 'breadth', domainId: 'breadth', data: { upCount: 2000 } },
  ],
  qualitySummary: { canSaveOfficial: true, blockingIssues: [], issues: [] },
});

describe('saveOfficialArchive', () => {
  it('publishes only after every record verifies and switches the active pointer', async () => {
    const store = makeStore();
    const result = await saveOfficialArchive({ store, basePath: 'users/u1/archive', ...bundle() });
    expect(result.lifecycleStatus).toBe('OFFICIAL_READY');
    expect((await store.get('users/u1/archive/2026-08-07')).activeOfficialVersionId).toBe(result.versionId);
    expect((await store.get(`users/u1/archive/2026-08-07/versions/${result.versionId}`)).persistedRecordCount).toBe(2);
  });

  it('fails closed when the quality summary is absent or official permission is not exactly true', async () => {
    const store = makeStore();
    const context = bundle();
    delete context.qualitySummary;

    await expect(saveOfficialArchive({ store, basePath: 'users/u1/archive', ...context })).rejects.toThrow(/quality|save/i);
    await expect(saveOfficialArchive({ store, basePath: 'users/u1/archive', ...context, qualitySummary: {} })).rejects.toThrow(/quality|save/i);
    await expect(saveOfficialArchive({ store, basePath: 'users/u1/archive', ...context, qualitySummary: { canSaveOfficial: false, canSaveDegraded: true } })).rejects.toThrow(/quality|save/i);
  });

  it('records SAVE_FAILED and never switches the day pointer after a partial write', async () => {
    const store = makeStore({ failPathIncludes: '/records/breadth' });
    await expect(saveOfficialArchive({ store, basePath: 'users/u1/archive', ...bundle() })).rejects.toMatchObject({ name: 'ArchiveSaveError' });
    const day = await store.get('users/u1/archive/2026-08-07');
    expect(day?.activeOfficialVersionId).toBeUndefined();
    const version = [...store.values.entries()].find(([path]) => /versions\/2026/.test(path) && !path.includes('/records/'))?.[1];
    expect(version.lifecycleStatus).toBe('SAVE_FAILED');
  });

  it('supersedes the previous active version after a later same-day version is complete', async () => {
    const store = makeStore();
    const first = await saveOfficialArchive({ store, basePath: 'users/u1/archive', ...bundle('2026-08-07T07:10:20.000Z') });
    const second = await saveOfficialArchive({ store, basePath: 'users/u1/archive', ...bundle('2026-08-07T07:20:20.000Z') });
    expect((await store.get(`users/u1/archive/2026-08-07/versions/${first.versionId}`)).lifecycleStatus).toBe('SUPERSEDED');
    expect((await store.get(`users/u1/archive/2026-08-07/versions/${first.versionId}`))).toMatchObject({
      supersededAt: '2026-08-07T07:20:20.000Z',
      supersededBy: second.versionId,
    });
    expect((await store.get('users/u1/archive/2026-08-07')).activeOfficialVersionId).toBe(second.versionId);
  });

  it('treats an identical published version as idempotent and does not rewrite records', async () => {
    const store = makeStore();
    const first = await saveOfficialArchive({ store, basePath: 'users/u1/archive', ...bundle() });
    const recordWrites = store.setPaths.filter(path => path.includes('/records/')).length;
    const second = await saveOfficialArchive({ store, basePath: 'users/u1/archive', ...bundle() });
    expect(second).toMatchObject({ versionId: first.versionId, idempotent: true });
    expect(store.setPaths.filter(path => path.includes('/records/'))).toHaveLength(recordWrites);
  });

  it('publishes a degraded version only with a non-empty reason', async () => {
    const store = makeStore();
    const degraded = { ...bundle(), qualitySummary: { canSaveOfficial: false, canSaveDegraded: true, blockingIssues: [{ fieldId: 'limitUpCount' }], issues: [] } };
    await expect(saveOfficialArchive({ store, basePath: 'users/u1/archive', ...degraded, allowDegraded: true })).rejects.toThrow(/reason/i);
    const result = await saveOfficialArchive({ store, basePath: 'users/u1/archive', ...degraded, allowDegraded: true, degradedReason: '已与盘后行情核对，保留缺失证据' });
    expect(result.lifecycleStatus).toBe('OFFICIAL_DEGRADED');
  });

  it('voids an official version with a mandatory reason instead of deleting it', async () => {
    const store = makeStore();
    const result = await saveOfficialArchive({ store, basePath: 'users/u1/archive', ...bundle() });
    await expect(voidOfficialVersion({ store, basePath: 'users/u1/archive', dayKey: '2026-08-07', versionId: result.versionId, reason: '' })).rejects.toThrow(/reason/i);
    await voidOfficialVersion({ store, basePath: 'users/u1/archive', dayKey: '2026-08-07', versionId: result.versionId, reason: '来源口径确认错误' });
    expect((await store.get(`users/u1/archive/2026-08-07/versions/${result.versionId}`)).lifecycleStatus).toBe('VOIDED');
  });
});
