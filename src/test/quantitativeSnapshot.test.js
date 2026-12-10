import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  calculateBreadthFeatures,
  calculateTurnoverFeatures,
  buildQuantitativeEvidenceEnvelopes,
  createDisabledQuantitativeSnapshot,
  createMacroIndicatorRecord,
  createDatasetStatus,
  deriveDatasetStaleAfter,
  fetchMacroSnapshot,
  fetchSectorFlowSnapshot,
  SECTOR_FLOW_URL,
  fetchQuantitativeSnapshot,
  finalizeDatasetFreshness,
  formatQuantitativeSnapshot,
  parseLprReport,
  parseMacroPublication,
  parsePbcMacroReport,
} from '../utils/ai/market-snapshot';
import { createMainFundFlowDataset } from '../utils/ai/main-fund-flow';
import { fetchJsonWithProxyFallback } from '../utils/ai/proxy';
import { HANDLER_MAP } from '../utils/ai/tools/handlers';

const SECTOR_OBSERVED_AT = '2026-08-13T06:59:58.000Z';
const SECTOR_EPOCH_SECONDS = 1786604398;

const wrappedJsonResponse = payload => ({
  ok: true,
  json: async () => ({ contents: JSON.stringify(payload) }),
  text: async () => JSON.stringify({ contents: JSON.stringify(payload) }),
});

const stubQuantitativeSources = ({ includeSectorTimestamp = true, pendingMainFundFlow = false } = {}) => {
  const fetchSpy = vi.fn().mockImplementation(async (url, init = {}) => {
    let target = url;
    try {
      target = new URL(url).searchParams.get('url') || url;
    } catch {
      target = url;
    }

    if (target.includes('/api/qt/clist/get?')) {
      const sector = {
        f12: 'BK01', f14: 'Technology', f3: '1.5', f62: '100000000', f184: '2',
        f204: 'Leader', f205: '000001',
      };
      if (includeSectorTimestamp) sector.f124 = SECTOR_EPOCH_SECONDS;
      return wrappedJsonResponse({ data: { diff: [sector], total: 1 } });
    }
    if (target.includes('/api/qt/stock/get?')) {
      if (pendingMainFundFlow && target.includes('secid=1.000001')) {
        return new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => {
            const error = new Error('main fund flow fixture aborted');
            error.name = 'AbortError';
            reject(error);
          }, { once: true });
        });
      }
      return wrappedJsonResponse({ data: { f135: 1, f136: 2, f137: 3, f138: 4, f139: 5, f140: 6 } });
    }
    if (target.includes('RPT_ECONOMY_CPI')) {
      return wrappedJsonResponse({ result: { data: [{ NATIONAL_SAME: 1, REPORT_DATE: '2026-07' }] } });
    }
    if (target.includes('RPT_ECONOMY_PMI')) {
      return wrappedJsonResponse({ result: { data: [{ PMI_GR: 50, REPORT_DATE: '2026-07' }] } });
    }
    return { ok: false, status: 404 };
  });
  vi.stubGlobal('fetch', fetchSpy);
  return fetchSpy;
};

describe('quantitative market snapshot', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('uses Eastmoney sector f124 as observedAt and anchors its TTL to source time', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-13T07:00:00.000Z'));
    const fetchSpy = stubQuantitativeSources();

    const snapshot = await fetchQuantitativeSnapshot({}, { marketEnabled: false });
    const sectorFlow = snapshot.datasets.sectorFlow;
    const evidence = buildQuantitativeEvidenceEnvelopes(snapshot)
      .find(item => item.data?.dataset === 'sectorFlow');

    expect(sectorFlow).toMatchObject({
      status: 'READY',
      observedAt: SECTOR_OBSERVED_AT,
      fetchedAt: '2026-08-13T07:00:00.000Z',
      effectiveAvailableAt: '2026-08-13T07:00:00.000Z',
      staleAfter: '2026-08-13T07:14:58.000Z',
      reason: null,
    });
    expect(evidence).toMatchObject({
      status: 'READY', observedAt: SECTOR_OBSERVED_AT,
      staleAfter: '2026-08-13T07:14:58.000Z', reason: null,
    });
    expect(fetchSpy.mock.calls.some(([url]) => (
      decodeURIComponent(decodeURIComponent(url)).includes('/api/qt/clist/get?')
      && decodeURIComponent(decodeURIComponent(url)).includes('fields=f12,f14,f2,f3,f62,f184,f204,f205,f206,f124')
    ))).toBe(true);
  });

  it('uses the primary Eastmoney sector ordering parameter and preserves diagnostic empty-row reasons', async () => {
    expect(SECTOR_FLOW_URL).toContain('push2delay.eastmoney.com');
    expect(SECTOR_FLOW_URL).not.toContain('push2.eastmoney.com');
    expect(SECTOR_FLOW_URL).toContain('fid=f62');
    expect(SECTOR_FLOW_URL).not.toContain('fid0=f62');

    const fetchSpy = vi.fn().mockImplementation(async url => {
      let target = url;
      try {
        target = new URL(url).searchParams.get('url') || url;
      } catch {
        target = url;
      }
      if (target.includes('/api/qt/clist/get?')) {
        return wrappedJsonResponse({ data: { diff: [], total: 0 } });
      }
      return { ok: false, status: 404 };
    });
    vi.stubGlobal('fetch', fetchSpy);

    const result = await fetchSectorFlowSnapshot({}, '2026-08-28T07:00:00.000Z');
    expect(result).toMatchObject({ status: 'MISSING', reason: 'SECTOR_FLOW_EMPTY_ROWS' });
  });

  it('skips error-shaped proxy JSON and continues to the next fallback', async () => {
    const fetchImpl = vi.fn(async url => {
      if (String(url).includes('allorigins.win')) {
        return { ok: true, json: async () => ({ contents: JSON.stringify({ success: false, error: 'keyless_legacy_url' }) }) };
      }
      if (String(url).includes('corsproxy.io')) {
        return { ok: true, json: async () => ({ success: false, error: 'forbidden' }) };
      }
      return { ok: true, json: async () => ({ rc: 0, data: { diff: [] } }) };
    });

    const result = await fetchJsonWithProxyFallback({}, 'https://example.test/source', { fetchImpl });
    expect(result.source).toBe('codetabs-raw');
    expect(result.data).toMatchObject({ rc: 0, data: { diff: [] } });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('keeps sector flow degraded when Eastmoney omits f124', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-13T07:00:00.000Z'));
    stubQuantitativeSources({ includeSectorTimestamp: false });

    const snapshot = await fetchQuantitativeSnapshot({}, { marketEnabled: false });
    const sectorFlow = snapshot.datasets.sectorFlow;
    const evidence = buildQuantitativeEvidenceEnvelopes(snapshot)
      .find(item => item.data?.dataset === 'sectorFlow');

    expect(sectorFlow).toMatchObject({
      status: 'DEGRADED', observedAt: null,
      reason: 'MISSING_OBSERVED_AT',
    });
    expect(evidence).toMatchObject({
      status: 'DEGRADED', observedAt: null, reason: 'MISSING_OBSERVED_AT',
    });
  });

  it('retains completed domains when one quantitative domain exceeds its budget', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-13T07:00:00.000Z'));
    const controller = new AbortController();
    const fetchSpy = stubQuantitativeSources({ pendingMainFundFlow: true });
    const pending = fetchQuantitativeSnapshot({}, {
      marketEnabled: false,
      signal: controller.signal,
      quantitativeTimeouts: {
        marketMs: 20,
        turnoverMs: 20,
        mainFundFlowMs: 20,
        macroMs: 40,
        sectorFlowMs: 40,
      },
    });
    const outcomePromise = Promise.race([
      pending.then(value => ({ kind: 'value', value }), error => ({ kind: 'error', error })),
      new Promise(resolve => setTimeout(() => resolve({ kind: 'timeout' }), 25)),
    ]);

    await vi.advanceTimersByTimeAsync(25);
    const outcome = await outcomePromise;
    if (outcome.kind !== 'value') controller.abort();

    expect(outcome.kind).toBe('value');
    expect(outcome.value.datasets).toMatchObject({
      market: { status: 'DISABLED' },
      turnover: { status: 'DISABLED' },
      mainFundFlow: {
        status: 'MISSING',
        reason: 'QUANTITATIVE_MAIN_FUND_FLOW_TIMEOUT',
      },
      macro: { status: 'DEGRADED' },
      sectorFlow: { status: 'READY' },
    });
    expect(outcome.value.datasets.macro.values.cpiYoY).toBe(1);
    expect(outcome.value.datasets.sectorFlow.values.totalSectors).toBe(1);
    expect(outcome.value.status).toBe('DEGRADED');
    expect(fetchSpy).toHaveBeenCalled();
  });

  it('keeps six raw main-flow amounts available for bounded context but excludes scores and actions', () => {
    const dataset = createMainFundFlowDataset({ data: {
      f135: 150, f136: 100, f137: 2, f138: 60, f139: 40, f140: -1,
    } }, 'proxy-a', '2026-08-20T08:00:00.000Z');
    expect(dataset).toMatchObject({
      domain: 'MAIN_FUND_FLOW', amountUnit: 'EASTMONEY_RAW_UNVERIFIED', amountContextUsable: true,
      scoreUsable: false, actionUsable: false,
    });
    const output = formatQuantitativeSnapshot({ datasets: { mainFundFlow: dataset } });
    expect(output).toContain('mainFundFlow: DEGRADED_CONTEXT_ONLY');
    expect(output).toContain('MAIN_FUND_FLOW_LIMITED_CONTEXT_ONLY');
    expect(output).toContain('mainInflow=150');
    expect(output).toContain('mainOutflow=100');
    expect(output).toContain('mainNetInflow=2');
    expect(output).toContain('superLargeInflow=60');
    expect(output).toContain('superLargeOutflow=40');
    expect(output).toContain('superLargeNetInflow=-1');
    expect(output).toContain('MAIN_FUND_FLOW_CONTEXT_ONLY');
    expect(output).not.toMatch(/mainNetAmount|superLargeNetAmount/);
  });

  it('publishes confirmed-flat main flow as READY evidence with explicit value semantics', () => {
    const dataset = createMainFundFlowDataset({ data: {
      f135: 0, f136: 0, f137: 0, f138: 0, f139: 0, f140: 0, f86: 1787900400,
    } }, 'proxy-a', '2026-08-28T07:00:01.000Z');
    const [evidence] = buildQuantitativeEvidenceEnvelopes({
      requestCompletedAt: '2026-08-28T07:00:01.000Z',
      datasets: {
        mainFundFlow: {
          ...dataset,
          staleAfter: '2026-08-28T07:15:00.000Z',
        },
      },
    });

    expect(evidence).toMatchObject({
      status: 'READY',
      valueState: 'CONFIRMED_FLAT',
      qualityFlags: ['CONFIRMED_FLAT'],
      data: {
        dataset: 'mainFundFlow',
        values: { valueState: 'CONFIRMED_FLAT', mainNetDirection: 'FLAT' },
      },
    });
  });

  it('LLM采集链路不依赖数据归档中心代码或归档集合', () => {
    for (const path of ['src/utils/ai/market-data.js', 'src/utils/ai/market-snapshot.js']) {
      const source = readFileSync(resolve('.', path), 'utf8');
      expect(source).not.toMatch(/services[\\/]archive|components[\\/]DataArchive|archiveDataFetcher|data_archive_days/);
      expect(source).not.toMatch(/candidates\.push\(\{\s*source:\s*['"]direct['"]/);
    }
  });

  it('precomputes market breadth ratios and limit counts from the LLM-owned breadth input', () => {
    expect(calculateBreadthFeatures(3000, 1000, 4000, 120, 3)).toEqual({
      upCount: 3000,
      downCount: 1000,
      totalCount: 4000,
      upRatio: 0.75,
      downRatio: 0.25,
      breadthRatio: 0.5,
      breadthStatus: '上涨占优',
      limitUpCount: 120,
      limitDownCount: 3,
      limitCountsStatus: 'READY',
    });
  });

  it('precomputes VR from today turnover and the five prior completed sessions', () => {
    expect(calculateTurnoverFeatures(1200, [800, 900, 1000, 1100, 1200])).toMatchObject({
      status: 'DEGRADED',
      todayTurnoverYi: 1200,
      average5TurnoverYi: 1000,
      vr: 1.2,
      prior20TurnoverYi: [800, 900, 1000, 1100, 1200],
    });
  });

  it('also exposes the precomputed 20-day turnover series and average', () => {
    const history = Array.from({ length: 20 }, (_, index) => 800 + index * 20);
    const result = calculateTurnoverFeatures(1300, history);
    expect(result).toMatchObject({
      status: 'READY',
      average5TurnoverYi: 840,
      average20TurnoverYi: 990,
      prior20TurnoverYi: history,
    });
    expect(result.turnoverSeries).toHaveLength(21);
    expect(result.turnoverSeries[0]).toEqual({ date: '前20日', value: 1180 });
    expect(result.turnoverSeries.at(-2)).toEqual({ date: '前1日', value: 800 });
    expect(result.turnoverSeries.at(-1)).toEqual({ date: '当日', value: 1300 });
  });

  it('does not invent VR when the prior turnover history is incomplete', () => {
    expect(calculateTurnoverFeatures(1200, [800, 900])).toMatchObject({
      status: 'MISSING',
      vr: null,
      average5TurnoverYi: null,
    });
  });

  it('formats missing and degraded datasets as explicit LLM evidence gaps', () => {
    const snapshot = {
      schemaVersion: 'quantitative_snapshot.v1',
      asOf: '2026-08-03T15:00:00+08:00',
      fetchedAt: '2026-08-03T15:00:03+08:00',
      datasets: {
        turnover: createDatasetStatus('READY', {
          source: 'Tencent',
          values: { todayTurnoverYi: 1200, average5TurnoverYi: 1000, vr: 1.2 },
        }),
        mainFundFlow: createMainFundFlowDataset({ data: {
          f135: 150, f136: 100, f137: 2, f138: 60, f139: 40, f140: -1,
        } }, 'proxy-a', '2026-08-03T15:00:03+08:00'),
        macro: createDatasetStatus('DEGRADED', { reason: 'M2 and social financing unavailable' }),
      },
    };

    const output = formatQuantitativeSnapshot(snapshot);

    expect(output).toContain('quantitative_snapshot.v1');
    expect(output).toContain('mainFundFlow: DEGRADED_CONTEXT_ONLY');
    expect(output).toContain('MAIN_FUND_FLOW_CONTEXT_ONLY');
    expect(output).not.toContain('northbound:');
    expect(output).toContain('macro: DEGRADED');
    expect(output).toContain('M2 and social financing unavailable');
    expect(output).toContain('【程序预计算】turnover');
    expect(output).toContain('【程序预计算】vr=1.2');
  });

  it('keeps the human-readable market summary behind the snapshot evidence contract', () => {
    const output = formatQuantitativeSnapshot({
      datasets: {
        market: createDatasetStatus('DEGRADED', {
          reason: 'MISSING_BREADTH_OBSERVED_AT',
          values: { assets: [{ code: 'sh000001', cur: 3000 }] },
        }),
      },
      marketText: '上证指数: 3000 (+0.20%)',
    });

    expect(output).toContain('【MARKET_TEXT_SUMMARY】datasetStatus=DEGRADED');
    expect(output).toContain('仅作可读摘要；必须以对应结构化证据的 READY 和时效字段为准');
    expect(output).toContain('上证指数: 3000 (+0.20%)');
  });

  it('anchors implicit dataset expiry to source observation time, not fetch time', () => {
    const staleAfter = deriveDatasetStaleAfter({
      observedAt: '2026-08-13T07:00:00.000Z',
      fetchedAt: '2026-08-14T03:00:00.000Z',
      ttlMs: 15 * 60 * 1000,
    });

    expect(staleAfter).toBe('2026-08-13T07:15:00.000Z');
  });

  it('marks a ready dataset stale before direct snapshot text injection', () => {
    const finalized = finalizeDatasetFreshness(
      createDatasetStatus('READY', {
        observedAt: '2026-08-13T07:00:00.000Z',
        fetchedAt: '2026-08-14T03:00:00.000Z',
      }),
      { ttlMs: 15 * 60 * 1000, now: '2026-08-14T03:00:01.000Z' },
    );

    expect(finalized.status).toBe('STALE');
    expect(finalized.reason).toBe('DATASET_STALE_BY_SOURCE_OBSERVATION_TIME');
  });

  it('marks a ready dataset stale at the exact staleAfter boundary', () => {
    const finalized = finalizeDatasetFreshness(
      createDatasetStatus('READY', {
        observedAt: '2026-08-13T07:00:00.000Z',
        fetchedAt: '2026-08-13T07:00:01.000Z',
        staleAfter: '2026-08-13T07:15:00.000Z',
      }),
      { ttlMs: 15 * 60 * 1000, now: '2026-08-13T07:15:00.000Z' },
    );

    expect(finalized).toMatchObject({
      status: 'STALE', reason: 'DATASET_STALE_BY_SOURCE_OBSERVATION_TIME',
    });
  });

  it('parses official PBC macro and LPR reports before model injection', () => {
    const macro = parsePbcMacroReport(
      '<p>社会融资规模存量为462.06万亿元，同比增长7.4%。社会融资规模增量累计为20.84万亿元。广义货币(M2)余额356.71万亿元,同比增长8%。</p>',
      'PBC official',
      '2026年上半年金融统计数据报告',
    );
    const lpr = parseLprReport(
      '<p>2026年7月20日，1年期LPR为3.0％，5年期以上LPR为3.5％。</p>',
      'PBC official LPR',
      '2026年7月20日LPR公告',
    );

    expect(macro.values).toMatchObject({
      m2YoY: 8,
      socialFinancingStockYoY: 7.4,
      socialFinancingIncrementWanYi: 20.84,
    });
    expect(lpr.values).toEqual({ lpr1Y: 3, lpr5Y: 3.5 });
  });

  it('propagates PBC source publication dates without treating report periods as publication dates', async () => {
    const fetchedAt = '2026-08-28T00:00:00.000Z';
    const macroIndex = '<font><a href="https://example.test/pbc-macro">2026年7月金融统计数据报告</a></font><span class="hui12">2026-08-14</span>';
    const lprIndex = '<font><a href="https://example.test/pbc-lpr">2026年8月20日贷款市场报价利率（LPR）公告</a></font><span class="hui12">2026-08-20</span>';
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async url => {
      let target = url;
      try {
        target = new URL(url).searchParams.get('url') || url;
      } catch {
        target = url;
      }

      if (target.includes('RPT_ECONOMY_CPI')) {
        return wrappedJsonResponse({ result: { data: [{ NATIONAL_SAME: 1.8, REPORT_DATE: '2026-07' }] } });
      }
      if (target.includes('RPT_ECONOMY_PMI')) {
        return wrappedJsonResponse({ result: { data: [{ PMI: 50.2, REPORT_DATE: '2026-07' }] } });
      }
      if (target.includes('/diaochatongjisi/116219/116225/index.html')) {
        return { ok: true, text: async () => JSON.stringify({ contents: macroIndex }) };
      }
      if (target === 'https://example.test/pbc-macro') {
        return { ok: true, text: async () => JSON.stringify({ contents: '<p>社会融资规模存量为462.06万亿元，同比增长7.4%。社会融资规模增量累计为20.84万亿元。广义货币(M2)余额356.71万亿元,同比增长8%。</p>' }) };
      }
      if (target.includes('/zhengcehuobisi/125207/125213/125440/3876551/index.html')) {
        return { ok: true, text: async () => JSON.stringify({ contents: lprIndex }) };
      }
      if (target === 'https://example.test/pbc-lpr') {
        return { ok: true, text: async () => JSON.stringify({ contents: '<p>2026年8月20日，1年期LPR为3.0%，5年期以上LPR为3.5%。</p>' }) };
      }
      return { ok: false, status: 404 };
    }));

    const result = await fetchMacroSnapshot({ proxyMode: 'allorigins' }, fetchedAt);
    const macroIndicator = result.values.indicators.m2YoY;
    const lprIndicator = result.values.indicators.lpr1Y;

    expect(macroIndicator).toMatchObject({
      status: 'READY',
      value: 8,
      observationPeriod: '2026年7月金融统计数据报告',
      sourceDate: '2026-08-14',
      publishedAt: '2026-08-14T07:00:00.000Z',
      publicationTimeGranularity: 'DATE',
      fetchedAt,
      effectiveAvailableAt: fetchedAt,
      qualityFlags: expect.arrayContaining(['SOURCE_PUBLICATION_DATE_ONLY']),
    });
    expect(macroIndicator.publishedAt).not.toBe(fetchedAt);
    expect(macroIndicator.reason).not.toBe('MISSING_SOURCE_PUBLICATION_TIME');
    expect(lprIndicator).toMatchObject({
      status: 'READY',
      sourceDate: '2026-08-20',
      publishedAt: '2026-08-20T07:00:00.000Z',
      publicationTimeGranularity: 'DATE',
      qualityFlags: expect.arrayContaining(['SOURCE_PUBLICATION_DATE_ONLY']),
    });
  });

  it('keeps report-period-only PBC data degraded when no publication date is available', () => {
    const fetchedAt = '2026-08-28T00:00:00.000Z';
    const macro = parsePbcMacroReport(
      '<p>社会融资规模存量为462.06万亿元，同比增长7.4%。社会融资规模增量累计为20.84万亿元。广义货币(M2)余额356.71万亿元,同比增长8%。</p>',
      'PBC official',
      '2026年7月金融统计数据报告',
    );
    const indicator = createMacroIndicatorRecord({
      value: macro.values.m2YoY,
      unit: '%',
      source: macro.source,
      observationPeriod: macro.reportDate,
      sourceDate: macro.sourceDate,
      publishedAt: macro.publishedAt,
      publicationTimeGranularity: macro.publicationTimeGranularity,
      fetchedAt,
    });

    expect(macro).toMatchObject({ reportDate: '2026年7月金融统计数据报告', sourceDate: null, publishedAt: null });
    expect(indicator).toMatchObject({
      status: 'DEGRADED',
      observationPeriod: '2026年7月金融统计数据报告',
      publishedAt: null,
      fetchedAt,
      effectiveAvailableAt: fetchedAt,
      reason: 'MISSING_SOURCE_PUBLICATION_TIME',
      qualityFlags: expect.arrayContaining(['MISSING_SOURCE_PUBLICATION_TIME']),
    });
    expect(indicator.publishedAt).not.toBe(indicator.effectiveAvailableAt);
  });

  it('reads explicit PBC article publication timestamps for macro and LPR reports', () => {
    const macro = parsePbcMacroReport(
      '<head><meta name="createDate" content="2026-08-14 16:32:18" /></head><span id="shijian">2026-08-14 16:30:05</span><p>社会融资规模存量为463.27万亿元，同比增长7.4%。社会融资规模增量累计为22.25万亿元。广义货币(M2)余额356.71万亿元,同比增长8%。</p>',
      'PBC official',
      '2026年7月金融统计数据报告',
      '2026-08-14',
    );
    const lpr = parseLprReport(
      '<head><meta name="createDate" content="2026-08-20 09:00:14" /></head><span id="shijian">2026-08-20 09:00:00</span><p>2026年8月20日，1年期LPR为3.0%，5年期以上LPR为3.5%。</p>',
      'PBC official LPR',
      '2026年8月20日贷款市场报价利率（LPR）公告',
      '2026-08-20',
    );

    expect(macro).toMatchObject({
      sourceDate: '2026-08-14',
      publishedAt: '2026-08-14T08:30:05.000Z',
      publicationTimeGranularity: 'TIMESTAMP',
    });
    expect(lpr).toMatchObject({
      sourceDate: '2026-08-20',
      publishedAt: '2026-08-20T01:00:00.000Z',
      publicationTimeGranularity: 'TIMESTAMP',
    });
  });

  it('prefers a timestamped publication field over a date-only publication field', () => {
    expect(parseMacroPublication({
      PUBLISH_DATE: '2026-08-09',
      PUBLISH_TIME: '2026-08-09 09:30:00',
    })).toEqual({
      publishedAt: '2026-08-09T01:30:00.000Z',
      publicationTimeGranularity: 'TIMESTAMP',
    });
  });

  it('labels every quantitative domain when the user disables the radar', () => {
    const snapshot = createDisabledQuantitativeSnapshot();
    expect(snapshot.text).toContain('market: DISABLED');
    expect(snapshot.text).toContain('mainFundFlow: DISABLED');
    expect(snapshot.text).not.toContain('northbound:');
    expect(snapshot.text).not.toContain('northboundDailyTurnover:');
    expect(snapshot.text).toContain('sectorFlow: DISABLED');
  });

  it('executes model-side JavaScript calculations in the worker', async () => {
    let workerSource = '';

    vi.stubGlobal('Blob', class FakeBlob {
      constructor(parts) {
        workerSource = parts.join('');
      }
    });
    vi.stubGlobal('URL', {
      createObjectURL: vi.fn(() => 'blob:test'),
      revokeObjectURL: vi.fn(),
    });
    vi.stubGlobal('Worker', class FakeWorker {
      onmessage = null;
      onerror = null;

      postMessage() {
        expect(workerSource).toContain('return 2 + 3');
        this.onmessage?.({ data: { success: true, result: 5 } });
      }

      terminate() {}
    });

    try {
      const result = await HANDLER_MAP.get('execute_javascript')({
        args: { code: 'return 2 + 3', reasoning: 'unit test' },
      });

      expect(result.output).toContain('【LLM计算】');
      expect(result.output).toContain('5');
      expect(result.output).not.toContain('计算工具已禁用');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
