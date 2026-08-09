// 数据归档 V2 清单测试：锁定确定性标识、哈希与分块元数据
import { describe, expect, it } from 'vitest';
import { buildVersionManifest, canonicalStringify, createVersionId, prepareVersionRecords } from '../services/dataArchiveV2/manifest';

describe('data archive v2 manifest', () => {
  it('canonicalizes object keys before hashing', () => {
    expect(canonicalStringify({ b: 2, a: { d: 4, c: 3 } })).toBe(canonicalStringify({ a: { c: 3, d: 4 }, b: 2 }));
  });

  it('creates a stable version id for one explicit capture time', () => {
    expect(createVersionId('2026-08-07', '2026-08-07T07:10:20.000Z')).toBe('2026-08-07T071020000Z');
  });

  it('builds the same manifest hash for semantically identical input', () => {
    const input = { dayKey: '2026-08-07', capturedAt: '2026-08-07T07:10:20.000Z', records: [{ recordId: 'market', data: { b: 2, a: 1 } }] };
    expect(buildVersionManifest(input).manifestHash).toBe(buildVersionManifest({ ...input, records: [{ recordId: 'market', data: { a: 1, b: 2 } }] }).manifestHash);
  });

  it('chunks large raw payloads and keeps raw hash in the record envelope', () => {
    const prepared = prepareVersionRecords([{ recordId: 'market', data: { close: 3000 }, rawPayload: 'x'.repeat(25) }], 10);
    expect(prepared[0].record.rawPayload).toBeUndefined();
    expect(prepared[0].record.rawRef.chunkCount).toBe(3);
    expect(prepared[0].record.rawHash).toMatch(/^[a-f0-9]{8}$/);
    expect(prepared[0].chunks).toHaveLength(3);
  });
});
