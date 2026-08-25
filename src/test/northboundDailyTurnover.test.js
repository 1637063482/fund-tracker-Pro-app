// 北向官方日成交总额与成交笔数证据链测试
import { describe, expect, it, vi } from 'vitest';

// ---
import { HANDLER_MAP } from '../utils/ai/tools/handlers';
import { buildFullSystemPrompt } from '../utils/ai/prompts/system';
import { fetchOvernightMarketEvidence } from '../utils/ai/orchestrator';
import {
  SSE_NORTHBOUND_DAILY_URL,
  SZSE_NORTHBOUND_DAILY_URL,
  buildNorthboundDailyTurnoverEvidence,
  fetchNorthboundDailyTurnoverEvidence,
  parseSseNorthboundDailyTurnover,
  parseSzseNorthboundDailyTurnover,
} from '../utils/ai/northbound-evidence';

const EXPECTED_DATE = '2026-08-19';
const FETCHED_AT = '2026-08-20T08:00:00.000Z';

const SSE_JSONP = '?({"actionErrors":[],"actionMessages":[],"fieldErrors":{},"isPagination":"false","jsonCallBack":"?","quatationInfo":"success","result":[{"BUY_AMOUNT":"700.12","BUY_VOLUME":"70.73","ETF_TOTAL_AMOUNT":"29.12","SELL_AMOUNT":"851.51","SELL_VOLUME":"65.05","TOTAL_AMOUNT":"1,551.63","TOTAL_VOLUME":"689.38","TRADE_DATE":"2026-08-19"}],"tradeDate":"20260819"})';
const SSE_OFFICIAL_POST_JSONP = '?({"actionErrors":[],"actionMessages":[],"fieldErrors":{},"isPagination":"false","jsonCallBack":"?","quatationInfo":"success","result":[{"BUY_AMOUNT":"325.29","BUY_VOLUME":"70.73","ETF_TOTAL_AMOUNT":"29.16","SELL_AMOUNT":"358.39","SELL_VOLUME":"65.05","TOTAL_AMOUNT":"683.68","TOTAL_VOLUME":"135.78","TRADE_DATE":"2026-08-19"}],"tradeDate":"20260819"})';
const SZSE_JSON = [{
  metadata: {
    catalogid: 'SGT_SGTJYRB',
    subname: EXPECTED_DATE,
    tabkey: 'tab1',
  },
  data: [
    { label: '当日交易总额（亿元人民币）', total: '1,733.02' },
    { label: '当日交易总笔数（万笔）', total: '785.61' },
  ],
}];

describe('NORTHBOUND_DAILY_TURNOVER official evidence', () => {
  it('follows the official SSE POST endpoint and uppercase response fields', async () => {
    const fetchImpl = vi.fn(async (url, options = {}) => {
      const decodedUrl = decodeURIComponent(String(url));
      if (String(url).startsWith('https://proxy.example/') && decodedUrl.includes('ggt/getQuatationInfo.do')) {
        return options.method === 'POST' && options.body === 'tradeDate=20260819'
          ? { ok: true, text: async () => SSE_OFFICIAL_POST_JSONP }
          : { ok: false, status: 400 };
      }
      return { ok: false, status: 502 };
    });

    const result = await fetchNorthboundDailyTurnoverEvidence({
      proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url={{url}}',
    }, undefined, fetchImpl, new Date('2026-08-19T08:00:00.000Z'));

    expect(SSE_NORTHBOUND_DAILY_URL).toBe('https://query.sse.com.cn/ggt/getQuatationInfo.do?jsonCallBack=?');
    expect(fetchImpl.mock.calls.some(([url, options]) => (
      decodeURIComponent(String(url)).includes('ggt/getQuatationInfo.do')
      && options.method === 'POST'
      && options.body === 'tradeDate=20260819'
    ))).toBe(true);
    expect(result.evidence[0].data.markets).toEqual(expect.arrayContaining([
      { market: 'SH', turnoverYi: 683.68, tradeCountWan: 135.78 },
    ]));
  });

  it('parses the official SSE JSONP fields without creating a net-flow field', () => {
    expect(parseSseNorthboundDailyTurnover(SSE_JSONP, {
      expectedDate: EXPECTED_DATE,
      sourceUrl: SSE_NORTHBOUND_DAILY_URL,
    })).toEqual(expect.objectContaining({
      market: 'SH', observationDate: EXPECTED_DATE,
      turnoverYi: 1551.63, tradeCountWan: 689.38,
    }));
    expect(parseSseNorthboundDailyTurnover(SSE_JSONP, {
      expectedDate: EXPECTED_DATE,
      sourceUrl: SSE_NORTHBOUND_DAILY_URL,
    })).not.toHaveProperty('netFlowYi');
  });

  it('parses the official SZSE report labels and units', () => {
    expect(parseSzseNorthboundDailyTurnover(SZSE_JSON, {
      expectedDate: EXPECTED_DATE,
      sourceUrl: SZSE_NORTHBOUND_DAILY_URL,
    })).toEqual(expect.objectContaining({
      market: 'SZ', observationDate: EXPECTED_DATE,
      turnoverYi: 1733.02, tradeCountWan: 785.61,
    }));
  });

  it('emits activity-only degraded evidence when official pages have no publication timestamp', () => {
    const result = buildNorthboundDailyTurnoverEvidence({
      fetchedAt: FETCHED_AT,
      sourceRecords: [
        parseSseNorthboundDailyTurnover(SSE_JSONP, { expectedDate: EXPECTED_DATE, sourceUrl: SSE_NORTHBOUND_DAILY_URL }),
        parseSzseNorthboundDailyTurnover(SZSE_JSON, { expectedDate: EXPECTED_DATE, sourceUrl: SZSE_NORTHBOUND_DAILY_URL }),
      ],
      sourceErrors: [],
    });

    expect(result.evidence[0]).toMatchObject({
      status: 'DEGRADED', sourceUrl: SSE_NORTHBOUND_DAILY_URL,
      observedAt: null, effectiveAvailableAt: FETCHED_AT, fetchedAt: FETCHED_AT,
      unit: 'CNY_YI_AND_WAN_TRADES', grain: 'northbound_daily_turnover',
      reason: 'MISSING_SOURCE_OBSERVATION_TIME',
    });
    expect(result.evidence[0].staleAfter).toBe('2026-08-21T20:00:00.000Z');
    expect(result.evidence[0].data).toMatchObject({
      metric: 'NORTHBOUND_DAILY_TURNOVER', observationDate: EXPECTED_DATE,
      licenseReview: 'PENDING', buyAmount: null, sellAmount: null, netFlow: null,
    });
    expect(result.lines[0]).toContain('活动度背景');
    expect(result.lines[0]).toContain('买卖方向=缺失');
    expect(result.lines[0]).not.toContain('净流入');
  });

  it('rejects empty, malformed, future, and mismatched-date source records', () => {
    expect(parseSseNorthboundDailyTurnover('', { expectedDate: EXPECTED_DATE, sourceUrl: SSE_NORTHBOUND_DAILY_URL })).toBeNull();
    expect(parseSseNorthboundDailyTurnover(
      '?({"result":[{"TOTAL_VOLUME":"NaN","TOTAL_AMOUNT":"1,551.63","TRADE_DATE":"2026-08-19"}]})',
      { expectedDate: EXPECTED_DATE, sourceUrl: SSE_NORTHBOUND_DAILY_URL },
    )).toBeNull();
    expect(parseSseNorthboundDailyTurnover(
      '?({"result":[{"TOTAL_VOLUME":"689.38","TOTAL_AMOUNT":"1,551.63","TRADE_DATE":"2026-08-21"}]})',
      { sourceUrl: SSE_NORTHBOUND_DAILY_URL, now: '2026-08-20T08:00:00.000Z' },
    )).toBeNull();
    expect(parseSseNorthboundDailyTurnover(
      '?({"result":[{"TOTAL_VOLUME":"689.38","TOTAL_AMOUNT":"1,551.63","TRADE_DATE":"2026-08-19"},{"TOTAL_VOLUME":"689.38","TOTAL_AMOUNT":"1,551.63","TRADE_DATE":"2026-08-19"}]})',
      { expectedDate: EXPECTED_DATE, sourceUrl: SSE_NORTHBOUND_DAILY_URL },
    )).toBeNull();
    expect(parseSzseNorthboundDailyTurnover([{ metadata: { catalogid: 'SGT_SGTJYRB', subname: '2027-01-01', tabkey: 'tab1' }, data: SZSE_JSON[0].data }], {
      expectedDate: EXPECTED_DATE, sourceUrl: SZSE_NORTHBOUND_DAILY_URL,
    })).toBeNull();
    expect(parseSzseNorthboundDailyTurnover([SZSE_JSON[0], SZSE_JSON[0]], {
      expectedDate: EXPECTED_DATE, sourceUrl: SZSE_NORTHBOUND_DAILY_URL,
    })).toBeNull();
    expect(parseSzseNorthboundDailyTurnover([{ metadata: SZSE_JSON[0].metadata, data: [{ label: '当日交易总额（亿元人民币）', total: '1,733.02' }] }], {
      expectedDate: EXPECTED_DATE, sourceUrl: SZSE_NORTHBOUND_DAILY_URL,
    })).toBeNull();

    const missing = buildNorthboundDailyTurnoverEvidence({ fetchedAt: FETCHED_AT, sourceRecords: [], sourceErrors: ['SH:INVALID'] });
    expect(missing.evidence[0]).toMatchObject({ status: 'MISSING', reason: 'NORTHBOUND_SOURCE_DATA_MISSING' });
    expect(missing.evidence[0].data.markets).toEqual([]);
  });

  it('rotates proxy candidates and keeps the official source URLs in the envelope', async () => {
    const fetchImpl = vi.fn(async url => {
      if (String(url).startsWith('https://proxy.example/')) return { ok: false, status: 502 };
      if (String(url).includes('allorigins.win')) {
        const isSzse = String(url).includes(encodeURIComponent('https://www.szse.cn/api/report/ShowReport/data'));
        return isSzse
          ? { ok: true, json: async () => ({ contents: JSON.stringify(SZSE_JSON) }) }
          : { ok: true, text: async () => JSON.stringify({ contents: SSE_JSONP }) };
      }
      if (String(url).includes('api/report/ShowReport/data')) return {
        ok: true,
        json: async () => SZSE_JSON,
      };
      return { ok: false, status: 404 };
    });

    const result = await fetchNorthboundDailyTurnoverEvidence({
      proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url={{url}}',
    }, undefined, fetchImpl, new Date('2026-08-19T08:00:00.000Z'));

    expect(result.evidence[0].data.markets).toHaveLength(2);
    expect(result.evidence[0].sourceUrls).toEqual(expect.arrayContaining([
      SSE_NORTHBOUND_DAILY_URL, SZSE_NORTHBOUND_DAILY_URL,
    ]));
    expect(fetchImpl.mock.calls.some(([url]) => String(url).includes('allorigins.win'))).toBe(true);
    expect(fetchImpl.mock.calls.some(([url, options]) => {
      const decodedUrl = decodeURIComponent(String(url));
      return decodedUrl.includes('ggt/getQuatationInfo.do')
        && decodedUrl.includes('tradeDate=20260819')
        && !options?.method;
    })).toBe(true);
    expect(fetchImpl.mock.calls.every(([url]) => !String(url).startsWith(SSE_NORTHBOUND_DAILY_URL))).toBe(true);
    expect(fetchImpl.mock.calls.every(([url]) => !String(url).startsWith(SZSE_NORTHBOUND_DAILY_URL))).toBe(true);
  });

  it('removes Northbound activity from the current prompt and keeps main-flow context bounded', () => {
    const prompt = buildFullSystemPrompt();
    expect(prompt).not.toContain('NORTHBOUND_DAILY_TURNOVER');
    expect(prompt).toContain('MAIN_FUND_FLOW');
    expect(prompt).toContain('EASTMONEY_RAW_UNVERIFIED');
    expect(prompt).toContain('不可用于评分');
    expect(prompt).toContain('不可用于交易动作');
    expect(HANDLER_MAP.get('get_cross_asset_data').toString()).not.toContain('NORTHBOUND_DAILY_TURNOVER');
  });

  it('does not fetch or inject official Northbound activity into the ordinary overnight radar', async () => {
    const quoteFields = Array(33).fill('');
    quoteFields[1] = 'NASDAQ';
    quoteFields[2] = 'IXIC';
    quoteFields[3] = '22000.5';
    quoteFields[32] = '1.25';
    const fetchImpl = vi.fn(async url => {
      const rawUrl = String(url);
      const decodedUrl = decodeURIComponent(rawUrl);
      const throughFallback = rawUrl.includes('allorigins.win');
      if (decodedUrl.includes('qt.gtimg.cn')) {
        return throughFallback
          ? { ok: true, text: async () => JSON.stringify({ contents: `v_usIXIC="${quoteFields.join('~')}";` }) }
          : { ok: false, status: 502 };
      }
      if (decodedUrl.includes('cdn.cboe.com')) {
        return throughFallback
          ? { ok: true, text: async () => JSON.stringify({ contents: 'DATE,OPEN,HIGH,LOW,CLOSE\n2026-08-19,16,17,15,16.8' }) }
          : { ok: false, status: 502 };
      }
      if (decodedUrl.includes('query.sse.com.cn')) {
        return throughFallback
          ? { ok: true, text: async () => JSON.stringify({ contents: SSE_JSONP.replace('20260819', '20260820') }) }
          : { ok: false, status: 502 };
      }
      if (decodedUrl.includes('www.szse.cn/api/report/ShowReport/data')) {
        return throughFallback
          ? { ok: true, json: async () => ({ contents: JSON.stringify([{
            ...SZSE_JSON[0], metadata: { ...SZSE_JSON[0].metadata, subname: '2026-08-20' },
          }]) }) }
          : { ok: false, status: 502 };
      }
      return { ok: false, status: 404 };
    });

    const result = await fetchOvernightMarketEvidence(
      { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url={{url}}' },
      undefined,
      fetchImpl,
      new Date('2026-08-20T08:00:00.000Z'),
    );

    expect(result.evidence.some(item => item.data?.metric === 'NORTHBOUND_DAILY_TURNOVER')).toBe(false);
    expect(result.evidence.some(item => item.data?.dataset === 'northbound')).toBe(false);
    expect(fetchImpl.mock.calls.every(([url]) => !decodeURIComponent(String(url)).includes('query.sse.com.cn'))).toBe(true);
    expect(fetchImpl.mock.calls.every(([url]) => !decodeURIComponent(String(url)).includes('www.szse.cn'))).toBe(true);
  });
});
