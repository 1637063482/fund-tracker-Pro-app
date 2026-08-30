// Unit B：读取工具 Handler 到结构化 EvidenceEnvelope 的确定性审计
import { afterEach, describe, expect, it, vi } from 'vitest';

// ---
import { HANDLER_MAP } from '../utils/ai/tools/handlers';
import { validateEvidenceEnvelope } from '../utils/ai/evidence/normalize';

const settings = {
  proxyMode: 'custom',
  customProxyUrl: 'https://proxy.example/?url={{url}}',
};

const jsonResponse = payload => ({
  ok: true,
  status: 200,
  json: async () => payload,
  text: async () => JSON.stringify(payload),
  arrayBuffer: async () => new TextEncoder().encode(JSON.stringify(payload)).buffer,
});

const textResponse = text => ({
  ok: true,
  status: 200,
  text: async () => text,
  arrayBuffer: async () => new TextEncoder().encode(text).buffer,
  json: async () => JSON.parse(text),
});

const profile = (code = '000001', navDate = '2026-08-12', unitNav = '1.2') => ({
  data: {
    fd_code: code,
    fd_name: `Fund ${code}`,
    type_desc: '股票型',
    manager_name: 'Manager',
    fund_derived: { unit_nav: unitNav, end_date: navDate, nav_grl1m: '1.1' },
    fund_rates: {},
  },
});

const dateAt = (start, offset) => {
  const date = new Date(`${start}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
};

const historyPayload = ({ start = '2026-07-14', count = 30, valueOffset = 0 } = {}) => ({
  Data: {
    // Eastmoney returns newest first; the handler reverses this before use.
    LSJZList: Array.from({ length: count }, (_, index) => ({
      FSRQ: dateAt(start, count - index - 1),
      DWJZ: (1 + valueOffset + index / 100).toFixed(4),
    })),
  },
});

const tencentQuoteLine = ({ code = '000300', price = '3900', previous = '3890', timestamp = '20260812150000' } = {}) => {
  const fields = Array.from({ length: 40 }, () => '');
  fields[2] = code;
  fields[3] = price;
  fields[4] = previous;
  fields[30] = timestamp;
  return `v_sh${code}="${fields.join('~')}";`;
};

const archiveArgs = {
  domain: 'TURNOVER',
  startDay: '2026-08-08',
  endDay: '2026-08-08',
  asOf: '2026-08-10T08:00:00.000Z',
  limit: 60,
};

const archiveVersion = {
  id: 'v1',
  versionId: 'v1',
  schemaVersion: 'data_archive.v2',
  lifecycleStatus: 'OFFICIAL_READY',
  publicationStatus: 'OFFICIAL_READY',
  capturePhase: 'POST_CLOSE',
  completeness: 'COMPLETE',
  publishedAt: '2026-08-08T09:00:00.000Z',
  effectiveAvailableAt: '2026-08-08T09:05:00.000Z',
};

const archiveRecord = ({ status = 'OFFICIAL_READY', capturePhase = 'POST_CLOSE', completeness = 'COMPLETE' } = {}) => ({
  id: 'turnover-1',
  recordId: 'turnover-1',
  schemaVersion: 'data_archive.v2',
  dayKey: '2026-08-08',
  domainId: 'turnover',
  lifecycleStatus: status,
  publicationStatus: status,
  capturePhase,
  completeness,
  publishedAt: '2026-08-08T09:00:00.000Z',
  effectiveAvailableAt: '2026-08-08T09:05:00.000Z',
  source: 'archive-fixture',
  sourceUrls: ['https://example.test/archive'],
  data: { todayTurnoverYi: 1234 },
});

const createArchiveStore = ({ records = [archiveRecord()] } = {}) => ({
  async list(path) {
    const key = path.join('/');
    if (key.endsWith('/data_archive_days')) return [{ id: '2026-08-08', dayKey: '2026-08-08' }];
    if (key.endsWith('/versions')) return [archiveVersion];
    if (key.endsWith('/versions/v1/records')) return records;
    return [];
  },
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('Unit B: get_realtime_fund_data', () => {
  it('emits READY confirmed NAV evidence with timing, unit, grain, entity and purpose', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-13T08:00:00.000Z'));
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(profile())));

    const result = await HANDLER_MAP.get('get_realtime_fund_data')({ args: { fundCode: '000001' }, settings });
    expect(result.evidence[0]).toMatchObject({
      status: 'READY',
      observedAt: '2026-08-12T07:00:00.000Z',
      effectiveAvailableAt: '2026-08-13T08:00:00.000Z',
      staleAfter: '2026-08-16T07:00:00.000Z',
      unit: 'NAV_CNY_PER_SHARE',
      grain: 'fund_confirmed_daily_nav',
      entityRefs: expect.arrayContaining(['000001']),
      fieldRefs: expect.arrayContaining(['unitNav', 'navDate', 'navObservedAt']),
      requiredFor: ['PRECISION_TRADE'],
    });
    expect(validateEvidenceEnvelope(result.evidence[0])).toEqual({ valid: true, errors: [] });
  });

  it('marks a complete response for a different fund code as MISSING instead of READY', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(profile('000002'))));

    const result = await HANDLER_MAP.get('get_realtime_fund_data')({ args: { fundCode: '000001' }, settings });
    expect(result.evidence[0]).toMatchObject({ status: 'MISSING', reason: 'FUND_CODE_MISMATCH' });
    expect(result.evidence[0].entityRefs).toEqual(expect.arrayContaining(['000001', '000002']));
  });
});

describe('Unit B: get_batch_fund_data', () => {
  it('preserves per-fund READY evidence and rejects a mismatched Danjuan identity', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async url => (
      String(url).includes('danjuanfunds.com')
        ? jsonResponse(profile('000002'))
        : jsonResponse({ Datas: { FCODE: '000002', DWJZ: '1.2', FSRQ: '2026-08-12' } })
    )));

    const result = await HANDLER_MAP.get('get_batch_fund_data')({ args: { fundCodes: ['000001'] }, settings });
    expect(result.evidence).toHaveLength(1);
    expect(result.evidence[0]).toMatchObject({ status: 'MISSING', reason: 'SOURCE_NO_COVERAGE', entityRefs: ['000001'] });
  });

  it('does not infer fund identity when both profile sources omit the code', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({
      data: {
        fund_derived: { unit_nav: '1.2', end_date: '2026-08-12' },
      },
    })));

    const result = await HANDLER_MAP.get('get_batch_fund_data')({ args: { fundCodes: ['000001'] }, settings });
    expect(result.evidence[0]).toMatchObject({ status: 'MISSING', reason: 'SOURCE_NO_COVERAGE' });
  });

  it('classifies an old confirmed batch NAV as STALE with a four-day boundary', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-13T08:00:00.000Z'));
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(profile('000001', '2026-07-31'))));

    const result = await HANDLER_MAP.get('get_batch_fund_data')({ args: { fundCodes: ['000001'] }, settings });
    expect(result.evidence[0]).toMatchObject({ status: 'STALE', reason: 'CONFIRMED_NAV_STALE' });
  });
});

describe('Unit B: get_fund_history_data', () => {
  it('emits a dated READY NAV series with numeric units and precision-trade binding', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-13T08:00:00.000Z'));
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(historyPayload())));

    const result = await HANDLER_MAP.get('get_fund_history_data')({ args: { fundCode: '000001' }, settings });
    expect(result.evidence[0]).toMatchObject({
      status: 'READY',
      unit: 'NAV_CNY_PER_SHARE',
      grain: 'fund_confirmed_daily_nav_series',
      observedAt: '2026-08-12T07:00:00.000Z',
      effectiveAvailableAt: '2026-08-13T08:00:00.000Z',
      entityRefs: ['000001'],
      requiredFor: ['PRECISION_TRADE'],
    });
    expect(result.evidence[0].data.navs.every(Number.isFinite)).toBe(true);
  });

  it('marks an empty source series MISSING rather than DEGRADED or READY', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ Data: { LSJZList: [] } })));

    const result = await HANDLER_MAP.get('get_fund_history_data')({ args: { fundCode: '000001' }, settings });
    expect(result.evidence[0]).toMatchObject({ status: 'MISSING', reason: 'MISSING_NAV_HISTORY' });
  });
});

describe('Unit B: get_fund_comparison', () => {
  it('returns two dated profile evidences and one date-aligned correlation evidence', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-13T08:00:00.000Z'));
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async url => {
      const target = String(url);
      if (target.includes('danjuanfunds.com')) return jsonResponse(profile(target.includes('000001') ? '000001' : '000002'));
      return jsonResponse(historyPayload({ valueOffset: target.includes('fundCode=000002') ? 0.01 : 0 }));
    }));

    const result = await HANDLER_MAP.get('get_fund_comparison')({
      args: { fundCodes: ['000001', '000002'] },
      settings,
    });
    expect(result.evidence).toHaveLength(3);
    expect(result.evidence.slice(0, 2).map(item => item.status)).toEqual(['READY', 'READY']);
    expect(result.evidence[0]).toMatchObject({ entityRefs: ['000001'], requiredFor: [] });
    expect(result.evidence[2]).toMatchObject({
      status: 'READY',
      rawOrDerived: 'DERIVED',
      methodVersion: 'pearson-aligned-returns.v1',
      grain: 'daily_return_pair',
      entityRefs: expect.arrayContaining(['000001', '000002']),
      requiredFor: [],
    });
    expect(validateEvidenceEnvelope(result.evidence[2])).toEqual({ valid: true, errors: [] });
  });

  it('does not turn a mismatched profile response into a valid comparison entity', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async url => (
      String(url).includes('danjuanfunds.com')
        ? jsonResponse(profile('000002'))
        : jsonResponse(historyPayload())
    )));

    const result = await HANDLER_MAP.get('get_fund_comparison')({
      args: { fundCodes: ['000001', '000002'] },
      settings,
    });
    expect(result.evidence[0]).toMatchObject({ status: 'ERROR', reason: 'INSUFFICIENT_VALID_FUND_PROFILES' });
  });
});

describe('Unit B: get_market_historical_intraday', () => {
  it('keeps a Friday daily close READY through the weekend and exposes calculation/display grain', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-30T01:00:00.000Z'));
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({
      data: { sh000001: { day: [['2026-08-28', '100', '101', '102', '99', '1000']] } },
    })));

    const result = await HANDLER_MAP.get('get_market_historical_intraday')({
      args: { code: 'sh000001', period: 'day', count: 1 }, settings,
    });
    expect(result.evidence[0]).toMatchObject({
      status: 'READY',
      staleAfter: '2026-08-31T01:45:00.000Z',
      unit: 'price_and_volume_native_units',
      grain: 'day',
      entityRefs: expect.arrayContaining(['sh000001', '000001']),
      requiredFor: ['MARKET_PERMISSION', 'PRECISION_TRADE'],
    });
    expect(result.evidence[1].status).toBe('DISABLED');
  });

  it('moves the Friday daily-close boundary past a following public holiday', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-30T01:00:00.000Z'));
    vi.stubGlobal('localStorage', {
      getItem: vi.fn(key => key === 'HOLIDAY_CN_2026'
        ? JSON.stringify([{ date: '2026-08-31', isOffDay: true }])
        : null),
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({
      data: { sh000001: { day: [['2026-08-28', '100', '101', '102', '99', '1000']] } },
    })));

    const result = await HANDLER_MAP.get('get_market_historical_intraday')({
      args: { code: 'sh000001', period: 'day', count: 1 }, settings,
    });
    expect(result.evidence[0]).toMatchObject({
      status: 'READY',
      staleAfter: '2026-09-01T01:45:00.000Z',
    });
  });

  it('returns structured ERROR evidence when every K-line source attempt fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('source unavailable')));

    const result = await HANDLER_MAP.get('get_market_historical_intraday')({
      args: { code: 'sh000001', period: 'day', count: 20 }, settings,
    });
    expect(result.evidence[0]).toMatchObject({ status: 'ERROR', reason: 'SOURCE_FETCH_ERROR' });
    expect(validateEvidenceEnvelope(result.evidence[0])).toEqual({ valid: true, errors: [] });
  });
});

describe('Unit B: get_index_valuation', () => {
  it('maps numeric valuation and quote observations to separate READY evidence records', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-13T08:00:00.000Z'));
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async url => (
      String(url).includes('index_eva')
        ? jsonResponse({ data: { items: [{ index_code: '000300', pe: '12', pb: '1.2', pe_percentile: '0.4', as_of: '2026-08-12', eva_type: 'mid' }] } })
        : textResponse(tencentQuoteLine({ code: '000300', timestamp: '20260813150000' }))
    )));

    const result = await HANDLER_MAP.get('get_index_valuation')({ args: { codes: '000300' }, settings });
    expect(result.evidence.map(item => item.status)).toEqual(['READY', 'READY']);
    expect(result.evidence[0]).toMatchObject({ unit: 'INDEX_POINT', grain: 'index_quote', entityRefs: expect.arrayContaining(['000300']) });
    expect(result.evidence[1]).toMatchObject({
      unit: 'declared_per_field',
      grain: 'index_valuation',
      observedAt: '2026-08-12T07:00:00.000Z',
      fieldRefs: expect.arrayContaining(['peTtm', 'pb', 'pePercentilePct']),
    });
  });

  it('keeps valuation data DEGRADED when numeric fields exist but valuationObservedAt is absent', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async url => (
      String(url).includes('index_eva')
        ? jsonResponse({ data: { items: [{ index_code: '000300', pe: '12' }] } })
        : textResponse(tencentQuoteLine({ code: '000300' }))
    )));

    const result = await HANDLER_MAP.get('get_index_valuation')({ args: { codes: '000300' }, settings });
    expect(result.evidence[1]).toMatchObject({ status: 'DEGRADED', reason: 'MISSING_VALUATION_OBSERVED_AT', observedAt: null });
  });
});

describe('Unit B: get_fund_risk_metrics', () => {
  it('aligns dates before calculating READY risk metrics and preserves benchmark contract metadata', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-26T08:00:00.000Z'));
    const dates = Array.from({ length: 25 }, (_, index) => dateAt('2026-07-01', index));
    const fundPayload = { Data: { LSJZList: [...dates].reverse().map((date, index) => ({ FSRQ: date, DWJZ: String(1 + (dates.length - index - 1) / 100) })) } };
    const benchmarkRows = dates.map((date, index) => [date, String(100 + index), String(100 + index + (index % 2 ? 0.5 : 0))]);
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async url => (
      String(url).includes('eastmoney.com')
        ? jsonResponse(fundPayload)
        : jsonResponse({ data: { sh000001: { day: benchmarkRows } } })
    )));

    const result = await HANDLER_MAP.get('get_fund_risk_metrics')({
      args: { fundCode: '000001', benchmark: { code: 'sh000001', market: 'CN', currency: 'CNY', priceType: 'PRICE_INDEX' } },
      portfolioStats: { computedFundsWithMetrics: [{ fundCode: '000001', riskBenchmarkMetadata: { type: '股票型', market: 'CN', currency: 'CNY' } }] },
      settings,
    });
    expect(result.evidence.map(item => item.status)).toEqual(['READY', 'READY', 'READY']);
    expect(result.evidence[0]).toMatchObject({ entityRefs: ['000001'], requiredFor: [] });
    expect(result.evidence[1]).toMatchObject({ entityRefs: ['sh000001'], requiredFor: [] });
    expect(result.evidence[2]).toMatchObject({
      entityRefs: expect.arrayContaining(['000001', 'sh000001']),
      requiredFor: [],
      grain: 'daily_aligned_returns',
      observedAt: '2026-07-25T07:00:00.000Z',
    });
  });
});

describe('Unit B: get_archive_market_history', () => {
  it('returns only official post-close complete records at or before asOf', async () => {
    const result = await HANDLER_MAP.get('get_archive_market_history')({
      args: archiveArgs,
      firestoreContext: { archiveStore: createArchiveStore(), appId: 'fund-tracker', userId: 'owner-user' },
    });
    expect(result.status).toBe('READY');
    expect(result.eligibleRecords).toHaveLength(1);
    expect(result.evidence[0]).toMatchObject({ status: 'READY', evidenceType: 'TEXT', entityRefs: expect.arrayContaining(['TURNOVER']) });
    expect(result.evidence[0].data.asOf).toBe('2026-08-10T08:00:00.000Z');
  });

  it('retains a structured DEGRADED result when a candidate is not complete', async () => {
    const result = await HANDLER_MAP.get('get_archive_market_history')({
      args: archiveArgs,
      firestoreContext: {
        archiveStore: createArchiveStore({ records: [archiveRecord({ completeness: 'PARTIAL' })] }),
        appId: 'fund-tracker', userId: 'owner-user',
      },
    });
    expect(result.status).toBe('DEGRADED');
    expect(result.evidence[0]).toMatchObject({ status: 'DEGRADED', reason: 'ARCHIVE_HISTORY_DEGRADED' });
    expect(result.excludedSummary).toEqual(expect.arrayContaining([
      expect.objectContaining({ reasonCode: 'COMPLETENESS_NOT_COMPLETE' }),
    ]));
  });
});
