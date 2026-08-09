// 数据归档 V2 支撑服务测试：锁定容量门槛、推广合同和三类导出
import { describe, expect, it } from 'vitest';
import { buildEvidenceWorkbook, buildJsonEvidencePack, buildMarkdownSummary, buildRawPayloadFiles } from '../services/dataArchiveV2/exporters';
import { buildPromotionContract } from '../services/dataArchiveV2/promotionContract';
import { summarizeStorageMetrics } from '../services/dataArchiveV2/storageMetrics';

describe('archive supporting services', () => {
  it('does not recommend an R2 threshold before ten real trading days', () => {
    expect(summarizeStorageMetrics(Array.from({ length: 9 }, () => ({ storageBytes: 1000, writeCount: 5, domainBytes: { market: 600 } }))).r2Assessment).toBe('INSUFFICIENT_SAMPLE');
    expect(summarizeStorageMetrics(Array.from({ length: 10 }, () => ({ storageBytes: 1000, writeCount: 5, domainBytes: { market: 600 } }))).r2Assessment).toBe('READY_FOR_REVIEW');
  });

  it('creates a not-implemented LLM contract without mutating its profile input', () => {
    const profile = { profileId: 'intraday', adapterVersion: 'a1', profileVersion: 'p1', schemaVersion: 's1', runtimeRoute: 'browser-proxy', archiveSampling: 'M1' };
    const before = structuredClone(profile);
    const contract = buildPromotionContract(profile, { suggestedLlmSampling: 'M15' });
    expect(contract).toMatchObject({ implementationStatus: 'NOT_IMPLEMENTED', suggestedLlmSampling: 'M15', archiveSampling: 'M1' });
    expect(profile).toEqual(before);
  });

  it('builds JSON evidence, a real workbook, and a markdown summary', async () => {
    const bundle = { dayKey: '2026-08-07', manifest: { manifestHash: 'abc' }, records: [{ recordId: 'market', domainId: 'market', quality: { status: 'AVAILABLE' }, data: { close: 3000 } }] };
    expect(buildJsonEvidencePack(bundle).schemaVersion).toBe('data_archive.v2');
    expect((await buildEvidenceWorkbook(bundle)).SheetNames).toEqual(expect.arrayContaining(['清单', '记录', '质量问题', '来源证据', '存储度量']));
    expect(buildMarkdownSummary(bundle)).toContain('复盘、审计与研究数据积累');
  });

  it('externalizes large raw payloads and leaves a hash reference in the JSON evidence pack', () => {
    const bundle = { dayKey: '2026-08-07', records: [{ recordId: 'market', rawPayload: { text: 'x'.repeat(210000) } }] };
    expect(buildRawPayloadFiles(bundle)).toHaveLength(1);
    expect(buildJsonEvidencePack(bundle).records[0]).not.toHaveProperty('rawPayload');
    expect(buildJsonEvidencePack(bundle).records[0].rawPayloadRef).toMatchObject({ filename: '2026-08-07-market-raw.json' });
  });

  it('preserves oversized record data in XLSX chunks below the 32767 character cell limit', async () => {
    const XLSX = await import('xlsx');
    const data = { history: 'x'.repeat(70000) };
    const workbook = await buildEvidenceWorkbook({ dayKey: '2026-08-07', records: [{ recordId: 'market', domainId: 'market', data }] });
    const rows = XLSX.utils.sheet_to_json(workbook.Sheets['记录数据']);

    expect(rows.length).toBeGreaterThan(2);
    expect(rows.every(row => row['数据片段'].length <= 30000)).toBe(true);
    expect(rows.map(row => row['数据片段']).join('')).toBe(JSON.stringify(data));
    expect(() => XLSX.write(workbook, { type: 'array', bookType: 'xlsx' })).not.toThrow();
  });
});
