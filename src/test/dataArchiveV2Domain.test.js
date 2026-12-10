// 数据归档 V2 领域模型测试：锁定资产、状态与正式保存门禁
import { describe, expect, it } from 'vitest';
import {
  ARCHIVE_DOMAINS,
  ARCHIVE_FIELD_QUALITY,
  ARCHIVE_LIFECYCLE,
  CRITICAL_MARKET_ASSET_CODES,
  SUPPLEMENTAL_MARKET_ASSET_CODES,
  summarizeArchiveQuality,
  summarizeLegacyArchiveRecords,
} from '../services/dataArchiveV2/domain';

describe('data archive v2 domain', () => {
  it('keeps main fund flow supplemental in domain metadata while its publish fields gate quality', () => {
    expect(ARCHIVE_DOMAINS).toHaveLength(6);
    expect(ARCHIVE_DOMAINS.some(domain => domain.id === 'northbound')).toBe(false);
    expect(ARCHIVE_DOMAINS.find(domain => domain.id === 'mainFundFlow')).toMatchObject({ critical: false });
    expect(CRITICAL_MARKET_ASSET_CODES).toHaveLength(7);
    expect(SUPPLEMENTAL_MARKET_ASSET_CODES).toHaveLength(6);
    expect(new Set([...CRITICAL_MARKET_ASSET_CODES, ...SUPPLEMENTAL_MARKET_ASSET_CODES]).size).toBe(13);
  });

  it('blocks official archive when the main fund flow evidence is missing', () => {
    const summary = summarizeArchiveQuality([
      { domainId: 'mainFundFlow', fieldId: 'mainNetInflow', critical: true, status: 'MISSING', reason: '主力资金流字段缺失' },
    ]);

    expect(summary.domainStatuses.mainFundFlow).toBe('DEGRADED');
    expect(summary.canSaveOfficial).toBe(false);
    expect(summary.canSaveDegraded).toBe(true);
    expect(summary.blockingIssues).toEqual(expect.arrayContaining([
      expect.objectContaining({ domainId: 'mainFundFlow', fieldId: 'mainNetInflow' }),
    ]));
  });

  it('uses distinct field-quality and official lifecycle vocabularies', () => {
    expect(ARCHIVE_FIELD_QUALITY).toContain('NOT_YET_ELIGIBLE');
    expect(ARCHIVE_FIELD_QUALITY).toContain('CONFLICT');
    expect(ARCHIVE_LIFECYCLE).toContain('OFFICIAL_DEGRADED');
    expect(ARCHIVE_LIFECYCLE).toContain('SUPERSEDED');
    expect(ARCHIVE_LIFECYCLE).toContain('VOIDED');
  });

  it('allows ordinary save when only supplemental data is missing or a derived field is not eligible', () => {
    const summary = summarizeArchiveQuality([
      { domainId: 'market', fieldId: 'sh000016', critical: false, status: 'MISSING' },
      { domainId: 'turnover', fieldId: 'average20', critical: true, status: 'NOT_YET_ELIGIBLE' },
    ]);

    expect(summary.domainStatuses.market).toBe('DEGRADED');
    expect(summary.canSaveOfficial).toBe(true);
    expect(summary.requiresDegradedReason).toBe(false);
  });

  it('blocks ordinary save on critical gaps and requires an explicit degraded reason', () => {
    const summary = summarizeArchiveQuality([
      { domainId: 'breadth', fieldId: 'limitUpCount', critical: true, status: 'MISSING' },
      { domainId: 'market', fieldId: 'sh000001', critical: true, status: 'AVAILABLE' },
    ]);

    expect(summary.domainStatuses.breadth).toBe('DEGRADED');
    expect(summary.canSaveOfficial).toBe(false);
    expect(summary.canSaveDegraded).toBe(true);
    expect(summary.requiresDegradedReason).toBe(true);
    expect(summary.blockingIssues).toHaveLength(1);
  });

  it('requires conflict resolution before either official save path', () => {
    const summary = summarizeArchiveQuality([
      { domainId: 'mainFundFlow', fieldId: 'mainNetDirection', critical: false, status: 'CONFLICT' },
    ]);

    expect(summary.canSaveOfficial).toBe(false);
    expect(summary.canSaveDegraded).toBe(false);
    expect(summary.unresolvedConflicts).toHaveLength(1);
  });

  it('keeps today turnover saveable while rolling averages are not yet eligible', () => {
    const summary = summarizeLegacyArchiveRecords([
      { recordId: 'turnover', kind: 'archive-turnover', status: 'MISSING', data: { todayTurnoverYi: 18200, average5TurnoverYi: null, average20TurnoverYi: null } },
      { recordId: 'market', kind: 'archive-market', status: 'READY', data: {} },
    ]);
    expect(summary.canSaveOfficial).toBe(true);
    expect(summary.fields.find(field => field.fieldId === 'average5TurnoverYi').status).toBe('NOT_YET_ELIGIBLE');
  });
});
