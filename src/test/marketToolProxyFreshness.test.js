// 非基金市场工具的代理轮换与时效证据合同测试
import { afterEach, describe, expect, it, vi } from 'vitest';

// ---
import { validateEvidenceEnvelope } from '../utils/ai/evidence/normalize';
import { HANDLER_MAP } from '../utils/ai/tools/handlers';

const allOriginsJsonResponse = payload => ({
  ok: true,
  json: async () => ({ contents: JSON.stringify(payload) }),
});

const allOriginsTextResponse = text => ({
  ok: true,
  text: async () => JSON.stringify({ contents: text }),
});

const tencentQuoteLine = ({ variable = 'sh000300', name = '沪深300', code = '000300', price = '4000', previousClose = '3990', timestamp = '20260813155900' } = {}) => {
  const fields = Array(31).fill('');
  fields[1] = name;
  fields[2] = code;
  fields[3] = price;
  fields[4] = previousClose;
  fields[30] = timestamp;
  return `v_${variable}="${fields.join('~')}";`;
};

describe('PortfolioChat non-fund market tool transport and freshness', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('rotates both index sources and preserves missing valuation observation time as DEGRADED', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-13T08:00:00.000Z'));
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 502 })
      .mockResolvedValueOnce(allOriginsJsonResponse({
        data: { items: [{ index_code: '000300', pe: 12, pe_percentile: 0.3, eva_type: 'low' }] },
      }))
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockResolvedValueOnce(allOriginsTextResponse(tencentQuoteLine()));
    vi.stubGlobal('fetch', fetchSpy);

    const result = await HANDLER_MAP.get('get_index_valuation')({
      args: { codes: '000300' },
      settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url={{url}}' },
    });

    expect(fetchSpy).toHaveBeenCalledTimes(4);
    expect(fetchSpy.mock.calls[1][0]).toContain('api.allorigins.win');
    expect(fetchSpy.mock.calls[3][0]).toContain('api.allorigins.win');
    expect(result.output).toContain('现价: 4000.00');
    expect(result.output).toContain('PE(TTM): 12.00');
    expect(result.evidence[0]).toMatchObject({
      status: 'DEGRADED',
      observedAt: '2026-08-13T07:59:00.000Z',
      staleAfter: '2026-08-13T08:14:00.000Z',
      reason: 'MISSING_VALUATION_OBSERVED_AT',
    });
    expect(validateEvidenceEnvelope(result.evidence[0])).toEqual({ valid: true, errors: [] });
  });

  it('rotates CPI and PMI requests while keeping unknown publication time DEGRADED', async () => {
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 502 })
      .mockResolvedValueOnce(allOriginsJsonResponse({ result: { data: [{ NATIONAL_SAME: 1.8, REPORT_DATE: '2026-07-01' }] } }))
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockResolvedValueOnce(allOriginsJsonResponse({ result: { data: [{ PMI: 50.2, REPORT_DATE: '2026-07-01' }] } }));
    vi.stubGlobal('fetch', fetchSpy);

    const result = await HANDLER_MAP.get('get_macro_data')({
      args: {},
      settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url={{url}}' },
    });

    expect(fetchSpy).toHaveBeenCalledTimes(4);
    expect(result.output).toContain('CPI同比: 1.8');
    expect(result.output).toContain('制造业PMI: 50.2');
    expect(result.evidence[0]).toMatchObject({
      status: 'DEGRADED',
      observedAt: '2026-07-01T00:00:00.000Z',
      reason: 'MISSING_SOURCE_PUBLICATION_TIME_AND_NATIVE_FIELD_RECORDS',
    });
    expect(result.evidence[0].staleAfter).toBeTruthy();
  });

  it('rotates cross-asset sources and separates timestamped quotes from undated futures', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-13T08:00:00.000Z'));
    const fxQuote = tencentQuoteLine({
      variable: 'fxUSDCNY', name: '美元人民币', code: 'USDCNY',
      price: '7.1800', previousClose: '7.1700',
    });
    const futuresQuote = 'var hq_str_nf_CU0="沪铜连续,,,,,80000,79000";';
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 502 })
      .mockResolvedValueOnce(allOriginsTextResponse(fxQuote))
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockResolvedValueOnce(allOriginsTextResponse(futuresQuote));
    vi.stubGlobal('fetch', fetchSpy);

    const result = await HANDLER_MAP.get('get_cross_asset_data')({
      args: {},
      settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url={{url}}' },
    });

    expect(fetchSpy).toHaveBeenCalledTimes(4);
    expect(fetchSpy.mock.calls[1][0]).toContain('api.allorigins.win');
    expect(fetchSpy.mock.calls[3][0]).toContain('api.allorigins.win');
    expect(result.evidence).toHaveLength(2);
    expect(result.evidence[0]).toMatchObject({
      status: 'READY',
      observedAt: '2026-08-13T07:59:00.000Z',
      staleAfter: '2026-08-13T08:14:00.000Z',
      reason: null,
      unit: 'CNY_PER_USD',
    });
    expect(result.evidence[1]).toMatchObject({
      status: 'DEGRADED',
      observedAt: null,
      staleAfter: null,
      reason: 'MISSING_SOURCE_OBSERVED_AT',
      unit: 'CNY_PER_TONNE',
    });
    result.evidence.forEach(item => {
      expect(validateEvidenceEnvelope(item)).toEqual({ valid: true, errors: [] });
    });
  });

  it('rotates bond quotes and does not claim a missing quote timestamp when one exists', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-13T08:00:00.000Z'));
    const bondQuotes = [
      tencentQuoteLine({ variable: 'sh000012', name: '国债指数', code: '000012', price: '100.05', previousClose: '100.00' }),
      tencentQuoteLine({ variable: 'sh000013', name: '企债指数', code: '000013', price: '100.20', previousClose: '100.00' }),
    ].join('');
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 502 })
      .mockResolvedValueOnce(allOriginsTextResponse(bondQuotes));
    vi.stubGlobal('fetch', fetchSpy);

    const result = await HANDLER_MAP.get('get_bond_market_data')({
      args: {},
      settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url={{url}}' },
    });

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy.mock.calls[1][0]).toContain('api.allorigins.win');
    expect(result.output).toContain('国债指数(000012): +0.05%');
    expect(result.evidence[0]).toMatchObject({
      status: 'DEGRADED',
      observedAt: '2026-08-13T07:59:00.000Z',
      staleAfter: '2026-08-13T08:14:00.000Z',
      reason: 'CREDIT_SPREAD_DISABLED',
    });
    expect(validateEvidenceEnvelope(result.evidence[0])).toEqual({ valid: true, errors: [] });
  });
});
