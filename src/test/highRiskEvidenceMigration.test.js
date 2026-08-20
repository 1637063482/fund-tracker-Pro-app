// 高风险投资工具的原生 EvidenceEnvelope 迁移测试
import { describe, expect, it, vi } from 'vitest';

// ---
import { HANDLER_MAP } from '../utils/ai/tools/handlers';
import { validateEvidenceEnvelope } from '../utils/ai/evidence/normalize';
import { defineTools } from '../utils/ai/tools-definitions';

const response = payload => ({ ok: true, json: async () => payload });

describe('high-risk evidence migration', () => {
  it('describes batch and history tools as confirmed daily NAV sources', () => {
    const tools = defineTools({});
    const batchDescription = tools.find(tool => tool.function.name === 'get_batch_fund_data').function.description;
    const historyDescription = tools.find(tool => tool.function.name === 'get_fund_history_data').function.description;

    expect(batchDescription).toContain('确认日净值');
    expect(batchDescription).toContain('非盘中实时估值');
    expect(historyDescription).toContain('确认日净值');
    expect(historyDescription).toContain('最新确认日');
  });

  it('returns native structured evidence for realtime and batch fund snapshots', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-13T08:00:00.000Z'));
    const profile = code => ({ data: { fd_code: code, fd_name: `基金${code}`, fund_derived: { unit_nav: '1.2', end_date: '2026-08-12' } } });
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async url => response(profile(url.includes('000001') ? '000001' : '000002'))));
    try {
      const settings = { proxyMode: 'custom', customProxyUrl: 'https://proxy/?url={{url}}' };
      const realtime = await HANDLER_MAP.get('get_realtime_fund_data')({ args: { fundCode: '000001' }, settings });
      const batch = await HANDLER_MAP.get('get_batch_fund_data')({ args: { fundCodes: ['000001', '000002'] }, settings });

      expect(realtime.evidence[0]).toMatchObject({ contractState: 'STRUCTURED', status: 'READY' });
      expect(realtime.output).toContain('最新确认净值');
      expect(realtime.output).not.toContain('实时净值');
      expect(realtime.output).toContain('navDate=2026-08-12');
      expect(realtime.output).toContain('observedAt=2026-08-12T07:00:00.000Z');
      expect(realtime.output).toContain('effectiveAvailableAt=2026-08-13T08:00:00.000Z');
      expect(realtime.output).toContain('staleAfter=2026-08-16T07:00:00.000Z');
      expect(realtime.evidence[0]).toMatchObject({
        evidenceType: 'MARKET_OBSERVATION', observedAt: '2026-08-12T07:00:00.000Z',
        effectiveAvailableAt: expect.any(String), staleAfter: expect.any(String),
      });
      expect(batch.evidence).toHaveLength(2);
      batch.evidence.forEach(item => expect(item.contractState).toBe('STRUCTURED'));
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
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

  it('rejects an impossible confirmation date instead of marking the NAV READY', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({
      data: { fd_code: '000001', fd_name: '非法日期基金', fund_derived: { unit_nav: '1.2', end_date: '2026-02-30' } },
    })));
    try {
      const result = await HANDLER_MAP.get('get_realtime_fund_data')({
        args: { fundCode: '000001' },
        settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url={{url}}' },
      });

      expect(result.evidence[0]).toMatchObject({ status: 'DEGRADED', observedAt: null });
      expect(result.evidence[0].qualityFlags).toContain('MISSING_NAV_OBSERVED_AT');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('rotates single-fund NAV requests when the configured proxy fails', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-13T08:00:00.000Z'));
    const profile = {
      data: { fd_code: '000001', fd_name: '轮换基金', fund_derived: { unit_nav: '1.2', end_date: '2026-08-12' } },
    };
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 502, json: async () => null })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ contents: JSON.stringify(profile) }) });
    vi.stubGlobal('fetch', fetchSpy);
    try {
      const result = await HANDLER_MAP.get('get_realtime_fund_data')({
        args: { fundCode: '000001' },
        settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url={{url}}' },
      });

      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(fetchSpy.mock.calls[1][0]).toContain('api.allorigins.win');
      expect(result.evidence[0].status).toBe('READY');
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it('rotates batch NAV requests across proxies and timestamps each confirmed daily NAV', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-13T08:00:00.000Z'));
    const profile = {
      data: { fd_code: '000001', fd_name: '测试基金', fund_derived: { unit_nav: '1.2345', end_date: '2026-08-12' } },
    };
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 502, json: async () => null })
      .mockResolvedValueOnce(response({ contents: JSON.stringify(profile) }));
    vi.stubGlobal('fetch', fetchSpy);
    try {
      const result = await HANDLER_MAP.get('get_batch_fund_data')({
        args: { fundCodes: ['000001'] },
        settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url={{url}}' },
      });

      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(fetchSpy.mock.calls[1][0]).toContain('api.allorigins.win');
      expect(result.output).toContain('最新确认净值');
      expect(result.output).toContain('确认日: 2026-08-12');
      expect(result.evidence[0]).toMatchObject({
        status: 'READY',
        source: 'Danjuan fund profile',
        sourceUrl: 'https://danjuanfunds.com/djapi/fund/000001',
        evidenceType: 'MARKET_OBSERVATION',
        observedAt: '2026-08-12T07:00:00.000Z',
        effectiveAvailableAt: '2026-08-13T08:00:00.000Z',
        staleAfter: '2026-08-16T07:00:00.000Z',
        grain: 'fund_confirmed_daily_nav',
      });
      expect(validateEvidenceEnvelope(result.evidence[0])).toEqual({ valid: true, errors: [] });
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it('rotates NAV-history requests across proxies and dates the series by its latest confirmed NAV', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-13T08:00:00.000Z'));
    const history = {
      Data: {
        LSJZList: [
          { FSRQ: '2026-08-12', DWJZ: '1.2345' },
          { FSRQ: '2026-08-11', DWJZ: '1.2200' },
        ],
      },
    };
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 503, json: async () => null })
      .mockResolvedValueOnce(response({ contents: JSON.stringify(history) }));
    vi.stubGlobal('fetch', fetchSpy);
    try {
      const result = await HANDLER_MAP.get('get_fund_history_data')({
        args: { fundCode: '000001' },
        settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url={{url}}' },
      });

      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(fetchSpy.mock.calls[1][0]).toContain('api.allorigins.win');
      expect(result.output).toContain('来源：东方财富基金净值接口');
      expect(result.output).toContain('最新确认日：2026-08-12');
      expect(result.evidence[0]).toMatchObject({
        status: 'READY',
        source: 'Eastmoney fund NAV history',
        evidenceType: 'MARKET_OBSERVATION',
        observedAt: '2026-08-12T07:00:00.000Z',
        effectiveAvailableAt: '2026-08-13T08:00:00.000Z',
        staleAfter: '2026-08-16T07:00:00.000Z',
        grain: 'fund_confirmed_daily_nav_series',
        data: {
          fundCode: '000001',
          dates: ['2026-08-11', '2026-08-12'],
          navs: [1.22, 1.2345],
        },
      });
      expect(validateEvidenceEnvelope(result.evidence[0])).toEqual({ valid: true, errors: [] });
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it('marks old batch and history confirmed NAV evidence stale', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-13T08:00:00.000Z'));
    const oldProfile = {
      data: { fd_code: '000001', fd_name: '旧净值基金', fund_derived: { unit_nav: '1.2', end_date: '2026-07-31' } },
    };
    const oldHistory = { Data: { LSJZList: [{ FSRQ: '2026-07-31', DWJZ: '1.2' }] } };
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async url => (
      response(String(url).includes('danjuanfunds') ? oldProfile : oldHistory)
    )));
    try {
      const settings = { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url={{url}}' };
      const batch = await HANDLER_MAP.get('get_batch_fund_data')({ args: { fundCodes: ['000001'] }, settings });
      const history = await HANDLER_MAP.get('get_fund_history_data')({ args: { fundCode: '000001' }, settings });

      expect(batch.evidence[0]).toMatchObject({ status: 'STALE', reason: 'CONFIRMED_NAV_STALE' });
      expect(history.evidence[0]).toMatchObject({ status: 'STALE', reason: 'CONFIRMED_NAV_STALE' });
      expect(batch.output).toContain('数据已过期');
      expect(history.output).toContain('数据已过期');
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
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
      const date = new Date(Date.UTC(2026, 5, 1 + index)).toISOString().slice(0, 10);
      return [date, value, value + 1, value + 2, value - 1, 1000 + index];
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ data: { sh000001: { day: rows } } })));
    try {
      const result = await HANDLER_MAP.get('get_market_historical_intraday')({
        args: { code: 'sh000001', period: 'day', count: 40 }, settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy/?url={{url}}' },
      });
      expect(result.evidence.map(item => item.status)).toEqual(['STALE', 'STALE', 'DISABLED']);
      expect(result.evidence[1]).toMatchObject({ rawOrDerived: 'DERIVED', methodVersion: 'technical-indicators.v2' });
      result.evidence.forEach(item => expect(validateEvidenceEnvelope(item).valid).toBe(true));
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
