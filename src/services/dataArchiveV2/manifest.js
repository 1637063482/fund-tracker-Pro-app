// 数据归档 V2 清单：提供确定性序列化、哈希、版本标识与原始负载分块
import { ARCHIVE_SCHEMA_VERSION_V2 } from './domain';

const normalizeForJson = (value) => {
  if (Array.isArray(value)) return value.map(normalizeForJson);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, normalizeForJson(value[key])]));
  }
  if (typeof value === 'number' && !Number.isFinite(value)) return null;
  if (value === undefined) return null;
  return value;
};

export const canonicalStringify = value => JSON.stringify(normalizeForJson(value));

export const hashArchiveValue = (value) => {
  const text = typeof value === 'string' ? value : canonicalStringify(value);
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
};

export const createVersionId = (dayKey, capturedAt) => {
  const iso = new Date(capturedAt).toISOString();
  if (!dayKey || iso.slice(0, 10) !== dayKey) throw new Error('version capture time must belong to archive day');
  return `${dayKey}T${iso.slice(11).replace(/[:.]/g, '')}`;
};

const normalizeRecordId = (record, index) => String(record.recordId || `${record.domainId || 'record'}-${index + 1}`)
  .trim()
  .replace(/[^a-zA-Z0-9_-]+/g, '-')
  .slice(0, 100);

export const prepareVersionRecords = (records = [], chunkSize = 200000) => records.map((input, index) => {
  const recordId = normalizeRecordId(input, index);
  const record = { ...input, recordId, schemaVersion: ARCHIVE_SCHEMA_VERSION_V2 };
  const chunks = [];
  if (Object.prototype.hasOwnProperty.call(record, 'rawPayload')) {
    const serialized = canonicalStringify(record.rawPayload);
    record.rawHash = hashArchiveValue(serialized);
    if (serialized.length > chunkSize) {
      delete record.rawPayload;
      for (let offset = 0; offset < serialized.length; offset += chunkSize) {
        chunks.push({ index: chunks.length, data: serialized.slice(offset, offset + chunkSize) });
      }
      record.rawRef = { chunkCount: chunks.length, encoding: 'json', rawHash: record.rawHash };
    }
  }
  record.recordHash = hashArchiveValue({ ...record, recordHash: undefined });
  return { record, chunks };
});

export const buildVersionManifest = ({ dayKey, capturedAt, records = [], qualitySummary = {}, chunkSize } = {}) => {
  const versionId = createVersionId(dayKey, capturedAt);
  const prepared = prepareVersionRecords(records, chunkSize);
  const base = {
    schemaVersion: ARCHIVE_SCHEMA_VERSION_V2,
    dayKey,
    versionId,
    capturedAt,
    lifecycleStatus: 'STAGING',
    expectedRecordCount: prepared.length,
    persistedRecordCount: 0,
    recordHashes: Object.fromEntries(prepared.map(({ record }) => [record.recordId, record.recordHash])),
    rawChunkCount: prepared.reduce((sum, item) => sum + item.chunks.length, 0),
    issueSummary: qualitySummary.issues || [],
  };
  return { ...base, manifestHash: hashArchiveValue(base), prepared };
};
