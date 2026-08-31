// 非基金市场工具的代理轮换与时效证据合同测试
import { afterEach, describe, expect, it, vi } from 'vitest';

// ---
import { bindAnswerContractEvidence } from '../utils/ai/answer-contract';
import { validateEvidenceEnvelope } from '../utils/ai/evidence/normalize';
import { HANDLER_MAP } from '../utils/ai/tools/handlers';
import { ToolResultChannel } from '../utils/ai/tools/channel';
import { ToolRegistry } from '../utils/ai/tools/registry';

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
    const quoteEvidence = result.evidence.find(item => item.grain === 'index_quote');
    const valuationEvidence = result.evidence.find(item => item.grain === 'index_valuation');
    expect(quoteEvidence).toMatchObject({
      status: 'READY', observedAt: '2026-08-13T07:59:00.000Z',
      staleAfter: '2026-08-14T01:45:00.000Z', reason: null,
    });
    expect(valuationEvidence).toMatchObject({
      status: 'DEGRADED', observedAt: null,
      staleAfter: null, reason: 'MISSING_VALUATION_OBSERVED_AT',
    });
    expect(valuationEvidence.requiredFor || []).not.toContain('MARKET_PERMISSION');
    result.evidence.forEach(item => expect(validateEvidenceEnvelope(item)).toEqual({ valid: true, errors: [] }));
  });

  it('binds index quote and valuation claims to each index and keeps missing valuation time non-ready', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-22T08:00:00.000Z'));
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce(allOriginsJsonResponse({
        data: { items: [
          { index_code: '000300', pe: 12, pe_percentile: 0.3, eva_type: 'low' },
          { index_code: '000016', pe: 10, pe_percentile: 0.2, eva_type: 'mid', as_of: '2026-08-21' },
        ] },
      }))
      .mockResolvedValueOnce(allOriginsTextResponse([
        tencentQuoteLine({ variable: 'sh000300', name: '沪深300', code: '000300', timestamp: '20260821155900' }),
        tencentQuoteLine({ variable: 'sh000016', name: '上证50', code: '000016', price: '2800', previousClose: '2790', timestamp: '20260821155900' }),
      ].join('')));
    vi.stubGlobal('fetch', fetchSpy);

    try {
      const toolResult = await HANDLER_MAP.get('get_index_valuation')({
        args: { codes: '000300,000016' }, settings: { proxyMode: 'allorigins' },
      });
      const bound = bindAnswerContractEvidence({
        content: '指数估值正文。',
        claims: [
          {
            id: 'claim-quote-300',
            text: '沪深 300 点位可确认。',
            kind: 'FACT',
            evidenceRefs: [{
              callId: 'valuation-call', domain: 'market', status: 'DEGRADED',
              entityRefs: ['000300'], fieldRefs: ['price'],
            }],
          },
          {
            id: 'claim-quote-50',
            text: '上证 50 点位可确认。',
            kind: 'FACT',
            evidenceRefs: [{
              callId: 'valuation-call', domain: 'market', status: 'DEGRADED',
              entityRefs: ['000016'], fieldRefs: ['price'],
            }],
          },
          {
            id: 'claim-valuation-300',
            text: '沪深 300 PE 已取得但缺少观测时间。',
            kind: 'FACT',
            evidenceRefs: [{
              callId: 'valuation-call', domain: 'market', status: 'READY',
              entityRefs: ['000300'], fieldRefs: ['peTtm'],
            }],
          },
          {
            id: 'claim-unknown-index',
            text: '未请求指数不可确认。',
            kind: 'FACT',
            evidenceRefs: [{
              callId: 'valuation-call', domain: 'market', status: 'READY',
              entityRefs: ['999999'], fieldRefs: ['price'],
              reason: 'MODEL_CLAIM_REASON',
            }],
          },
        ],
        proposedActions: [],
      }, new Map([['valuation-call', {
        callIdentity: 'valuation-call',
        toolName: 'get_index_valuation',
        status: 'DEGRADED',
        evidence: toolResult.evidence,
      }]]));

      expect(bound.claims).toEqual(expect.arrayContaining([
        expect.objectContaining({
          id: 'claim-quote-300', supportStatus: 'SUPPORTED',
          evidenceRefs: [expect.objectContaining({ status: 'READY' })],
        }),
        expect.objectContaining({
          id: 'claim-quote-50', supportStatus: 'SUPPORTED',
          evidenceRefs: [expect.objectContaining({ status: 'READY' })],
        }),
        expect.objectContaining({
          id: 'claim-valuation-300', supportStatus: 'UNSUPPORTED',
          evidenceRefs: [expect.objectContaining({ status: 'DEGRADED', reason: 'MISSING_VALUATION_OBSERVED_AT' })],
        }),
        expect.objectContaining({
          id: 'claim-unknown-index', supportStatus: 'UNSUPPORTED',
          evidenceRefs: [expect.objectContaining({ status: 'MISSING', reason: 'EVIDENCE_SCOPE_NOT_FOUND' })],
        }),
      ]));
    } finally {
      vi.useRealTimers();
    }
  });

  it('binds reliable fund rows in a degraded batch call by fund and field', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-21T08:00:00.000Z'));
    const completeProfile = {
      data: {
        fd_code: '000001',
        fd_name: '基金甲',
        fund_derived: { unit_nav: '1.2', end_date: '2026-08-20' },
      },
    };
    const fetchSpy = vi.fn().mockImplementation(async url => {
      const request = String(url);
      if (request.includes('000001')) return allOriginsJsonResponse(completeProfile);
      return allOriginsJsonResponse({});
    });
    vi.stubGlobal('fetch', fetchSpy);

    try {
      const toolResult = await HANDLER_MAP.get('get_batch_fund_data')({
        args: { fundCodes: ['000001', '000002'] }, settings: { proxyMode: 'allorigins' },
      });
      const bound = bindAnswerContractEvidence({
        content: '批量基金正文。',
        claims: [
          {
            id: 'claim-fund-a-nav',
            text: '基金甲净值可确认。',
            kind: 'FACT',
            evidenceRefs: [{
              callId: 'batch-fund-call', domain: 'fund', status: 'DEGRADED',
              entityRefs: ['000001'], fieldRefs: ['unitNav'],
            }],
          },
          {
            id: 'claim-fund-b-nav',
            text: '基金乙净值不可确认。',
            kind: 'FACT',
            evidenceRefs: [{
              callId: 'batch-fund-call', domain: 'fund', status: 'READY',
              entityRefs: ['000002'], fieldRefs: ['unitNav'],
            }],
          },
          {
            id: 'claim-fund-whole-call',
            text: '批量调用整体降级。',
            kind: 'FACT',
            evidenceRefs: [{ callId: 'batch-fund-call', domain: 'fund', status: 'READY' }],
          },
        ],
        proposedActions: [],
      }, new Map([['batch-fund-call', {
        callIdentity: 'batch-fund-call',
        toolName: 'get_batch_fund_data',
        status: 'DEGRADED',
        evidence: toolResult.evidence,
      }]]));

      expect(bound.claims).toEqual(expect.arrayContaining([
        expect.objectContaining({
          id: 'claim-fund-a-nav', supportStatus: 'SUPPORTED',
          evidenceRefs: [expect.objectContaining({ status: 'READY' })],
        }),
        expect.objectContaining({
          id: 'claim-fund-b-nav', supportStatus: 'UNSUPPORTED',
          evidenceRefs: [expect.objectContaining({ status: 'MISSING' })],
        }),
        expect.objectContaining({
          id: 'claim-fund-whole-call', supportStatus: 'UNSUPPORTED',
          evidenceRefs: [expect.objectContaining({ status: 'DEGRADED' })],
        }),
      ]));
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the latest Friday index close READY during the weekend', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-22T12:00:00.000Z'));
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(allOriginsJsonResponse({
        data: { items: [{ index_code: '000300', pe: 12, pe_percentile: 0.3, eva_type: 'low' }] },
      }))
      .mockResolvedValueOnce(allOriginsTextResponse(tencentQuoteLine({ timestamp: '20260821161451' }))));

    const result = await HANDLER_MAP.get('get_index_valuation')({
      args: { codes: '000300' }, settings: { proxyMode: 'allorigins' },
    });

    expect(result.evidence.find(item => item.grain === 'index_quote')).toMatchObject({
      status: 'READY',
      observedAt: '2026-08-21T08:14:51.000Z',
      staleAfter: '2026-08-24T01:45:00.000Z',
      reason: null,
    });
  });

  it('promotes valuation evidence only when the source supplies an as-of date', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-22T08:00:00.000Z'));
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce(allOriginsJsonResponse({
        data: { items: [{ index_code: '000300', pe: 12, pe_percentile: 0.3, eva_type: 'low', as_of: '2026-08-21' }] },
      }))
      .mockResolvedValueOnce(allOriginsTextResponse(tencentQuoteLine({ timestamp: '20260822155900' })));
    vi.stubGlobal('fetch', fetchSpy);

    const result = await HANDLER_MAP.get('get_index_valuation')({
      args: { codes: '000300' }, settings: { proxyMode: 'allorigins' },
    });

    expect(result.evidence.find(item => item.grain === 'index_valuation')).toMatchObject({
      status: 'READY', observedAt: '2026-08-21T07:00:00.000Z', reason: null,
    });
  });

  it('uses Danjuan epoch-millisecond ts as the valuation observation time', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-28T08:00:00.000Z'));
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce(allOriginsJsonResponse({
        data: { items: [{
          index_code: '000300', pe: 12, pe_percentile: 0.3, eva_type: 'low', ts: 1787846400000,
        }] },
      }))
      .mockResolvedValueOnce(allOriginsTextResponse(tencentQuoteLine({ timestamp: '20260828155900' })));
    vi.stubGlobal('fetch', fetchSpy);

    const result = await HANDLER_MAP.get('get_index_valuation')({
      args: { codes: '000300' }, settings: { proxyMode: 'allorigins' },
    });

    expect(result.evidence.find(item => item.grain === 'index_valuation')).toMatchObject({
      status: 'READY', observedAt: '2026-08-27T16:00:00.000Z', reason: null,
    });
  });

  it('falls back to Eastmoney basic fund information for a Danjuan-only miss', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-22T08:00:00.000Z'));
    const eastmoneyProfile = {
      Datas: {
        FCODE: '007362', SHORTNAME: '易方达中短期美元债(QDII)A美元现汇', FTYPE: 'QDII-纯债',
        RISKLEVEL: '3', DWJZ: '0.1730', FSRQ: '2026-08-20', SOURCERATE: '0.50%',
      }, Success: true, ErrCode: 0,
    };
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 403 })
      .mockResolvedValueOnce({ ok: false, status: 403 })
      .mockResolvedValueOnce({ ok: false, status: 403 })
      .mockResolvedValueOnce({ ok: false, status: 403 })
      .mockResolvedValueOnce({ ok: true, json: async () => eastmoneyProfile });
    vi.stubGlobal('fetch', fetchSpy);

    const result = await HANDLER_MAP.get('get_batch_fund_data')({
      args: { fundCodes: ['007362'] },
      settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url={{url}}' },
    });

    expect(result.evidence[0]).toMatchObject({
      status: 'READY', source: 'Eastmoney fund profile', sourceUrl: expect.stringContaining('FundMNNBasicInformation'),
      data: { fundCode: '007362', unitNav: 0.173, navDate: '2026-08-20' },
    });
    expect(result.output).toContain('007362');
  });

  it('falls back only to a positive confirmed NAV and keeps two invalid sources MISSING', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-22T08:00:00.000Z'));
    const incompleteDanjuan = {
      data: { fd_code: '000001', fd_name: 'Incomplete', fund_derived: { unit_nav: null, end_date: null } },
    };
    const completeDanjuan = {
      data: { fd_code: '000002', fd_name: 'Complete', fund_derived: { unit_nav: '1.2', end_date: '2026-08-20' } },
    };
    const zeroDanjuan = {
      data: { fd_code: '000003', fd_name: 'Zero', fund_derived: { unit_nav: 0, end_date: '2026-08-20' } },
    };
    const eastmoneyProfiles = {
      '000001': {
        Datas: {
          FCODE: '000001', SHORTNAME: 'Eastmoney invalid fallback', FTYPE: 'Mixed',
          RISKLEVEL: '3', DWJZ: '0', FSRQ: '2026-08-20',
        },
        Success: true, ErrCode: 0,
      },
      '000003': {
        Datas: {
          FCODE: '000003', SHORTNAME: 'Eastmoney positive fallback', FTYPE: 'Mixed',
          RISKLEVEL: '3', DWJZ: '0.1730', FSRQ: '2026-08-20',
        },
        Success: true, ErrCode: 0,
      },
    };
    const fetchSpy = vi.fn().mockImplementation(async url => {
      const request = String(url);
      const code = ['000001', '000002', '000003'].find(item => request.includes(item));
      const payload = request.includes('FundMNNBasicInformation')
        ? eastmoneyProfiles[code]
        : ({ '000001': incompleteDanjuan, '000002': completeDanjuan, '000003': zeroDanjuan }[code]);
      return allOriginsJsonResponse(payload);
    });
    vi.stubGlobal('fetch', fetchSpy);

    try {
      const settings = { proxyMode: 'allorigins' };
      const fallback = await HANDLER_MAP.get('get_batch_fund_data')({
        args: { fundCodes: ['000001'] }, settings,
      });

      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(fallback.evidence[0]).toMatchObject({
        status: 'MISSING', reason: 'SOURCE_NO_COVERAGE',
        source: 'Danjuan + Eastmoney fund profile',
        sourceUrl: expect.stringContaining('FundMNNBasicInformation'),
        data: { fundCode: '000001' },
      });
      expect(fallback.output).toContain('000001');

      const complete = await HANDLER_MAP.get('get_batch_fund_data')({
        args: { fundCodes: ['000002'] }, settings,
      });
      expect(fetchSpy).toHaveBeenCalledTimes(3);
      expect(complete.evidence[0]).toMatchObject({
        status: 'READY', source: 'Danjuan fund profile',
        data: { fundCode: '000002', unitNav: 1.2, navDate: '2026-08-20' },
      });

      const zero = await HANDLER_MAP.get('get_batch_fund_data')({
        args: { fundCodes: ['000003'] }, settings,
      });
      expect(fetchSpy).toHaveBeenCalledTimes(5);
      expect(zero.evidence[0]).toMatchObject({
        status: 'READY', source: 'Eastmoney fund profile',
        data: { fundCode: '000003', unitNav: 0.173, navDate: '2026-08-20' },
      });
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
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
    expect(result.evidence).toHaveLength(2);
    expect(result.evidence).toEqual(expect.arrayContaining([
      expect.objectContaining({ status: 'DEGRADED', observedAt: null, publishedAt: null, reason: 'MISSING_SOURCE_PUBLICATION_TIME' }),
    ]));
    result.evidence.forEach(item => expect(item.requiredFor || []).not.toContain('MARKET_PERMISSION'));
    expect(result.evidence.some(item => item.grain === 'macro_dataset')).toBe(false);
  });

  it('marks CPI and PMI READY only when each source exposes publication time', async () => {
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce(allOriginsJsonResponse({ result: { data: [{ NATIONAL_SAME: 1.8, REPORT_DATE: '2026-07-01', PUBLISH_DATE: '2026-08-09 09:30:00' }] } }))
      .mockResolvedValueOnce(allOriginsJsonResponse({ result: { data: [{ PMI: 50.2, REPORT_DATE: '2026-07-01', PUBLISH_DATE: '2026-08-01T09:30:00+08:00' }] } }));
    vi.stubGlobal('fetch', fetchSpy);

    const result = await HANDLER_MAP.get('get_macro_data')({
      args: {}, settings: { proxyMode: 'allorigins' },
    });

    expect(result.evidence).toEqual(expect.arrayContaining([
      expect.objectContaining({ status: 'READY', qualityFlags: [], data: expect.objectContaining({ indicator: 'CPI', publishedAt: '2026-08-09T01:30:00.000Z' }) }),
      expect.objectContaining({ status: 'READY', qualityFlags: [], data: expect.objectContaining({ indicator: 'PMI', publishedAt: '2026-08-01T01:30:00.000Z' }) }),
    ]));
    expect(result.evidence.some(item => item.grain === 'macro_dataset')).toBe(false);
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
      effectiveAvailableAt: '2026-08-13T08:00:00.000Z',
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

  it('parses Tencent FX field 5 and AU9999 formatted field 30 as READY observations', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-22T03:00:00.000Z'));
    const fxFields = Array(31).fill('');
    fxFields[1] = '美元人民币';
    fxFields[2] = 'USDCNY';
    fxFields[3] = '7.1800';
    fxFields[4] = '7.1700';
    fxFields[5] = '20260822105958';
    const goldFields = Array(31).fill('');
    goldFields[1] = '黄金9999';
    goldFields[2] = 'AU9999';
    goldFields[3] = '800.00';
    goldFields[4] = '799.00';
    goldFields[30] = '2026-08-22 10:59:43';
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce(allOriginsTextResponse(`v_fxUSDCNY="${fxFields.join('~')}";v_spAU9999="${goldFields.join('~')}";`))
      .mockResolvedValueOnce(allOriginsTextResponse(''));
    vi.stubGlobal('fetch', fetchSpy);

    const result = await HANDLER_MAP.get('get_cross_asset_data')({
      args: {}, settings: { proxyMode: 'allorigins' },
    });

    expect(result.evidence).toEqual(expect.arrayContaining([
      expect.objectContaining({
        status: 'READY', unit: 'CNY_PER_USD', observedAt: '2026-08-22T02:59:58.000Z',
      }),
      expect.objectContaining({
        status: 'READY', unit: 'CNY_PER_GRAM', observedAt: '2026-08-22T02:59:43.000Z',
      }),
    ]));
    result.evidence.forEach(item => expect(item.requiredFor || []).not.toContain('MARKET_PERMISSION'));
  });

  it('does not mark a cross-asset quote READY when its numeric field is polluted', async () => {
    const pollutedFxQuote = tencentQuoteLine({
      variable: 'fxUSDCNY', name: '美元人民币', code: 'USDCNY',
      price: '7.18x', previousClose: '7.17',
    });
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce(allOriginsTextResponse(pollutedFxQuote))
      .mockResolvedValueOnce(allOriginsTextResponse(''));
    vi.stubGlobal('fetch', fetchSpy);

    const result = await HANDLER_MAP.get('get_cross_asset_data')({
      args: {}, settings: {},
    });

    expect(result.evidence).toHaveLength(1);
    expect(result.evidence[0]).toMatchObject({ status: 'MISSING', reason: 'MISSING_CROSS_ASSET_QUOTES' });
    expect(result.output).not.toContain('7.1800');
  });

  it('keeps the latest Friday cross-asset close READY during the weekend', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-22T12:00:00.000Z'));
    const quote = tencentQuoteLine({
      variable: 'fxUSDCNY', name: 'USD/CNY', code: 'USDCNY',
      timestamp: '20260821161451',
    });
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(allOriginsTextResponse(quote))
      .mockResolvedValueOnce(allOriginsTextResponse('')));

    const result = await HANDLER_MAP.get('get_cross_asset_data')({ args: {}, settings: {} });

    expect(result.evidence[0]).toMatchObject({
      status: 'READY',
      observedAt: '2026-08-21T08:14:51.000Z',
      staleAfter: '2026-08-24T01:45:00.000Z',
      reason: null,
      data: { tradingCalendar: 'FX_24X5' },
    });
  });

  it('marks a timestamped cross-asset quote stale at the exact freshness boundary', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-13T08:14:00.000Z'));
    const quote = tencentQuoteLine({
      variable: 'fxUSDCNY', name: 'USD/CNY', code: 'USDCNY',
      timestamp: '20260813155900',
    });
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(allOriginsTextResponse(quote))
      .mockResolvedValueOnce(allOriginsTextResponse('')));

    try {
      const result = await HANDLER_MAP.get('get_cross_asset_data')({ args: {}, settings: {} });

      expect(result.evidence[0]).toMatchObject({ status: 'STALE', reason: 'QUOTE_STALE' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps a cross-asset level safe when its previous close is unavailable', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-13T08:00:00.000Z'));
    const quote = tencentQuoteLine({
      variable: 'fxUSDCNY', name: '美元人民币', code: 'USDCNY',
      price: '7.18', previousClose: '7.17x', timestamp: '20260813155900',
    });
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(allOriginsTextResponse(quote))
      .mockResolvedValueOnce(allOriginsTextResponse('')));

    const result = await HANDLER_MAP.get('get_cross_asset_data')({
      args: {}, settings: {},
    });

    expect(result.output).toContain('美元人民币: 7.1800');
    expect(result.output).toContain('MISSING');
    expect(result.evidence[0]).toMatchObject({
      status: 'DEGRADED', reason: 'MISSING_PREVIOUS_CLOSE', requiredFor: ['OPTIONAL_CONTEXT'],
    });
    expect(result.evidence[0].data.changePct).toBeNull();
  });

  it('uses Tencent FX change fields instead of the zero placeholder previous-close field', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-26T11:05:00.000Z'));
    const fxFields = Array(13).fill('');
    fxFields[1] = '美元人民币';
    fxFields[2] = 'USDCNY';
    fxFields[3] = '6.7205';
    fxFields[4] = '0';
    fxFields[5] = '20260826190139';
    fxFields[11] = '0.0002';
    fxFields[12] = '0.00';
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(allOriginsTextResponse(`v_fxUSDCNY="${fxFields.join('~')}";`))
      .mockResolvedValueOnce(allOriginsTextResponse('')));

    const result = await HANDLER_MAP.get('get_cross_asset_data')({
      args: {}, settings: { proxyMode: 'allorigins' },
    });

    expect(result.output).toContain('美元人民币: 6.7205 (0.00%)');
    expect(result.evidence[0]).toMatchObject({
      status: 'READY',
      reason: null,
      observedAt: '2026-08-26T11:01:39.000Z',
      data: { changePct: 0, previousClose: 6.7203 },
    });
    expect(result.evidence[0].qualityFlags).toEqual([]);
  });

  it('derives Sina futures observedAt from its HHmmss and trading-date fields', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-26T07:05:00.000Z'));
    const futuresFields = Array(18).fill('');
    futuresFields[0] = '沪铜连续';
    futuresFields[1] = '150000';
    futuresFields[5] = '108750.000';
    futuresFields[6] = '108740.000';
    futuresFields[7] = '108760.000';
    futuresFields[8] = '108750.000';
    futuresFields[10] = '108160.000';
    futuresFields[17] = '2026-08-26';
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(allOriginsTextResponse('v_fxUSDCNY="";'))
      .mockResolvedValueOnce(allOriginsTextResponse(`var hq_str_nf_CU0="${futuresFields.join(',')}";`)));

    const result = await HANDLER_MAP.get('get_cross_asset_data')({
      args: {}, settings: { proxyMode: 'allorigins' },
    });

    expect(result.evidence[0]).toMatchObject({
      status: 'READY',
      reason: null,
      observedAt: '2026-08-26T07:00:00.000Z',
      data: {
        value: 108750,
        previousClose: 108160,
        changePct: (108750 - 108160) / 108160 * 100,
      },
    });
    expect(result.evidence[0].qualityFlags).toEqual([]);
  });

  it('does not render polluted index valuation fields as numeric evidence', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(allOriginsJsonResponse({
        data: { items: [{ index_code: '000300', pe: '12x', pe_percentile: '0.3x', eva_type: 'low' }] },
      }))
      .mockResolvedValueOnce(allOriginsTextResponse(tencentQuoteLine({ price: '4000x' }))));

    const result = await HANDLER_MAP.get('get_index_valuation')({
      args: { codes: '000300' },
      settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url={{url}}' },
    });

    expect(result.output).not.toContain('PE(TTM): 12.00');
    expect(result.output).not.toContain('现价: 4000.00');
    const quoteEvidence = result.evidence.find(item => item.grain === 'index_quote');
    const valuationEvidence = result.evidence.find(item => item.grain === 'index_valuation');
    expect(quoteEvidence.data).toMatchObject({ price: null });
    expect(valuationEvidence.data).toMatchObject({ peTtm: null, pePercentilePct: null });
  });

  it('renders polluted CPI and PMI source fields as explicit missing values', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(allOriginsJsonResponse({
        result: { data: [{ NATIONAL_SAME: '1.8x', REPORT_DATE: '2026-07-01' }] },
      }))
      .mockResolvedValueOnce(allOriginsJsonResponse({
        result: { data: [{ PMI: '50.2x', REPORT_DATE: '2026-07-01' }] },
      })));

    const result = await HANDLER_MAP.get('get_macro_data')({
      args: {}, settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url={{url}}' },
    });

    expect(result.output).toContain('CPI同比: MISSING');
    expect(result.output).toContain('制造业PMI: MISSING');
    expect(result.output).not.toContain('1.8x');
    expect(result.output).not.toContain('50.2x');
  });

  it('requires the fixed ChinaBond Worker instead of falling back to bond-index returns', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const result = await HANDLER_MAP.get('get_bond_market_data')({ args: {}, settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url={{url}}' } });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result.output).toContain('未使用债券指数涨跌幅替代信用利差');
    expect(result.evidence[0]).toMatchObject({ status: 'ERROR', reason: 'BOND_CREDIT_SPREAD_WORKER_NOT_CONFIGURED' });
    expect(validateEvidenceEnvelope(result.evidence[0])).toEqual({ valid: true, errors: [] });
  });

  it('uses the registry recovery contract with one same-source retry and one equivalent proxy fallback', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-13T08:00:00.000Z'));
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 502 })
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockResolvedValueOnce(allOriginsJsonResponse({
        data: {
          sz000300: {
            day: [['2026-08-13', '3990', '4000', '4010', '3980', '100']],
          },
        },
      }));
    vi.stubGlobal('fetch', fetchSpy);

    const settings = {
      proxyMode: 'custom',
      customProxyUrl: 'https://proxy.example/?url={{url}}',
    };
    const registry = new ToolRegistry(settings, { provider: 'openai', useWebSearch: false });
    const channel = new ToolResultChannel();
    await registry.executeOne(
      'get_market_historical_intraday',
      { code: '000300', period: 'day', count: 1 },
      'call-recovery',
      { settings, signal: new AbortController().signal },
      channel,
    );

    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect(channel.getRecord('call-recovery')).toMatchObject({
      status: 'DEGRADED',
      recovery: {
        source: 'allorigins-json', recovered: true, fallbackUsed: true, attemptCount: 3,
      },
    });
    expect(channel.getRecord('call-recovery').recovery.attempts.map(attempt => attempt.source))
      .toEqual(['custom-proxy', 'custom-proxy', 'allorigins-json']);
  });
});
