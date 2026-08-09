// 数据归档 V2 旧版适配器：只读映射 V1 数据并明确证据边界
export const adaptLegacyArchiveDay = (legacyDay = {}) => ({
  ...legacyDay,
  sourceSchemaVersion: legacyDay.schemaVersion || 'data_archive.v1',
  evidenceStatus: 'LEGACY_PARTIALLY_VERIFIED',
  readOnly: true,
  records: (legacyDay.records || []).map(record => ({
    ...record,
    evidenceStatus: 'LEGACY_PARTIALLY_VERIFIED',
    quality: {
      status: record.status === 'READY' ? 'AVAILABLE' : record.status === 'STALE' ? 'STALE' : 'MISSING',
      reason: record.missingReason || null,
    },
  })),
});

