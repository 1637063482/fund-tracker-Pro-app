// 绕过工具通道的量化行情快照也必须注入结构化证据
import { describe, expect, it } from 'vitest';

// ---
import {
  buildQuantitativeEvidenceEnvelopes,
  createDatasetStatus,
  formatQuantitativeSnapshot,
} from '../utils/ai/market-snapshot';
import { validateEvidenceEnvelope } from '../utils/ai/evidence/normalize';

describe('market snapshot evidence', () => {
  it('builds and serializes one valid envelope per injected dataset', () => {
    const snapshot = {
      schemaVersion: 'quantitative_snapshot.v2',
      fetchStartedAt: '2026-08-13T07:00:00.000Z',
      datasets: {
        market: createDatasetStatus('READY', {
          source: 'Tencent', sourceUrl: 'https://qt.gtimg.cn/',
          observedAt: '2026-08-13T06:59:00.000Z', fetchedAt: '2026-08-13T07:00:00.000Z',
          values: { upCount: 3000 },
        }),
        northbound: createDatasetStatus('MISSING', {
          source: 'Eastmoney', sourceUrl: 'https://push2delay.eastmoney.com/',
          fetchedAt: '2026-08-13T07:00:00.000Z', reason: 'MISSING_UNVERIFIED_FIELD_SEMANTICS',
        }),
      },
    };
    snapshot.evidence = buildQuantitativeEvidenceEnvelopes(snapshot);
    const text = formatQuantitativeSnapshot(snapshot);

    expect(snapshot.evidence).toHaveLength(3);
    snapshot.evidence.forEach(item => expect(validateEvidenceEnvelope(item).valid).toBe(true));
    expect(snapshot.evidence[0]).toMatchObject({
      evidenceType: 'MARKET_OBSERVATION', unit: 'declared_per_asset', grain: 'multi_asset_quote_and_kline_snapshot',
    });
    expect(snapshot.evidence[1]).toMatchObject({
      evidenceType: 'NUMERIC', rawOrDerived: 'DERIVED', methodVersion: 'market-breadth-features.v1',
    });
    expect(snapshot.evidence[2]).toMatchObject({
      evidenceType: 'NUMERIC', unit: 'CNY_YI', grain: 'northbound_daily_flow',
    });
    expect(text).toContain('STRUCTURED_EVIDENCE_ENVELOPES');
    expect(text).toContain('MISSING_UNVERIFIED_FIELD_SEMANTICS');
  });
});
