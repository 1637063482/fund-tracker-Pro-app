// Unit C：搜索、派生、跨资产、债市、宏观与微观结构工具的源级证据合同测试
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ---
import { defineTools } from '../utils/ai/tools-definitions';
import { validateEvidenceEnvelope } from '../utils/ai/evidence/normalize';
import { HANDLER_MAP } from '../utils/ai/tools/handlers';

const allOriginsTextResponse = text => ({
  ok: true,
  text: async () => JSON.stringify({ contents: text }),
});

const allOriginsJsonResponse = payload => ({
  ok: true,
  json: async () => ({ contents: JSON.stringify(payload) }),
});

const directJsonResponse = payload => ({
  ok: true,
  json: async () => payload,
});

const tencentLine = ({
  variable = 'fxUSDCNY',
  name = '美元人民币',
  code = 'USDCNY',
  price = '7.1800',
  previousClose = '7.1700',
  timestamp = '20260828155900',
  changeAmount = '',
  changePct = '',
  formattedTimestamp = false,
} = {}) => {
  const fields = Array(31).fill('');
  fields[1] = name;
  fields[2] = code;
  fields[3] = price;
  fields[4] = previousClose;
  fields[5] = formattedTimestamp ? '' : timestamp;
  fields[11] = changeAmount;
  fields[12] = changePct;
  fields[30] = formattedTimestamp ? timestamp : '';
  return `v_${variable}="${fields.join('~')}";`;
};

const bondPayload = {
  schemaVersion: 'bond-credit-spread.v1',
  status: 'READY',
  sourceUrl: 'https://yield.chinabond.com.cn/cbweb-cbrc-web/cbrc/showCbrc?locale=zh_CN',
  asOf: '2026-08-28',
  observedAt: '2026-08-28T09:30:00.000Z',
  effectiveAvailableAt: '2026-08-28T10:00:00.000Z',
  fetchedAt: '2026-08-28T10:00:00.000Z',
  staleAfter: '2026-09-01T09:30:00.000Z',
  spreads: [
    ...[1, 3, 5, 10].map(maturityYears => ({
      spreadKey: 'AAA_CP_NOTE_MINUS_GOVERNMENT',
      label: 'AAA中短期票据-国债',
      maturityYears,
      rating: 'AAA',
      governmentYieldPct: 1.2 + maturityYears / 100,
      creditYieldPct: 1.5 + maturityYears / 100,
      spreadBps: 30,
      unit: 'BASIS_POINTS',
      asOf: '2026-08-28',
    })),
    ...[1, 3, 5, 10].map(maturityYears => ({
      spreadKey: 'AAA_COMMERCIAL_BANK_MINUS_GOVERNMENT',
      label: 'AAA商业银行普通债-国债',
      maturityYears,
      rating: 'AAA',
      governmentYieldPct: 1.2 + maturityYears / 100,
      creditYieldPct: 1.45 + maturityYears / 100,
      spreadBps: 25,
      unit: 'BASIS_POINTS',
      asOf: '2026-08-28',
    })),
  ],
};

const microstructurePayload = {
  liquidity: {
    ON_rate: 1.8,
    ON_change_bp: 2,
    ON_level: '中性',
    DR007_proxy_rate: 2.1,
    DR007_change_bp: 5,
    DR007_proxy_level: '偏紧',
  },
  repo_rates: {
    GC001: { name: 'GC001', current: 1.8, prevClose: 1.78, high: 1.9, low: 1.7, change: 0.02, open: 1.79 },
  },
  derivatives: {
    IF: { name: '沪深300股指期货', settlement: 4001, spotClose: 4000, basisPct: '0.03%', volume: 120000, openInterest: 180000 },
  },
  overall_signal: '⚪ neutral',
  signal_detail: '各项指标在正常范围',
  observedAt: '2026-08-28T07:00:00.000Z',
  effectiveAvailableAt: '2026-08-28T07:00:01.000Z',
  fetchedAt: '2026-08-28T07:00:01.000Z',
  staleAfter: '2026-08-28T08:15:00.000Z',
};

const assertStructuredEvidence = evidence => {
  expect(evidence).toBeTruthy();
  expect(validateEvidenceEnvelope(evidence)).toEqual({ valid: true, errors: [] });
  ['status', 'reason', 'source', 'observedAt', 'fetchedAt', 'staleAfter', 'unit', 'entityRefs', 'fieldRefs', 'requiredFor']
    .forEach(field => expect(evidence).toHaveProperty(field));
  expect(evidence).toEqual(expect.objectContaining({
    source: expect.any(String),
    fetchedAt: expect.any(String),
    fieldRefs: expect.any(Array),
    entityRefs: expect.any(Array),
    requiredFor: expect.any(Array),
  }));
};

describe('Unit C LLM tool source-to-evidence contracts', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-28T08:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('keeps the 11 target definitions connected to their handlers', () => {
    const names = [
      'get_financial_news', 'search_fund_products', 'google_macro_search',
      'tavily_news_search', 'exa_research', 'generate_trend_chart',
      'execute_javascript', 'get_cross_asset_data', 'get_bond_market_data',
      'get_macro_data', 'get_market_microstructure',
    ];
    const definitions = defineTools({ serperApiKey: 'serper', tavilyApiKey: 'tavily', exaApiKey: 'exa' });
    const definedNames = new Set(definitions.map(tool => tool.function.name));
    names.forEach(name => {
      expect(definedNames.has(name)).toBe(true);
      expect(HANDLER_MAP.get(name)).toEqual(expect.any(Function));
    });
  });

  it('preserves news body, URL and publication time while NEWS_CONTEXT_ONLY remains non-decision evidence', async () => {
    const article = {
      title: '央行公开市场操作消息',
      intro: '新浪快讯正文仍可供模型理解事件背景。',
      ctime: String(Math.floor(new Date('2026-08-28T07:30:00.000Z').getTime() / 1000)),
      url: 'https://finance.sina.com.cn/china/2026-08-28/doc-example.shtml',
    };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(allOriginsTextResponse(JSON.stringify({ result: { data: [article] } }))));

    const result = await HANDLER_MAP.get('get_financial_news')({
      args: { topic: 'macro' }, settings: { proxyMode: 'allorigins' }, fullDateTimeStr: '2026-08-28 16:00:00',
    });

    expect(result.output).toContain(article.url);
    expect(result.output).toContain('新浪快讯正文仍可供模型理解事件背景');
    expect(result.output).toContain('2026-08-28T07:30:00.000Z');
    expect(result.evidence[0]).toMatchObject({
      status: 'DEGRADED', reason: 'NEWS_CONTEXT_ONLY',
      source: 'finance.sina.com.cn', sourceUrl: article.url,
      data: expect.objectContaining({ title: article.title, publisherDomain: 'finance.sina.com.cn' }),
      fieldRefs: expect.arrayContaining(['title', 'content', 'publishedAt', 'url']),
      requiredFor: [],
    });
    assertStructuredEvidence(result.evidence[0]);
  });

  it('keeps source URLs in Serper and Exa search summaries', async () => {
    const serperUrl = 'https://www.cls.cn/detail/100001';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(directJsonResponse({
      organic: [{ title: '宏观政策摘要', snippet: '摘要正文', link: serperUrl, date: '2026-08-28' }],
    })));
    const google = await HANDLER_MAP.get('google_macro_search')({
      toolName: 'google_macro_search', args: { query: '央行政策' },
      settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url={{url}}', serperApiKey: 'serper' }, fullDateTimeStr: '2026-08-28 16:00:00',
    });
    expect(google.output).toContain(serperUrl);
    expect(google.evidence[0]).toMatchObject({
      status: 'DEGRADED', reason: 'UNSTRUCTURED_SEARCH_SUMMARY_NOT_ORIGINAL_DOCUMENT',
      data: expect.objectContaining({ summary: expect.stringContaining(serperUrl) }),
      fieldRefs: expect.arrayContaining(['query', 'summary', 'originalDocumentVerified']),
      requiredFor: [],
    });
    assertStructuredEvidence(google.evidence[0]);

    const exaUrl = 'https://www.caixin.com/2026-08-28/example.html';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(directJsonResponse({
      results: [{ title: '机构策略研报', highlights: ['长期策略摘要'], url: exaUrl, publishedDate: '2026-08-28T01:00:00Z' }],
    })));
    const exa = await HANDLER_MAP.get('exa_research')({
      toolName: 'exa_research', args: { query: '权益策略' },
      settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url={{url}}', exaApiKey: 'exa' }, fullDateTimeStr: '2026-08-28 16:00:00',
    });
    expect(exa.output).toContain(exaUrl);
    expect(exa.evidence[0].data.summary).toContain(exaUrl);
    assertStructuredEvidence(exa.evidence[0]);

    const tavilyUrl = 'https://www.yicai.com/news/100003.html';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(directJsonResponse({
      results: [{ title: '政策动态', content: '快讯正文', url: tavilyUrl, published_date: '2026-08-28T02:00:00Z' }],
    })));
    const tavily = await HANDLER_MAP.get('tavily_news_search')({
      toolName: 'tavily_news_search', args: { query: '政策动态' },
      settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url={{url}}', tavilyApiKey: 'tavily' }, fullDateTimeStr: '2026-08-28 16:00:00',
    });
    expect(tavily.output).toContain(tavilyUrl);
    expect(tavily.evidence[0].data.provider).toBe('Tavily');
    assertStructuredEvidence(tavily.evidence[0]);
  });

  it('marks search tools without a configured key as an explicit external capability gap', async () => {
    const result = await HANDLER_MAP.get('google_macro_search')({
      toolName: 'google_macro_search', args: { query: '央行政策' }, settings: {},
      fullDateTimeStr: '2026-08-28 16:00:00',
    });

    expect(result.evidence[0]).toMatchObject({
      status: 'MISSING', reason: 'MISSING_SEARCH_PROVIDER_KEY',
      data: expect.objectContaining({ provider: 'Serper', query: '央行政策' }),
    });
    assertStructuredEvidence(result.evidence[0]);
  });

  it('returns product candidates with URLs as unverified search evidence', async () => {
    const sourceUrl = 'https://www.cls.cn/detail/100002';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(directJsonResponse({
      organic: [{ title: '红利低波基金 012345', snippet: '基金策略摘要', link: sourceUrl, date: '2026-08-28' }],
    })));

    const result = await HANDLER_MAP.get('search_fund_products')({
      args: { query: '红利低波' }, settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url={{url}}', serperApiKey: 'serper' },
    });

    expect(result.output).toContain('012345');
    expect(result.output).toContain(sourceUrl);
    expect(result.evidence[0]).toMatchObject({
      status: 'DEGRADED', reason: 'UNVERIFIED_FUND_CANDIDATES',
      entityRefs: ['012345'], fieldRefs: expect.arrayContaining(['query', 'summary', 'candidateCodes']),
      data: expect.objectContaining({ candidateCodes: ['012345'], summary: expect.stringContaining(sourceUrl) }),
    });
    assertStructuredEvidence(result.evidence[0]);

    const missing = await HANDLER_MAP.get('search_fund_products')({
      args: { query: '红利低波' }, settings: {},
    });
    expect(missing.evidence[0]).toMatchObject({ status: 'MISSING', reason: 'MISSING_SEARCH_PROVIDER_KEY' });
    assertStructuredEvidence(missing.evidence[0]);
  });

  it('emits presentation-only derived evidence for a generated chart', async () => {
    const result = await HANDLER_MAP.get('generate_trend_chart')({
      args: {
        title: '净值趋势', chartType: 'line', labels: ['08-27', '08-28'],
        datasets: [{ label: '基金A', data: [1, 1.1] }],
      },
    });

    expect(result.output).toContain('quickchart.io/chart');
    expect(result.evidence[0]).toMatchObject({
      status: 'READY', rawOrDerived: 'DERIVED',
      reason: null, methodVersion: 'quickchart-config.v1',
      qualityFlags: expect.arrayContaining(['PRESENTATION_ONLY', 'NOT_FACT_EVIDENCE']),
      data: expect.objectContaining({ chartType: 'line', datasetCount: 1 }),
      requiredFor: [],
    });
    assertStructuredEvidence(result.evidence[0]);
  });

  it('emits calculation-only derived evidence and rejects POC/VA reconstruction in JavaScript', async () => {
    vi.stubGlobal('Blob', class { constructor(parts) { this.parts = parts; } });
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:unit-c'), revokeObjectURL: vi.fn() });
    vi.stubGlobal('Worker', class {
      postMessage() { this.onmessage?.({ data: { success: true, result: 5 } }); }
      terminate() {}
    });

    const result = await HANDLER_MAP.get('execute_javascript')({
      args: { code: 'return 2 + 3', reasoning: '派生计算' },
    });
    expect(result.output).toContain('5');
    expect(result.evidence[0]).toMatchObject({
      status: 'READY', rawOrDerived: 'DERIVED',
      methodVersion: 'worker-javascript.v1',
      qualityFlags: expect.arrayContaining(['LLM_CALCULATION_ONLY', 'NOT_MARKET_EVIDENCE']),
      fieldRefs: expect.arrayContaining(['result', 'reasoning']), requiredFor: [],
    });
    assertStructuredEvidence(result.evidence[0]);

    const blocked = await HANDLER_MAP.get('execute_javascript')({
      args: { code: 'return { poc: 123, va: 100 }', reasoning: '重建禁用指标' },
    });
    expect(blocked.output).toContain('POC/VA');
    expect(blocked.evidence[0]).toMatchObject({ status: 'DISABLED', reason: 'DISABLED_FINANCIAL_RECONSTRUCTION' });
    assertStructuredEvidence(blocked.evidence[0]);
  });

  it('does not mark an FX quote ready when previousClose is missing despite a source change percent', async () => {
    const quote = tencentLine({ previousClose: '0', changePct: '1.20', timestamp: '20260828155900' });
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(allOriginsTextResponse(quote))
      .mockResolvedValueOnce(allOriginsTextResponse('')));

    const result = await HANDLER_MAP.get('get_cross_asset_data')({
      args: {}, settings: { proxyMode: 'allorigins' },
    });

    expect(result.evidence[0]).toMatchObject({
      status: 'DEGRADED', reason: 'MISSING_PREVIOUS_CLOSE',
      data: { previousClose: null, changePct: 1.2 },
      entityRefs: ['USD/CNY'], fieldRefs: expect.arrayContaining(['previousClose', 'changePct']), requiredFor: [],
    });
    assertStructuredEvidence(result.evidence[0]);
  });

  it('uses the next local session open for SGE freshness instead of A-share 09:45', async () => {
    vi.setSystemTime(new Date('2026-08-31T01:30:00.000Z'));
    const quote = tencentLine({
      variable: 'spAU9999', name: '黄金9999', code: 'AU9999', price: '800', previousClose: '799',
      timestamp: '2026-08-28 16:14:51', formattedTimestamp: true,
    });
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(allOriginsTextResponse(quote))
      .mockResolvedValueOnce(allOriginsTextResponse('')));

    const result = await HANDLER_MAP.get('get_cross_asset_data')({
      args: {}, settings: { proxyMode: 'allorigins' },
    });

    expect(result.evidence[0]).toMatchObject({
      status: 'STALE', staleAfter: '2026-08-31T01:00:00.000Z', reason: 'QUOTE_STALE',
      data: { tradingCalendar: 'SGE' },
    });
    assertStructuredEvidence(result.evidence[0]);
  });

  it('retains same-day same-maturity bp families and explicit scope metadata for ChinaBond', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => bondPayload }));
    const result = await HANDLER_MAP.get('get_bond_market_data')({
      args: {}, settings: { cfWorkerUrl: 'https://worker.example', cfWorkerSecret: 'secret' },
    });

    expect(result.evidence).toHaveLength(2);
    result.evidence.forEach(item => {
      expect(item).toMatchObject({
        status: 'READY', observedAt: bondPayload.observedAt, staleAfter: bondPayload.staleAfter,
        unit: 'BASIS_POINTS', fieldRefs: expect.arrayContaining(['spreadBps', 'maturityYears', 'asOf']),
        requiredFor: [],
      });
      expect(item.entityRefs).toEqual(expect.arrayContaining([item.data.spreadKey, '1Y', '3Y', '5Y', '10Y']));
      assertStructuredEvidence(item);
    });
  });

  it('promotes a published macro value to an observed, freshness-bounded field without inventing its period', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async url => allOriginsJsonResponse({
      result: { data: [String(url).includes('CPI')
        ? { NATIONAL_SAME: 1.8, REPORT_DATE: '2026-07-01', PUBLISH_DATE: '2026/08/09 09:30:00' }
        : { PMI: 50.2, REPORT_DATE: '2026-07-01', PUBLISH_DATE: '2026-08-01 09:30:00' }] },
    })));

    const result = await HANDLER_MAP.get('get_macro_data')({
      args: {}, settings: { proxyMode: 'allorigins' },
    });

    const fields = result.evidence.filter(item => item.grain === 'macro_indicator');
    expect(fields).toHaveLength(2);
    fields.forEach(item => {
      expect(item).toMatchObject({
        status: 'READY', observedAt: expect.any(String), staleAfter: expect.any(String),
        fieldRefs: expect.arrayContaining(['indicator', 'value', 'observationPeriod', 'publishedAt']),
        requiredFor: [],
      });
      expect(item.data.observationPeriod).toBe('2026-07-01');
      assertStructuredEvidence(item);
    });
    expect(fields.find(item => item.data.indicator === 'CPI').observedAt).toBe('2026-08-09T01:30:00.000Z');
  });

  it('keeps a complete timestamped microstructure response usable as context while preserving its replay limitation', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => microstructurePayload }));
    const result = await HANDLER_MAP.get('get_market_microstructure')({
      args: {}, settings: { cfWorkerUrl: 'https://worker.example', cfWorkerSecret: 'secret' },
    });

    expect(result.output).toContain('⚪ neutral');
    expect(result.evidence[0]).toMatchObject({
      status: 'READY', observedAt: microstructurePayload.observedAt,
      staleAfter: microstructurePayload.staleAfter, reason: null,
      qualityFlags: expect.arrayContaining(['MISSING_REPLAY_CONTRACT']),
      fieldRefs: expect.arrayContaining(['liquidity', 'repo_rates', 'derivatives', 'overall_signal']),
      requiredFor: [],
    });
    assertStructuredEvidence(result.evidence[0]);
  });
});
