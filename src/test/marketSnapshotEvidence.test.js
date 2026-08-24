// 绕过工具通道的量化行情快照也必须注入结构化证据
import { describe, expect, it } from 'vitest';

// ---
import {
  buildQuantitativeEvidenceEnvelopes,
  createDatasetStatus,
  formatQuantitativeSnapshot,
} from '../utils/ai/market-snapshot';
import { createMainFundFlowDataset } from '../utils/ai/main-fund-flow';
import { validateEvidenceEnvelope } from '../utils/ai/evidence/normalize';
import { SSE_NORTHBOUND_DAILY_URL } from '../utils/ai/northbound-evidence';

describe('market snapshot evidence', () => {
  it('exposes mainFundFlow without populating the northbound dataset', () => {
    const mainFundFlow = createMainFundFlowDataset({ data: { f137: 1, f140: -1 } }, 'proxy-a', '2026-08-20T08:00:00.000Z');
    const snapshot = {
      fetchStartedAt: '2026-08-20T08:00:00.000Z',
      datasets: {
        mainFundFlow,
        northbound: createDatasetStatus('MISSING', {
          source: 'retired Eastmoney field mapping', reason: 'NORTHBOUND_SEMANTIC_MISMATCH',
        }),
      },
    };

    const evidence = buildQuantitativeEvidenceEnvelopes(snapshot);
    const flow = evidence.find(item => item.data?.dataset === 'mainFundFlow');
    const northbound = evidence.find(item => item.data?.dataset === 'northbound');

    expect(flow).toMatchObject({
      status: 'DEGRADED', unit: 'DIRECTION_ONLY', grain: 'main_fund_flow_direction',
      data: { values: expect.objectContaining({ mainNetDirection: 'INFLOW', superLargeNetDirection: 'OUTFLOW' }) },
    });
    expect(flow.data.values).not.toHaveProperty('mainNetAmount');
    expect(northbound).toMatchObject({ status: 'MISSING', grain: 'northbound_daily_flow' });
  });

  it('keeps official Northbound turnover as an activity dataset separate from net-flow evidence', () => {
    const snapshot = {
      fetchStartedAt: '2026-08-20T08:00:00.000Z',
      datasets: {
        northbound: createDatasetStatus('MISSING', {
          source: 'Eastmoney', sourceUrl: 'https://push2delay.eastmoney.com/',
          fetchedAt: '2026-08-20T08:00:00.000Z', reason: 'MISSING_UNVERIFIED_FIELD_SEMANTICS',
        }),
        northboundDailyTurnover: createDatasetStatus('DEGRADED', {
          source: 'SSE/SZSE official daily reports',
          sourceUrl: SSE_NORTHBOUND_DAILY_URL,
          fetchedAt: '2026-08-20T08:00:00.000Z', effectiveAvailableAt: '2026-08-20T08:00:00.000Z',
          staleAfter: '2026-08-21T20:00:00.000Z',
          values: { metric: 'NORTHBOUND_DAILY_TURNOVER', buyAmount: null, sellAmount: null, netFlow: null },
        }),
      },
    };

    const activity = buildQuantitativeEvidenceEnvelopes(snapshot)
      .find(item => item.data?.dataset === 'northboundDailyTurnover');
    const flow = buildQuantitativeEvidenceEnvelopes(snapshot)
      .find(item => item.data?.dataset === 'northbound');

    expect(activity).toMatchObject({
      status: 'DEGRADED', unit: 'CNY_YI_AND_WAN_TRADES', grain: 'northbound_daily_turnover',
      data: { values: { metric: 'NORTHBOUND_DAILY_TURNOVER', netFlow: null } },
    });
    expect(flow).toMatchObject({ unit: 'CNY_YI', grain: 'northbound_daily_flow', status: 'MISSING' });
  });

  it('builds and serializes one valid envelope per injected dataset', () => {
    const snapshot = {
      schemaVersion: 'quantitative_snapshot.v2',
      fetchStartedAt: '2026-08-13T07:00:00.000Z',
      datasets: {
        market: createDatasetStatus('READY', {
          source: 'Tencent', sourceUrl: 'https://qt.gtimg.cn/',
          observedAt: '2026-08-13T06:59:00.000Z', fetchedAt: '2026-08-13T07:00:00.000Z',
          effectiveAvailableAt: '2026-08-13T07:00:00.000Z', staleAfter: '2026-08-13T07:15:00.000Z',
          values: {
            upCount: 3000,
            downCount: 1800,
            totalCount: 4800,
            upRatio: 0.625,
            downRatio: 0.375,
            breadthRatio: 0.25,
            breadthStatus: '上涨占优',
            limitUpCount: null,
            limitDownCount: null,
            limitCountsStatus: 'MISSING',
            assets: [{
              code: '000001', marketCode: 'sh000001', name: '上证指数', cur: 3800,
              prevClose: 3780, open: 3790, high: 3810, low: 3770, pct: 0.53,
              observedAt: '2026-08-13T06:59:00.000Z', status: 'READY',
            }],
          },
        }),
        northbound: createDatasetStatus('MISSING', {
          source: 'Eastmoney', sourceUrl: 'https://push2delay.eastmoney.com/',
          fetchedAt: '2026-08-13T07:00:00.000Z', reason: 'MISSING_UNVERIFIED_FIELD_SEMANTICS',
        }),
      },
    };
    snapshot.evidence = buildQuantitativeEvidenceEnvelopes(snapshot);
    const text = formatQuantitativeSnapshot(snapshot);

    expect(snapshot.evidence).toHaveLength(4);
    snapshot.evidence.forEach(item => expect(validateEvidenceEnvelope(item).valid).toBe(true));
    expect(snapshot.evidence[0]).toMatchObject({
      evidenceType: 'MARKET_OBSERVATION', unit: 'declared_per_field', grain: 'market_asset_quote',
    });
    expect(snapshot.evidence[1]).toMatchObject({
      evidenceType: 'NUMERIC', rawOrDerived: 'DERIVED', methodVersion: 'market-breadth-features.v1',
    });
    expect(snapshot.evidence[2]).toMatchObject({
      evidenceType: 'NUMERIC', rawOrDerived: 'RAW', grain: 'market_limit_counts', status: 'MISSING',
    });
    expect(snapshot.evidence[3]).toMatchObject({
      evidenceType: 'NUMERIC', unit: 'CNY_YI', grain: 'northbound_daily_flow',
    });
    expect(text).toContain('STRUCTURED_EVIDENCE_ENVELOPES');
    expect(text).toContain('MISSING_UNVERIFIED_FIELD_SEMANTICS');
  });

  it('keeps each market asset and subdomain status independent from the degraded aggregate', () => {
    const observedAt = '2026-08-13T06:59:00.000Z';
    const fetchedAt = '2026-08-13T07:00:00.000Z';
    const snapshot = {
      schemaVersion: 'quantitative_snapshot.v2',
      fetchStartedAt: fetchedAt,
      datasets: {
        market: createDatasetStatus('READY', {
          source: 'Tencent + Eastmoney',
          sourceUrls: ['https://qt.gtimg.cn/q=sh000001,sz399001'],
          observedAt,
          fetchedAt,
          effectiveAvailableAt: fetchedAt,
          staleAfter: '2026-08-13T07:15:00.000Z',
          reason: '必需行情子域缺失：月K',
          values: {
            upCount: 3000,
            downCount: 1800,
            totalCount: 4800,
            upRatio: 0.625,
            downRatio: 0.375,
            breadthRatio: 0.25,
            breadthStatus: '上涨占优',
            limitUpCount: 80,
            limitDownCount: 2,
            limitCountsStatus: 'READY',
            assets: [
              { code: '000001', marketCode: 'sh000001', name: '上证指数', cur: 3800, prevClose: 3780, open: 3790, high: 3810, low: 3770, pct: 0.53, observedAt, status: 'READY' },
              { code: '399001', marketCode: 'sz399001', name: '深证成指', cur: 12000, prevClose: 11900, open: 11950, high: 12050, low: 11880, pct: 0.84, observedAt, status: 'READY' },
            ],
            intraday: [],
            klines: {
              day: [],
              week: [],
              month: [
                { code: 'sh000001', period: 'month', rows: [{ date: '2026-08-01', open: 3700, close: 3800, high: 3810, low: 3690, volume: 100 }], observedAt, status: 'READY', sourceUrl: 'https://ifzq.gtimg.cn/month/sh000001' },
                { code: 'sz399001', period: 'month', rows: [], status: 'MISSING', reason: '月K数据缺少有效行', sourceUrl: 'https://ifzq.gtimg.cn/month/sz399001' },
              ],
            },
          },
        }),
      },
    };

    const evidence = buildQuantitativeEvidenceEnvelopes(snapshot);
    const findEvidence = (dataset, code) => evidence.find(item => (
      item.data?.dataset === dataset && item.data?.values?.code === code
    ));

    expect(findEvidence('marketQuote', 'sh000001')).toMatchObject({
      status: 'READY', grain: 'market_asset_quote', observedAt,
    });
    expect(findEvidence('marketKline.month', 'sh000001')).toMatchObject({
      status: 'READY', grain: 'market_asset_kline_month',
    });
    expect(findEvidence('marketKline.month', 'sz399001')).toMatchObject({
      status: 'MISSING', grain: 'market_asset_kline_month', reason: '月K数据缺少有效行',
    });
    expect(evidence.find(item => item.data?.dataset === 'marketBreadth')).toMatchObject({
      status: 'DEGRADED', grain: 'market_breadth_snapshot', reason: 'MISSING_OBSERVED_AT',
    });
    expect(evidence.some(item => item.grain === 'multi_asset_quote_and_kline_snapshot')).toBe(false);
    evidence.forEach(item => expect(validateEvidenceEnvelope(item).valid).toBe(true));
  });

  it('does not mark timestamp-free intraday and K-line payloads READY', () => {
    const snapshot = {
      schemaVersion: 'quantitative_snapshot.v2',
      fetchStartedAt: '2026-08-13T07:00:00.000Z',
      datasets: {
        market: createDatasetStatus('READY', {
          source: 'Tencent',
          observedAt: '2026-08-13T06:59:00.000Z',
          fetchedAt: '2026-08-13T07:00:00.000Z',
          values: {
            intraday: [{ code: 'sh000001', points: [{ time: '10:00', price: 3800 }], status: 'READY' }],
            klines: { day: [{ code: 'sh000001', rows: [{ date: '2026-08-13', close: 3800 }], status: 'READY' }], week: [], month: [] },
          },
        }),
      },
    };

    const evidence = buildQuantitativeEvidenceEnvelopes(snapshot);
    expect(evidence.find(item => item.data?.dataset === 'marketIntraday')).toMatchObject({
      status: 'DEGRADED', observedAt: null, reason: 'MISSING_OBSERVED_AT',
    });
    expect(evidence.find(item => item.data?.dataset === 'marketKline.day')).toMatchObject({
      status: 'DEGRADED', observedAt: null, reason: 'MISSING_OBSERVED_AT',
    });
  });

  it('does not emit a READY market observation when freshness boundaries are missing', () => {
    const observedAt = '2026-08-13T06:59:00.000Z';
    const snapshot = {
      schemaVersion: 'quantitative_snapshot.v2',
      fetchStartedAt: '2026-08-13T07:00:00.000Z',
      datasets: {
        market: createDatasetStatus('READY', {
          source: 'Tencent', sourceUrl: 'https://qt.gtimg.cn/', observedAt,
          fetchedAt: '2026-08-13T07:00:00.000Z',
          values: {
            assets: [{
              code: '000001', marketCode: 'sh000001', cur: 3800, prevClose: 3780,
              open: 3790, high: 3810, low: 3770, pct: 0.53, observedAt, status: 'READY',
            }],
          },
        }),
      },
    };

    const marketQuote = buildQuantitativeEvidenceEnvelopes(snapshot)
      .find(item => item.data?.dataset === 'marketQuote');

    expect(marketQuote).toMatchObject({
      status: 'DEGRADED', evidenceType: 'NUMERIC', reason: 'MISSING_MARKET_FRESHNESS',
    });
  });

  it('degrades the base market envelope when observedAt lacks freshness boundaries', () => {
    const snapshot = {
      schemaVersion: 'quantitative_snapshot.v2',
      fetchStartedAt: '2026-08-13T07:00:00.000Z',
      datasets: {
        market: createDatasetStatus('READY', {
          source: 'Tencent', observedAt: '2026-08-13T06:59:00.000Z',
          fetchedAt: '2026-08-13T07:00:00.000Z', values: {},
        }),
      },
    };

    const baseMarket = buildQuantitativeEvidenceEnvelopes(snapshot)
      .find(item => item.data?.dataset === 'marketAvailability');

    expect(baseMarket).toMatchObject({
      status: 'DEGRADED', reason: 'MISSING_MARKET_FRESHNESS',
    });
  });

  it('does not leave a READY numeric dataset when freshness boundaries are missing', () => {
    const snapshot = {
      schemaVersion: 'quantitative_snapshot.v2',
      fetchStartedAt: '2026-08-13T07:00:00.000Z',
      datasets: {
        turnover: createDatasetStatus('READY', {
          source: 'Eastmoney',
          observedAt: '2026-08-13T06:59:00.000Z',
          fetchedAt: '2026-08-13T07:00:00.000Z',
          values: { todayTurnoverYi: 1234 },
        }),
      },
    };

    const turnover = buildQuantitativeEvidenceEnvelopes(snapshot)
      .find(item => item.data?.dataset === 'turnover');

    expect(turnover).toMatchObject({
      status: 'DEGRADED', evidenceType: 'NUMERIC', reason: 'MISSING_DATASET_FRESHNESS',
    });
  });

  it('does not widen a market child to READY when the parent freshness contract is incomplete', () => {
    const observedAt = '2026-08-13T06:59:00.000Z';
    const snapshot = {
      schemaVersion: 'quantitative_snapshot.v2',
      fetchStartedAt: '2026-08-13T07:00:00.000Z',
      requestCompletedAt: '2026-08-13T07:01:00.000Z',
      datasets: {
        market: createDatasetStatus('READY', {
          source: 'Tencent',
          observedAt,
          fetchedAt: '2026-08-13T07:00:00.000Z',
          values: {
            assets: [{
              code: '000001', marketCode: 'sh000001', cur: 3800, prevClose: 3780,
              open: 3790, high: 3810, low: 3770, pct: 0.53,
              observedAt,
              effectiveAvailableAt: '2026-08-13T07:00:00.000Z',
              staleAfter: '2026-08-13T07:15:00.000Z',
              status: 'READY',
            }, {
              code: '399001', marketCode: 'sz399001', status: 'MISSING',
            }],
          },
        }),
      },
    };

    const marketQuote = buildQuantitativeEvidenceEnvelopes(snapshot)
      .find(item => item.data?.dataset === 'marketQuote');

    expect(marketQuote).toMatchObject({
      status: 'DEGRADED', reason: 'MISSING_MARKET_FRESHNESS',
      qualityFlags: expect.arrayContaining(['MISSING_MARKET_FRESHNESS']),
    });
    expect(buildQuantitativeEvidenceEnvelopes(snapshot)
      .find(item => item.data?.dataset === 'marketQuote' && item.data.values.code === 'sz399001'))
      .toMatchObject({ status: 'MISSING' });
  });

  it('does not emit a READY market observation after its freshness boundary', () => {
    const observedAt = '2026-08-13T06:59:00.000Z';
    const snapshot = {
      schemaVersion: 'quantitative_snapshot.v2',
      fetchStartedAt: '2026-08-13T07:00:00.000Z',
      requestCompletedAt: '2026-08-13T07:16:00.000Z',
      datasets: {
        market: createDatasetStatus('DEGRADED', {
          source: 'Tencent', sourceUrl: 'https://qt.gtimg.cn/', observedAt,
          fetchedAt: '2026-08-13T07:00:00.000Z',
          effectiveAvailableAt: '2026-08-13T07:00:00.000Z',
          staleAfter: '2026-08-13T07:15:00.000Z',
          values: {
            assets: [{
              code: '000001', marketCode: 'sh000001', cur: 3800, prevClose: 3780,
              open: 3790, high: 3810, low: 3770, pct: 0.53, observedAt, status: 'READY',
            }],
          },
        }),
      },
    };

    const marketQuote = buildQuantitativeEvidenceEnvelopes(snapshot)
      .find(item => item.data?.dataset === 'marketQuote');

    expect(marketQuote).toMatchObject({
      status: 'STALE', evidenceType: 'MARKET_OBSERVATION', reason: 'MARKET_OBSERVATION_STALE',
    });
  });

  it('does not emit a READY market child at the exact freshness boundary', () => {
    const observedAt = '2026-08-13T06:59:00.000Z';
    const staleAt = '2026-08-13T07:15:00.000Z';
    const snapshot = {
      schemaVersion: 'quantitative_snapshot.v2',
      fetchStartedAt: '2026-08-13T07:00:00.000Z',
      requestCompletedAt: staleAt,
      datasets: {
        market: createDatasetStatus('READY', {
          source: 'Tencent', sourceUrl: 'https://qt.gtimg.cn/', observedAt,
          fetchedAt: '2026-08-13T07:00:00.000Z',
          effectiveAvailableAt: '2026-08-13T07:00:00.000Z', staleAfter: staleAt,
          values: {
            assets: [{
              code: '000001', marketCode: 'sh000001', cur: 3800, prevClose: 3780,
              open: 3790, high: 3810, low: 3770, pct: 0.53,
              observedAt, effectiveAvailableAt: '2026-08-13T07:00:00.000Z', staleAfter: staleAt,
              status: 'READY',
            }],
          },
        }),
      },
    };

    const marketQuote = buildQuantitativeEvidenceEnvelopes(snapshot)
      .find(item => item.data?.dataset === 'marketQuote');

    expect(marketQuote).toMatchObject({
      status: 'STALE', evidenceType: 'MARKET_OBSERVATION', reason: 'MARKET_OBSERVATION_STALE',
    });
  });

  it('uses a period-appropriate freshness window for historical K-lines', () => {
    const observedAt = '2026-08-13T07:00:00.000Z';
    const snapshot = {
      schemaVersion: 'quantitative_snapshot.v2',
      fetchStartedAt: observedAt,
      requestCompletedAt: '2026-08-13T08:00:00.000Z',
      datasets: {
        market: createDatasetStatus('READY', {
          source: 'Tencent', observedAt, fetchedAt: observedAt,
          effectiveAvailableAt: observedAt, staleAfter: '2026-08-13T07:15:00.000Z',
          values: {
            klines: {
              day: [{
                code: 'sh000001', period: 'day',
                rows: [{ date: '2026-08-13', open: 3800, close: 3810, high: 3820, low: 3790, volume: 100 }],
                observedAt, status: 'READY',
              }],
              week: [], month: [],
            },
          },
        }),
      },
    };

    const dayKline = buildQuantitativeEvidenceEnvelopes(snapshot)
      .find(item => item.data?.dataset === 'marketKline.day');

    expect(dayKline).toMatchObject({
      status: 'READY', evidenceType: 'MARKET_OBSERVATION',
      staleAfter: '2026-08-14T19:00:00.000Z',
    });
  });
});
