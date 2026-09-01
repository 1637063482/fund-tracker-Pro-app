import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { ARCHIVE_MARKET_ASSETS } from '../services/archiveMarketConfig';
import {
  buildArchiveMarketQuoteQuery,
  fetchArchiveSnapshot,
  parseTonghuashunBreadth,
} from '../services/archiveDataFetcher';

const quoteLine = ({ name = '上证指数', code = '000001', price = '3809.66' } = {}) => {
  const fields = Array.from({ length: 40 }, () => '');
  fields[1] = name;
  fields[2] = code;
  fields[3] = price;
  fields[4] = '3832.31';
  fields[5] = '3812.61';
  fields[32] = '-0.59';
  fields[33] = '3842.00';
  fields[34] = '3800.00';
  fields[37] = '100000000';
  return `v_sh${code}="${fields.join('~')}";`;
};

describe('archive data pipeline boundary', () => {
  it('captures post-close main fund flow with raw provenance under its own dataset', async () => {
    const fetchImpl = vi.fn(async (url) => {
      const target = String(url);
      if (target.includes('qt.gtimg.cn/q=')) {
        return { ok: true, text: async () => quoteLine(), arrayBuffer: async () => new TextEncoder().encode(quoteLine()).buffer };
      }
      if (target.includes('stock/get?secid=1.000001')) {
        return { ok: true, text: async () => JSON.stringify({ data: { f135: 150, f136: 100, f137: 3, f138: 60, f139: 40, f140: -2 } }) };
      }
      throw new Error('test source unavailable');
    });

    const snapshot = await fetchArchiveSnapshot({}, {
      fetchImpl,
      currentTime: '2026-08-25T06:59:59.999Z',
      capturePhase: 'POST_CLOSE_OFFICIAL',
      loadPriorTurnover: async () => [],
    });

    expect(snapshot.datasets.mainFundFlow).toMatchObject({
      status: 'DEGRADED',
      observedAt: null,
      capturePhase: 'POST_CLOSE_OFFICIAL',
      reason: 'MAIN_FUND_FLOW_OBSERVED_AT_MISSING',
      values: {
        raw: { f135: 150, f136: 100, f137: 3, f138: 60, f139: 40, f140: -2 },
        rawFieldRefs: ['f135', 'f136', 'f137', 'f138', 'f139', 'f140'],
        amountUnit: 'EASTMONEY_RAW_UNVERIFIED',
        mainInflow: 150,
        mainOutflow: 100,
        mainNetInflow: 3,
        superLargeInflow: 60,
        superLargeOutflow: 40,
        superLargeNetInflow: -2,
        mainNetDirection: 'INFLOW',
        superLargeNetDirection: 'OUTFLOW',
      },
    });
    expect(snapshot.datasets.mainFundFlow.effectiveAvailableAt).toBeTruthy();
    expect(snapshot.datasets).not.toHaveProperty('northbound');
  });

  it('defaults to post-close capture at 15:00 Asia/Shanghai and requests the main fund flow endpoint', async () => {
    const fetchImpl = vi.fn(async (url) => {
      const target = String(url);
      if (target.includes('qt.gtimg.cn/q=')) {
        return { ok: true, text: async () => quoteLine(), arrayBuffer: async () => new TextEncoder().encode(quoteLine()).buffer };
      }
      if (target.includes('stock/get?secid=1.000001')) {
        return { ok: true, text: async () => JSON.stringify({ data: { f135: 150, f136: 100, f137: 3, f138: 60, f139: 40, f140: -2 } }) };
      }
      throw new Error('test source unavailable');
    });

    const snapshot = await fetchArchiveSnapshot({}, {
      fetchImpl,
      currentTime: '2026-08-25T07:00:00.000Z',
      loadPriorTurnover: async () => [],
    });

    expect(fetchImpl.mock.calls.some(([url]) => String(url).includes('fields=f135,f136,f137,f138,f139,f140'))).toBe(true);
    expect(snapshot.datasets.mainFundFlow).toMatchObject({
      status: 'DEGRADED',
      capturePhase: 'POST_CLOSE_OFFICIAL',
      reason: 'MAIN_FUND_FLOW_OBSERVED_AT_MISSING',
    });
    expect(snapshot.datasets.mainFundFlow.reason).not.toBe('MAIN_FUND_FLOW_POST_CLOSE_REQUIRED');
  });

  it('records the Eastmoney quote observation time and both raw CNY and derived Yi amounts', async () => {
    const fetchImpl = vi.fn(async (url) => {
      const target = String(url);
      if (target.includes('qt.gtimg.cn/q=')) {
        return { ok: true, text: async () => quoteLine(), arrayBuffer: async () => new TextEncoder().encode(quoteLine()).buffer };
      }
      if (target.includes('stock/get?secid=1.000001')) {
        return { ok: true, text: async () => JSON.stringify({ data: {
          f135: 150, f136: 100, f137: 3, f138: 60, f139: 40, f140: -2, f86: 1787900400,
        } }) };
      }
      throw new Error('test source unavailable');
    });

    const snapshot = await fetchArchiveSnapshot({}, {
      fetchImpl,
      currentTime: '2026-08-28T07:00:00.000Z',
      capturePhase: 'POST_CLOSE_OFFICIAL',
      loadPriorTurnover: async () => [],
    });

    expect(snapshot.datasets.mainFundFlow).toMatchObject({
      status: 'READY',
      observedAt: '2026-08-28T07:00:00.000Z',
      tradingDate: '2026-08-28',
      values: {
        rawAmountUnit: 'CNY',
        derivedAmountUnit: 'CNY_YI',
        mainInflow: 150,
        mainInflowYi: 0.0000015,
        mainNetInflowYi: 0.00000003,
      },
    });
  });

  it('derives only a confirmed missing f135 archive field and preserves raw null provenance', async () => {
    const fetchImpl = vi.fn(async (url) => {
      const target = String(url);
      if (target.includes('qt.gtimg.cn/q=')) {
        return { ok: true, text: async () => quoteLine(), arrayBuffer: async () => new TextEncoder().encode(quoteLine()).buffer };
      }
      if (target.includes('stock/get?secid=1.000001')) {
        return { ok: true, text: async () => JSON.stringify({ data: {
          f135: null, f136: 100, f137: 3, f138: 60, f139: 40, f140: -2, f86: 1787900400,
        } }) };
      }
      throw new Error('test source unavailable');
    });

    const snapshot = await fetchArchiveSnapshot({}, {
      fetchImpl,
      currentTime: '2026-08-28T07:00:00.000Z',
      capturePhase: 'POST_CLOSE_OFFICIAL',
      loadPriorTurnover: async () => [],
    });

    expect(snapshot.datasets.mainFundFlow).toMatchObject({
      status: 'DEGRADED',
      values: {
        raw: expect.objectContaining({ f135: null }),
        mainInflow: 103,
        fieldProvenance: {
          mainInflow: expect.objectContaining({ rawOrDerived: 'DERIVED', inputFields: ['f136', 'f137'] }),
        },
      },
      qualityFlags: expect.arrayContaining(['DERIVED_MAIN_INFLOW']),
    });
  });

  it('does not classify an un-timestamped all-zero archive response as flat', async () => {
    const fetchImpl = vi.fn(async (url) => {
      const target = String(url);
      if (target.includes('qt.gtimg.cn/q=')) {
        return { ok: true, text: async () => quoteLine(), arrayBuffer: async () => new TextEncoder().encode(quoteLine()).buffer };
      }
      if (target.includes('stock/get?secid=1.000001')) {
        return { ok: true, text: async () => JSON.stringify({ data: {
          f135: 0, f136: 0, f137: 0, f138: 0, f139: 0, f140: 0,
        } }) };
      }
      throw new Error('test source unavailable');
    });

    const snapshot = await fetchArchiveSnapshot({}, {
      fetchImpl,
      currentTime: '2026-08-28T07:00:00.000Z',
      capturePhase: 'POST_CLOSE_OFFICIAL',
      loadPriorTurnover: async () => [],
    });

    expect(snapshot.datasets.mainFundFlow.status).toBe('MISSING');
    expect(snapshot.datasets.mainFundFlow.values.mainNetDirection).toBe('MISSING');
    expect(snapshot.datasets.mainFundFlow.reason).toBe('MAIN_FUND_FLOW_OBSERVED_AT_MISSING');
  });

  it('keeps a timestamped all-zero archive response as a confirmed flat observation', async () => {
    const fetchImpl = vi.fn(async (url) => {
      const target = String(url);
      if (target.includes('qt.gtimg.cn/q=')) {
        return { ok: true, text: async () => quoteLine(), arrayBuffer: async () => new TextEncoder().encode(quoteLine()).buffer };
      }
      if (target.includes('stock/get?secid=1.000001')) {
        return { ok: true, text: async () => JSON.stringify({ data: {
          f135: 0, f136: 0, f137: 0, f138: 0, f139: 0, f140: 0, f86: 1787900400,
        } }) };
      }
      throw new Error('test source unavailable');
    });

    const snapshot = await fetchArchiveSnapshot({}, {
      fetchImpl,
      currentTime: '2026-08-28T07:00:00.000Z',
      capturePhase: 'POST_CLOSE_OFFICIAL',
      loadPriorTurnover: async () => [],
    });

    expect(snapshot.datasets.mainFundFlow).toMatchObject({
      status: 'READY',
      valueState: 'CONFIRMED_FLAT',
      observedAt: '2026-08-28T07:00:00.000Z',
      tradingDate: '2026-08-28',
      qualityFlags: ['CONFIRMED_FLAT'],
      values: {
        valueState: 'CONFIRMED_FLAT',
        mainNetDirection: 'FLAT',
        superLargeNetDirection: 'FLAT',
      },
    });
  });

  it('keeps main fund flow missing and does not request it before 15:00 Asia/Shanghai', async () => {
    const fetchImpl = vi.fn(async (url) => {
      if (String(url).includes('qt.gtimg.cn/q=')) {
        return { ok: true, text: async () => quoteLine(), arrayBuffer: async () => new TextEncoder().encode(quoteLine()).buffer };
      }
      throw new Error('test source unavailable');
    });

    const snapshot = await fetchArchiveSnapshot({}, {
      fetchImpl,
      currentTime: '2026-08-25T06:59:59.999Z',
      loadPriorTurnover: async () => [],
    });

    expect(fetchImpl.mock.calls.some(([url]) => String(url).includes('stock/get?secid=1.000001'))).toBe(false);
    expect(snapshot.datasets.mainFundFlow).toMatchObject({
      status: 'MISSING',
      capturePhase: 'INTRADAY',
      reason: 'MAIN_FUND_FLOW_POST_CLOSE_REQUIRED',
    });
  });

  it('uses the archive index list and does not depend on LLM modules', () => {
    expect(buildArchiveMarketQuoteQuery()).toBe(ARCHIVE_MARKET_ASSETS.map(asset => asset.code).join(','));

    const source = readFileSync(resolve('.', 'src/services/archiveDataFetcher.js'), 'utf8');
    expect(source).not.toMatch(/utils[\\/]ai|market-snapshot|market-data/);
    expect(source).not.toContain('market_quant_snapshots');
  });

  it('returns an archive-only snapshot with explicit missing datasets and no injection text', async () => {
    const fetchImpl = vi.fn(async (url) => {
      if (String(url).includes('qt.gtimg.cn/q=')) {
        return {
          ok: true,
          text: async () => quoteLine(),
          arrayBuffer: async () => new TextEncoder().encode(quoteLine()).buffer,
        };
      }
      throw new Error('test source unavailable');
    });

    const snapshot = await fetchArchiveSnapshot({}, {
      fetchImpl,
      loadPriorTurnover: async () => [],
    });

    expect(snapshot.schemaVersion).toBe('archive_snapshot.v1');
    expect(snapshot).not.toHaveProperty('text');
    expect(snapshot).not.toHaveProperty('marketText');
    expect(Object.keys(snapshot.datasets)).toEqual([
      'market',
      'breadth',
      'turnover',
      'mainFundFlow',
      'sectorFlow',
      'macro',
    ]);
    expect(snapshot.datasets.market.values.assets).toEqual(expect.arrayContaining([
      expect.objectContaining({ marketCode: 'sh000001', name: '上证指数', status: 'READY' }),
      expect.objectContaining({ marketCode: 'sz399001', status: 'MISSING' }),
    ]));
    expect(snapshot.datasets).not.toHaveProperty('northbound');
    expect(snapshot.datasets.breadth.status).toBe('MISSING');
    expect(snapshot.datasets.macro.status).toBe('MISSING');
  });

  it('requests 120 daily, weekly, and monthly K-line facts for complete moving-average windows', async () => {
    const fetchImpl = vi.fn(async (url) => {
      const target = String(url);
      if (target.includes('qt.gtimg.cn/q=')) {
        return { ok: true, text: async () => quoteLine(), arrayBuffer: async () => new TextEncoder().encode(quoteLine()).buffer };
      }
      if (target.includes('/minute/query')) {
        return { ok: true, text: async () => JSON.stringify({ data: { sh000001: { data: { data: ['0930 3800', '1500 3810'] } } } }) };
      }
      if (target.includes('/kline/kline')) {
        const period = ['day', 'week', 'month'].find(value => target.includes(`sh000001,${value},,,120`));
        return { ok: true, text: async () => JSON.stringify({ data: { sh000001: { [period]: [
          ['2026-08-01', '3800', '3810', '3820', '3790', '1000'],
          ['2026-08-02', '3810', '3820', '3830', '3800', '1100'],
        ] } } }) };
      }
      throw new Error('test source unavailable');
    });

    const snapshot = await fetchArchiveSnapshot({}, { fetchImpl, loadPriorTurnover: async () => [] });

    expect(Object.keys(snapshot.datasets.market.values.klines)).toEqual(['day', 'week', 'month']);
    for (const period of ['day', 'week', 'month']) {
      expect(snapshot.datasets.market.values.klines[period][0]).toMatchObject({ code: 'sh000001', period, count: 120, status: 'READY' });
    }
  });

  it('captures flat, limit-up, and limit-down counts in the breadth dataset', async () => {
    const fetchImpl = vi.fn(async (url) => {
      if (String(url).includes('qt.gtimg.cn/q=')) {
        return { ok: true, text: async () => quoteLine(), arrayBuffer: async () => new TextEncoder().encode(quoteLine()).buffer };
      }
      if (String(url).includes('ulist.np/get')) {
        return {
          ok: true,
          text: async () => JSON.stringify({ data: { diff: [{ f104: 100, f105: 50, f106: 10, f107: 8, f108: 2 }] } }),
        };
      }
      if (String(url).includes('getStockCountChanges')) {
        return {
          ok: true,
          text: async () => JSON.stringify({ data: { ydlist: [{ t: 4, ct: 97 }, { t: 8, ct: 1 }] } }),
        };
      }
      throw new Error('test source unavailable');
    });

    const snapshot = await fetchArchiveSnapshot({}, { fetchImpl, loadPriorTurnover: async () => [] });

    expect(snapshot.datasets.breadth.values).toMatchObject({
      upCount: 100,
      downCount: 50,
      flatCount: 10,
      totalCount: 160,
      limitUpCount: 97,
      limitDownCount: 1,
    });
    expect(snapshot.datasets.breadth.status).toBe('DEGRADED');
    expect(fetchImpl.mock.calls.some(([url]) => String(url).includes('0.899050'))).toBe(true);
  });

  it('prefers the intraday Tonghuashun breadth distribution and records its observed time', async () => {
    const payload = {
      status_code: 0,
      data: {
        point_key_list: [
          { key: 'date' }, { key: 'deuce' }, { key: 'limit_up_count' }, { key: 'limit_down_count' },
          { key: 'down_lv1' }, { key: 'down_lv2' }, { key: 'down_lv3' }, { key: 'down_lv4' },
          { key: 'up_lv1' }, { key: 'up_lv2' }, { key: 'up_lv3' }, { key: 'up_lv4' },
        ],
        point_list: [['202607101500', '9', '10', '11', '12', '13', '14', '15', '16', '17', '18', '19']],
      },
    };
    const fetchImpl = vi.fn(async (url) => {
      if (String(url).includes('qt.gtimg.cn/q=')) {
        return { ok: true, text: async () => quoteLine(), arrayBuffer: async () => new TextEncoder().encode(quoteLine()).buffer };
      }
      if (String(url).includes('eq.10jqka.com.cn/open/api/quote_review/rise_fall/v1/chart')) {
        return { ok: true, text: async () => JSON.stringify(payload) };
      }
      throw new Error('test source unavailable');
    });

    const snapshot = await fetchArchiveSnapshot({}, { fetchImpl, loadPriorTurnover: async () => [] });

    expect(snapshot.datasets.breadth).toMatchObject({
      status: 'READY',
      asOf: '2026-07-10T15:00:00+08:00',
      values: {
        upCount: 80,
        downCount: 65,
        flatCount: 9,
        limitUpCount: 10,
        limitDownCount: 11,
        breadthScope: '沪深京A股（含ST）',
        sourceStatus: 'intraday_latest_point',
      },
    });
    expect(fetchImpl.mock.calls.some(([url]) => String(url).includes('ulist.np/get'))).toBe(false);
  });

  it('uses the latest Tonghuashun distribution point and counts limit stocks in breadth totals', () => {
    const payload = {
      status_code: 0,
      data: {
        point_key_list: [
          { key: 'date' }, { key: 'deuce' }, { key: 'limit_up_count' }, { key: 'limit_down_count' },
          { key: 'down_lv1' }, { key: 'down_lv2' }, { key: 'down_lv3' }, { key: 'down_lv4' },
          { key: 'up_lv1' }, { key: 'up_lv2' }, { key: 'up_lv3' }, { key: 'up_lv4' },
        ],
        point_list: [
          ['202607101459', '8', '9', '10', '11', '12', '13', '14', '15', '16', '17', '18'],
          ['202607101500', '9', '10', '11', '12', '13', '14', '15', '16', '17', '18', '19'],
        ],
      },
    };

    expect(parseTonghuashunBreadth(payload, '2026-07-10')).toMatchObject({
      observedAt: '2026-07-10T15:00:00+08:00',
      upCount: 80,
      downCount: 65,
      flatCount: 9,
      limitUpCount: 10,
      limitDownCount: 11,
    });
  });

  it('保存完整行业列表，供后续按行业重建跨日资金流趋势', async () => {
    const fetchImpl = vi.fn(async (url) => {
      const target = String(url);
      if (target.includes('qt.gtimg.cn/q=')) {
        return { ok: true, text: async () => quoteLine(), arrayBuffer: async () => new TextEncoder().encode(quoteLine()).buffer };
      }
      if (target.includes('clist/get')) {
        return { ok: true, text: async () => JSON.stringify({ data: { total: 2, diff: [
          { f12: 'BK01', f14: '电子', f3: 2.3, f62: 860000000, f184: 1.2, f204: '某公司', f205: '000001' },
          { f12: 'BK02', f14: '银行', f3: -0.8, f62: -420000000, f184: -0.7, f204: '某银行', f205: '600001' },
        ] } }) };
      }
      throw new Error('test source unavailable');
    });

    const snapshot = await fetchArchiveSnapshot({}, { fetchImpl, loadPriorTurnover: async () => [] });

    expect(snapshot.datasets.sectorFlow.values).toMatchObject({
      totalSectors: 2,
      sectorSnapshotComplete: true,
    });
    expect(snapshot.datasets.sectorFlow.values.sectors).toHaveLength(2);
    expect(snapshot.datasets.sectorFlow.values.sectors[0]).toMatchObject({ code: 'BK01', name: '电子', mainNetInflowYi: 8.6 });
  });

  it('使用支持跨域的延迟行业资金流端点进行收盘归档采集', async () => {
    const fetchImpl = vi.fn(async (url) => {
      const target = String(url);
      if (target.includes('qt.gtimg.cn/q=')) {
        const quote = quoteLine();
        return {
          ok: true,
          text: async () => quote,
          arrayBuffer: async () => new TextEncoder().encode(quote).buffer,
        };
      }
      if (target.includes('/api/qt/clist/get?')) {
        if (target.includes('push2delay.eastmoney.com')) {
          return {
            ok: true,
            text: async () => JSON.stringify({
              rc: 0,
              data: {
                total: 1,
                diff: [{
                  f12: 'BK01',
                  f14: '电子',
                  f3: 1.2,
                  f62: 860000000,
                  f184: 1.2,
                  f204: '某公司',
                  f205: '000001',
                  f124: 1788252000,
                }],
              },
            }),
          };
        }
        return { ok: false, status: 502, text: async () => '' };
      }
      throw new Error('test source unavailable');
    });

    const snapshot = await fetchArchiveSnapshot({}, {
      fetchImpl,
      currentTime: '2026-09-01T10:54:04.000Z',
      capturePhase: 'POST_CLOSE_OFFICIAL',
      loadPriorTurnover: async () => [],
    });

    expect(snapshot.datasets.sectorFlow).toMatchObject({
      status: 'READY',
      values: { totalSectors: 1, sectorSnapshotComplete: true },
    });
    expect(fetchImpl.mock.calls.some(([url]) => String(url).includes('push2delay.eastmoney.com/api/qt/clist/get'))).toBe(true);
    expect(fetchImpl.mock.calls.some(([url]) => String(url).includes('push2.eastmoney.com/api/qt/clist/get'))).toBe(false);
  });

  it('保留成交额历史日期并按时间正序生成详情趋势序列', async () => {
    const fetchImpl = vi.fn(async (url) => {
      if (String(url).includes('qt.gtimg.cn/q=')) {
        return { ok: true, text: async () => quoteLine(), arrayBuffer: async () => new TextEncoder().encode(quoteLine()).buffer };
      }
      throw new Error('test source unavailable');
    });

    const snapshot = await fetchArchiveSnapshot({}, {
      fetchImpl,
      loadPriorTurnover: async () => [
        { dayKey: '2026-08-04', value: 22135.92 },
        { dayKey: '2026-08-03', value: 19973.86 },
      ],
    });

    expect(snapshot.datasets.turnover.values.turnoverSeries).toEqual([
      { date: '2026-08-03', value: 19973.86 },
      { date: '2026-08-04', value: 22135.92 },
      { date: '当日', value: 10000 },
    ]);
  });
});
