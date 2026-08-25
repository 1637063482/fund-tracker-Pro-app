// 数据归档 V2 仓储：以两阶段协议发布不可变正式版本并保留失败证据
import { ARCHIVE_POLICY_STARTED_AT } from './domain';
import { buildVersionManifest } from './manifest';

export class ArchiveSaveError extends Error {
  constructor(message, details) {
    super(message);
    this.name = 'ArchiveSaveError';
    this.details = details;
  }
}

const joinPath = (...parts) => parts.map(part => String(part).replace(/^\/+|\/+$/g, '')).filter(Boolean).join('/');

const assertSaveGate = ({ qualitySummary = {}, allowDegraded, degradedReason }) => {
  const summary = qualitySummary || {};
  if (summary.unresolvedConflicts?.length) throw new ArchiveSaveError('unresolved conflict blocks official save');
  if (summary.canSaveOfficial === true) return 'OFFICIAL_READY';
  if (!allowDegraded || summary.canSaveDegraded !== true) throw new ArchiveSaveError('critical quality issues block ordinary save');
  if (!String(degradedReason || '').trim()) throw new ArchiveSaveError('degraded save reason is required');
  return 'OFFICIAL_DEGRADED';
};

const buildQualitySnapshot = (qualitySummary = {}) => ({
  domainStatuses: { ...(qualitySummary.domainStatuses || {}) },
  profileStatuses: { ...(qualitySummary.profileStatuses || qualitySummary.domainStatuses || {}) },
  issueCount: (qualitySummary.issues || []).length,
  blockingIssueCount: (qualitySummary.blockingIssues || []).length,
  conflictCount: (qualitySummary.unresolvedConflicts || []).length,
  hasRawEvidence: true,
});

export const saveOfficialArchive = async ({
  store,
  basePath,
  dayKey,
  capturedAt,
  records = [],
  qualitySummary = {},
  allowDegraded = false,
  degradedReason = null,
  chunkSize,
} = {}) => {
  if (!store?.set || !store?.get || !basePath || !dayKey || !capturedAt) throw new ArchiveSaveError('missing archive repository context');
  const targetStatus = assertSaveGate({ qualitySummary, allowDegraded, degradedReason });
  const manifest = buildVersionManifest({ dayKey, capturedAt, records, qualitySummary, chunkSize });
  const dayPath = joinPath(basePath, dayKey);
  const versionPath = joinPath(dayPath, 'versions', manifest.versionId);
  const storageMetrics = manifest.prepared.reduce((metrics, item) => {
    const bytes = new TextEncoder().encode(JSON.stringify(item.record)).length
      + item.chunks.reduce((sum, chunk) => sum + new TextEncoder().encode(chunk.data).length, 0);
    const domainId = item.record.domainId || item.record.kind || 'unknown';
    metrics.storageBytes += bytes;
    metrics.writeCount += 1 + item.chunks.length;
    metrics.chunkCount += item.chunks.length;
    metrics.domainBytes[domainId] = (metrics.domainBytes[domainId] || 0) + bytes;
    return metrics;
  }, { storageBytes: 0, writeCount: 2, chunkCount: 0, domainBytes: {} });
  const storedManifest = { ...manifest };
  delete storedManifest.prepared;

  const existingVersion = await store.get(versionPath);
  if (existingVersion?.manifestHash && existingVersion.manifestHash !== manifest.manifestHash) {
    throw new ArchiveSaveError('immutable archive version collision', { dayKey, versionId: manifest.versionId });
  }
  if (['OFFICIAL_READY', 'OFFICIAL_DEGRADED'].includes(existingVersion?.lifecycleStatus)
    && existingVersion.persistedRecordCount === manifest.expectedRecordCount) {
    return { dayKey, versionId: manifest.versionId, lifecycleStatus: existingVersion.lifecycleStatus, manifest: { ...storedManifest, storageMetrics }, writtenRecordIds: Object.keys(manifest.recordHashes), idempotent: true };
  }
  const qualitySnapshot = buildQualitySnapshot(qualitySummary);
  await store.set(versionPath, { ...storedManifest, degradedReason: degradedReason || null, storageMetrics, qualitySnapshot, updatedAt: capturedAt }, { merge: Boolean(existingVersion) });
  const writtenRecordIds = [];
  try {
    for (const { record, chunks } of manifest.prepared) {
      const recordPath = joinPath(versionPath, 'records', record.recordId);
      const existingRecord = await store.get(recordPath);
      if (existingRecord?.recordHash !== record.recordHash) await store.set(recordPath, { ...record, updatedAt: capturedAt });
      for (const chunk of chunks) {
        const chunkPath = joinPath(recordPath, 'chunks', String(chunk.index).padStart(4, '0'));
        const existingChunk = await store.get(chunkPath);
        if (existingChunk?.data !== chunk.data) {
          await store.set(chunkPath, {
            schemaVersion: manifest.schemaVersion,
            recordId: record.recordId,
            index: chunk.index,
            data: chunk.data,
            updatedAt: capturedAt,
          });
        }
      }
      writtenRecordIds.push(record.recordId);
    }

    const verified = [];
    for (const { record } of manifest.prepared) {
      const stored = await store.get(joinPath(versionPath, 'records', record.recordId));
      if (!stored || stored.recordHash !== manifest.recordHashes[record.recordId]) {
        throw new Error(`record verification failed: ${record.recordId}`);
      }
      for (let index = 0; index < Number(stored.rawRef?.chunkCount || 0); index += 1) {
        const chunk = await store.get(joinPath(versionPath, 'records', record.recordId, 'chunks', String(index).padStart(4, '0')));
        if (!chunk?.data) throw new Error(`record chunk verification failed: ${record.recordId}/${index}`);
      }
      verified.push(record.recordId);
    }
    if (verified.length !== manifest.expectedRecordCount) throw new Error('record count verification failed');

    const existingDay = await store.get(dayPath) || {};
    const previousVersionId = existingDay.activeOfficialVersionId;
    await store.set(versionPath, {
      lifecycleStatus: targetStatus,
      persistedRecordCount: verified.length,
      publishedAt: capturedAt,
      updatedAt: capturedAt,
    }, { merge: true });
    if (previousVersionId && previousVersionId !== manifest.versionId) {
      await store.set(joinPath(dayPath, 'versions', previousVersionId), {
        lifecycleStatus: 'SUPERSEDED',
        supersededBy: manifest.versionId,
        supersededAt: capturedAt,
        updatedAt: capturedAt,
      }, { merge: true });
    }
    await store.set(dayPath, {
      schemaVersion: manifest.schemaVersion,
      dayKey,
      archivePolicyStartedAt: ARCHIVE_POLICY_STARTED_AT,
      activeOfficialVersionId: manifest.versionId,
      activeLifecycleStatus: targetStatus,
      versionCount: Number(existingDay.versionCount || 0) + (previousVersionId === manifest.versionId ? 0 : 1),
      storageBytes: storageMetrics.storageBytes,
      writeCount: storageMetrics.writeCount,
      domainBytes: storageMetrics.domainBytes,
      summary: qualitySnapshot,
      updatedAt: capturedAt,
    }, { merge: true });
    return { dayKey, versionId: manifest.versionId, lifecycleStatus: targetStatus, manifest: { ...storedManifest, storageMetrics }, writtenRecordIds };
  } catch (error) {
    await store.set(versionPath, {
      lifecycleStatus: 'SAVE_FAILED',
      persistedRecordCount: writtenRecordIds.length,
      failedAt: capturedAt,
      failureReason: error.message,
      updatedAt: capturedAt,
    }, { merge: true });
    throw new ArchiveSaveError(`archive save failed: ${error.message}`, { dayKey, versionId: manifest.versionId, writtenRecordIds });
  }
};

export const voidOfficialVersion = async ({ store, basePath, dayKey, versionId, reason, voidedAt = new Date().toISOString() } = {}) => {
  if (!String(reason || '').trim()) throw new Error('void reason is required');
  const dayPath = joinPath(basePath, dayKey);
  const versionPath = joinPath(dayPath, 'versions', versionId);
  const version = await store.get(versionPath);
  if (!version) throw new Error('archive version not found');
  await store.set(versionPath, { lifecycleStatus: 'VOIDED', voidReason: reason.trim(), voidedAt, updatedAt: voidedAt }, { merge: true });
  const day = await store.get(dayPath);
  if (day?.activeOfficialVersionId === versionId) {
    await store.set(dayPath, { activeOfficialVersionId: null, activeLifecycleStatus: 'VOIDED', updatedAt: voidedAt }, { merge: true });
  }
  return { dayKey, versionId, lifecycleStatus: 'VOIDED' };
};
