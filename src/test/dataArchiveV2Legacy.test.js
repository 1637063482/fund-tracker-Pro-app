// 数据归档 V2 兼容测试：旧归档只读映射且不伪造证据
import { describe, expect, it } from 'vitest';
import { adaptLegacyArchiveDay } from '../services/dataArchiveV2/legacyAdapter';

describe('legacy archive adapter', () => {
  it('marks v1 data partially verified without inventing raw hashes', () => {
    const adapted = adaptLegacyArchiveDay({ dayKey: '2026-08-03', schemaVersion: 'data_archive.v1', records: [{ recordId: 'market', status: 'READY', data: { close: 3000 } }] });
    expect(adapted.evidenceStatus).toBe('LEGACY_PARTIALLY_VERIFIED');
    expect(adapted.records[0].rawHash).toBeUndefined();
    expect(adapted.records[0].quality.status).toBe('AVAILABLE');
  });
});
