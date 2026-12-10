// 数据归档 V2 旧版适配器：只读映射 V1 数据并明确证据边界
export const adaptLegacyArchiveDay = (legacyDay = {}) => ({
  ...legacyDay,
  sourceSchemaVersion: legacyDay.schemaVersion || 'data_archive.v1',
  evidenceStatus: 'LEGACY_PARTIALLY_VERIFIED',
  readOnly: true,
  records: (legacyDay.records || []).map(record => {
    const legacyNorthbound = ['archive-northbound', 'quant-northbound', 'worker-northbound', 'northbound'].includes(String(record.kind || '').toLowerCase())
      || record.domainId === 'northbound'
      || Object.keys(record.data?.raw || {}).some(field => /^f13[6-9]|f140$/.test(field));
    return {
      ...record,
      readOnly: true,
      evidenceStatus: legacyNorthbound ? 'LEGACY_SEMANTICALLY_INVALID' : 'LEGACY_PARTIALLY_VERIFIED',
      certificationStatus: legacyNorthbound ? 'LEGACY_SEMANTICALLY_INVALID' : 'LEGACY_PARTIALLY_VERIFIED',
      quality: {
        status: legacyNorthbound ? 'INVALID' : (record.status === 'READY' ? 'AVAILABLE' : record.status === 'STALE' ? 'STALE' : 'MISSING'),
        reason: legacyNorthbound ? 'NORTHBOUND_SEMANTIC_MISMATCH' : (record.missingReason || null),
      },
    };
  }),
});

