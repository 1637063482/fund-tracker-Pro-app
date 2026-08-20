// EvidenceEnvelope 条件必填合同与渐进迁移策略测试
import { describe, expect, it } from 'vitest';
import {
  isEvidenceDecisionReady,
  normalizeEvidenceEnvelope,
  validateEvidenceEnvelope,
} from '../utils/ai/evidence/normalize';

const baseEvidence = (overrides = {}) => ({
  schemaVersion: 'evidence.v1',
  status: 'READY',
  source: 'Sina Finance',
  provenance: 'SOURCE_OBSERVED',
  fetchedAt: '2026-08-13T07:00:00.000Z',
  rawOrDerived: 'RAW',
  reason: null,
  data: { title: '基金公告' },
  evidenceType: 'TEXT',
  sourceKind: 'EXTERNAL',
  sourceUrl: 'https://example.test/announcement/1',
  qualityFlags: [],
  ...overrides,
});

describe('EvidenceEnvelope', () => {
  it('允许新闻和公告文本不填 unit', () => {
    const result = validateEvidenceEnvelope(baseEvidence());

    expect(result).toEqual({ valid: true, errors: [] });
  });

  it('拒绝缺少 unit 或 grain 的数值证据', () => {
    const result = validateEvidenceEnvelope(baseEvidence({
      evidenceType: 'NUMERIC',
      data: { value: 3.2 },
    }));

    expect(result.valid).toBe(false);
    expect(result.errors).toEqual(expect.arrayContaining([
      'NUMERIC_UNIT_REQUIRED',
      'NUMERIC_GRAIN_REQUIRED',
    ]));
  });

  it('拒绝没有 methodVersion 和 lineage 的派生指标', () => {
    const result = validateEvidenceEnvelope(baseEvidence({
      evidenceType: 'NUMERIC',
      rawOrDerived: 'DERIVED',
      unit: '%',
      grain: 'DAILY',
      data: { value: 3.2 },
    }));

    expect(result.valid).toBe(false);
    expect(result.errors).toEqual(expect.arrayContaining([
      'DERIVED_METHOD_VERSION_REQUIRED',
      'DERIVED_LINEAGE_REQUIRED',
    ]));
  });

  it('拒绝没有 effectiveAvailableAt 的历史回溯证据', () => {
    const result = validateEvidenceEnvelope(baseEvidence({
      usage: 'HISTORICAL_REPLAY',
    }));

    expect(result.valid).toBe(false);
    expect(result.errors).toContain('HISTORICAL_EFFECTIVE_AVAILABLE_AT_REQUIRED');
  });

  it('不允许用抓取时间冒充市场观测时间', () => {
    const missingObservedAt = validateEvidenceEnvelope(baseEvidence({
      evidenceType: 'MARKET_OBSERVATION',
      data: { value: 3100 },
      unit: 'INDEX_POINT',
      grain: 'REALTIME',
    }));
    const explicitObservedAt = validateEvidenceEnvelope(baseEvidence({
      evidenceType: 'MARKET_OBSERVATION',
      observedAt: '2026-08-13T06:59:59.000Z',
      effectiveAvailableAt: '2026-08-13T07:00:00.000Z',
      staleAfter: '2026-08-13T07:15:00.000Z',
      data: { value: 3100 },
      unit: 'INDEX_POINT',
      grain: 'REALTIME',
    }));

    expect(missingObservedAt.errors).toContain('MARKET_OBSERVED_AT_REQUIRED');
    expect(explicitObservedAt).toEqual({ valid: true, errors: [] });
  });

  it('用 contractState 标记旧文本，不污染顶层状态且不允许用于决策', () => {
    const envelope = normalizeEvidenceEnvelope({
      status: 'READY',
      source: 'legacy-tool',
      fetchedAt: '2026-08-13T07:00:00.000Z',
      legacyText: '旧工具文本输出',
    });

    expect(envelope).toMatchObject({
      status: 'READY',
      contractState: 'LEGACY_UNSTRUCTURED',
      qualityFlags: ['LEGACY_UNSTRUCTURED'],
    });
    expect(isEvidenceDecisionReady(envelope)).toBe(false);
    expect(validateEvidenceEnvelope(envelope).valid).toBe(true);
  });

  it('requires complete freshness timestamps for market observations', () => {
    const result = validateEvidenceEnvelope(baseEvidence({
      contractState: 'STRUCTURED',
      evidenceType: 'MARKET_OBSERVATION',
      observedAt: '2026-08-13T06:59:59.000Z',
      data: { value: 3100 },
      unit: 'INDEX_POINT',
      grain: 'REALTIME',
    }));

    expect(result.valid).toBe(false);
    expect(result.errors).toEqual(expect.arrayContaining([
      'MARKET_EFFECTIVE_AVAILABLE_AT_REQUIRED',
      'MARKET_STALE_AFTER_REQUIRED',
    ]));
  });

  it('does not treat an expired market observation as decision-ready', () => {
    const envelope = normalizeEvidenceEnvelope(baseEvidence({
      contractState: 'STRUCTURED',
      evidenceType: 'MARKET_OBSERVATION',
      observedAt: '2026-08-13T06:59:59.000Z',
      effectiveAvailableAt: '2026-08-13T07:00:00.000Z',
      staleAfter: '2026-08-13T07:15:00.000Z',
      data: { value: 3100 },
      unit: 'INDEX_POINT',
      grain: 'REALTIME',
    }));

    expect(isEvidenceDecisionReady(envelope, '2026-08-13T07:15:00.001Z')).toBe(false);
  });
});
