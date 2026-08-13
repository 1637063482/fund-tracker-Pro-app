// 高风险投资工具的原生 EvidenceEnvelope 迁移测试
import { describe, expect, it, vi } from 'vitest';

// ---
import { HANDLER_MAP } from '../utils/ai/tools/handlers';
import { validateEvidenceEnvelope } from '../utils/ai/evidence/normalize';

const response = payload => ({ ok: true, json: async () => payload });

describe('high-risk evidence migration', () => {
  it('returns native structured evidence for realtime and batch fund snapshots', async () => {
    const profile = code => ({ data: { fd_code: code, fd_name: `基金${code}`, fund_derived: { unit_nav: '1.2', end_date: '2026-08-12' } } });
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async url => response(profile(url.includes('000001') ? '000001' : '000002'))));
    try {
      const settings = { proxyMode: 'custom', customProxyUrl: 'https://proxy/?url={{url}}' };
      const realtime = await HANDLER_MAP.get('get_realtime_fund_data')({ args: { fundCode: '000001' }, settings });
      const batch = await HANDLER_MAP.get('get_batch_fund_data')({ args: { fundCodes: ['000001', '000002'] }, settings });

      expect(realtime.evidence[0]).toMatchObject({ contractState: 'STRUCTURED', status: 'READY' });
      expect(realtime.output).toContain('最新确认净值');
      expect(realtime.output).not.toContain('实时净值');
      expect(realtime.evidence[0]).toMatchObject({
        evidenceType: 'MARKET_OBSERVATION', observedAt: '2026-08-12T07:00:00.000Z',
        effectiveAvailableAt: expect.any(String), staleAfter: expect.any(String),
      });
      expect(batch.evidence).toHaveLength(2);
      batch.evidence.forEach(item => expect(item.contractState).toBe('STRUCTURED'));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('marks an old confirmed NAV stale instead of presenting it as current', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({
      data: { fd_code: '000001', fd_name: '旧净值基金', fund_derived: { unit_nav: '1.2', end_date: '2020-01-02' } },
    })));
    try {
      const result = await HANDLER_MAP.get('get_realtime_fund_data')({
        args: { fundCode: '000001' },
        settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy/?url={{url}}' },
      });
      expect(result.evidence[0].status).toBe('STALE');
      expect(result.output).toContain('确认日');
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('returns native structured risk evidence for missing benchmark metadata', async () => {
    const result = await HANDLER_MAP.get('get_fund_risk_metrics')({
      args: { fundCode: '000001' }, portfolioStats: { computedFundsWithMetrics: [] }, settings: {},
    });

    expect(result.evidence).toHaveLength(1);
    expect(result.evidence[0]).toMatchObject({ status: 'MISSING', contractState: 'STRUCTURED' });
    expect(validateEvidenceEnvelope(result.evidence[0])).toEqual({ valid: true, errors: [] });
  });

  it('separates raw K-line, derived indicators and disabled POC/VA evidence', async () => {
    const rows = Array.from({ length: 40 }, (_, index) => {
      const value = 100 + index;
      return [`2026-07-${String(index + 1).padStart(2, '0')}`, value, value + 1, value + 2, value - 1, 1000 + index];
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ data: { sh000001: { day: rows } } })));
    try {
      const result = await HANDLER_MAP.get('get_market_historical_intraday')({
        args: { code: 'sh000001', period: 'day', count: 40 }, settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy/?url={{url}}' },
      });
      expect(result.evidence.map(item => item.status)).toEqual(['READY', 'READY', 'DISABLED']);
      expect(result.evidence[1]).toMatchObject({ rawOrDerived: 'DERIVED', methodVersion: 'technical-indicators.v2' });
      result.evidence.forEach(item => expect(validateEvidenceEnvelope(item).valid).toBe(true));
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
