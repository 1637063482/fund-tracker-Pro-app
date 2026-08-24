// 行情快照的时间语义、完整性传播、宏观元数据与 VR 历史合同测试
import { describe, expect, it, vi } from 'vitest';

// ---
import {
  createDatasetStatus,
  createMacroIndicatorRecord,
  createTurnoverFeaturesWithHistoryContract,
  deriveQuantitativeSnapshotStatus,
  fetchMacroSnapshot,
  formatQuantitativeSnapshot,
} from '../utils/ai/market-snapshot';
import { HANDLER_MAP } from '../utils/ai/tools/handlers';

describe('market snapshot status and time contracts', () => {
  it('does not downgrade unrelated snapshot domains for context-only main flow', () => {
    const market = createDatasetStatus('READY');
    const turnover = createDatasetStatus('READY');
    const mainFundFlow = {
      status: 'DEGRADED_CONTEXT_ONLY',
      observedAt: null,
      fetchedAt: '2026-08-20T08:00:00.000Z',
    };

    expect(deriveQuantitativeSnapshotStatus({ market, turnover, mainFundFlow })).toBe('DEGRADED');
    expect(market.status).toBe('READY');
    expect(turnover.status).toBe('READY');
    expect(mainFundFlow.status).toBe('DEGRADED_CONTEXT_ONLY');
  });

  it('keeps trading date, observation, fetch start, and completion timestamps distinct', () => {
    const dataset = createDatasetStatus('READY', {
      tradingDate: '2026-08-13',
      observedAt: '2026-08-13T06:59:58.000Z',
      fetchStartedAt: '2026-08-13T07:00:00.000Z',
      requestCompletedAt: '2026-08-13T07:00:01.000Z',
      publishedAt: null,
    });

    expect(dataset).toMatchObject({
      tradingDate: '2026-08-13',
      observedAt: '2026-08-13T06:59:58.000Z',
      fetchStartedAt: '2026-08-13T07:00:00.000Z',
      requestCompletedAt: '2026-08-13T07:00:01.000Z',
      publishedAt: null,
    });
  });

  it('propagates child failures into the aggregate status', () => {
    expect(deriveQuantitativeSnapshotStatus({
      market: createDatasetStatus('READY'),
      turnover: createDatasetStatus('READY'),
      macro: createDatasetStatus('MISSING'),
    })).toBe('DEGRADED');
    expect(deriveQuantitativeSnapshotStatus({
      market: createDatasetStatus('MISSING'),
      turnover: createDatasetStatus('MISSING'),
    })).toBe('MISSING');
    expect(deriveQuantitativeSnapshotStatus({
      market: createDatasetStatus('READY'),
      turnover: createDatasetStatus('READY'),
    })).toBe('READY');
  });

  it('keeps source publication time distinct from this system first observing a macro value', () => {
    const indicator = createMacroIndicatorRecord({
      value: 1.8,
      unit: '%',
      source: 'Eastmoney RPT_ECONOMY_CPI',
      sourceField: 'NATIONAL_SAME',
      observationPeriod: '2026-07-01',
      fetchedAt: '2026-08-13T07:00:00.000Z',
    });

    expect(indicator).toMatchObject({
      status: 'DEGRADED',
      reason: 'MISSING_SOURCE_PUBLICATION_TIME',
      frequency: 'MONTHLY',
      publishedAt: null,
      observedAt: null,
      fetchedAt: '2026-08-13T07:00:00.000Z',
      effectiveAvailableAt: '2026-08-13T07:00:00.000Z',
    });
    expect(indicator.qualityFlags).toEqual(expect.arrayContaining([
      'MISSING_SOURCE_PUBLICATION_TIME',
      'MISSING_OBSERVED_AT',
    ]));
    expect(indicator.effectiveAvailableAt).not.toBe(indicator.observationPeriod);
  });

  it('marks a macro value READY only when source publication time is explicit', () => {
    const indicator = createMacroIndicatorRecord({
      value: 1.8,
      unit: '%',
      source: 'Eastmoney RPT_ECONOMY_CPI',
      sourceField: 'NATIONAL_SAME',
      observationPeriod: '2026-07-01',
      publishedAt: '2026-08-09T01:30:00.000Z',
      fetchedAt: '2026-08-13T07:00:00.000Z',
    });

    expect(indicator).toMatchObject({
      status: 'READY',
      reason: null,
      publishedAt: '2026-08-09T01:30:00.000Z',
      observedAt: null,
      fetchedAt: '2026-08-13T07:00:00.000Z',
    });
    expect(indicator.qualityFlags).not.toContain('MISSING_SOURCE_PUBLICATION_TIME');
  });

  it('creates explicit missing macro field records instead of only a dataset-level reason', () => {
    const indicator = createMacroIndicatorRecord({
      value: null,
      unit: '%',
      source: 'PBC official report',
      observationPeriod: null,
      fetchedAt: '2026-08-13T07:00:00.000Z',
      reason: 'SOURCE_FIELD_MISSING',
    });

    expect(indicator).toMatchObject({
      status: 'MISSING',
      reason: 'SOURCE_FIELD_MISSING',
      value: null,
      unit: '%',
      frequency: 'MONTHLY',
    });
  });

  it('returns an explicit missing record for every macro field when all source requests fail', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 503,
      text: async () => '',
    }));

    try {
      const result = await fetchMacroSnapshot({}, '2026-08-13T07:00:00.000Z');
      const indicators = result.values.indicators;

      expect(result.status).toBe('MISSING');
      expect(Object.keys(indicators).sort()).toEqual([
        'cpiYoY',
        'lpr1Y',
        'lpr5Y',
        'm2YoY',
        'pmi',
        'socialFinancingIncrementWanYi',
        'socialFinancingStockYoY',
      ]);
      Object.values(indicators).forEach(indicator => {
        expect(indicator).toMatchObject({
          status: 'MISSING',
          frequency: 'MONTHLY',
          publishedAt: null,
          effectiveAvailableAt: '2026-08-13T07:00:00.000Z',
        });
        expect(indicator.reason).toBeTruthy();
        expect(indicator.source).toBeTruthy();
        expect(indicator.unit).toBeTruthy();
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('keeps VR missing until historical snapshots have a lifecycle contract', () => {
    const result = createTurnoverFeaturesWithHistoryContract(1200);

    expect(result).toMatchObject({
      status: 'MISSING',
      vr: null,
      volumeRatio: null,
      historyContractStatus: 'MISSING_HISTORY_CONTRACT',
    });
    expect(result.reason).toContain('capturePhase/completeness/status');
  });

  it('formats the distinct snapshot timestamps for LLM consumption', () => {
    const output = formatQuantitativeSnapshot({
      schemaVersion: 'quantitative_snapshot.v2',
      tradingDate: '2026-08-13',
      observedAt: '2026-08-13T06:59:58.000Z',
      fetchStartedAt: '2026-08-13T07:00:00.000Z',
      requestCompletedAt: '2026-08-13T07:00:01.000Z',
      datasets: {},
    });

    expect(output).toContain('交易日期=2026-08-13');
    expect(output).toContain('观测时间=2026-08-13T06:59:58.000Z');
    expect(output).toContain('抓取开始=2026-08-13T07:00:00.000Z');
    expect(output).toContain('请求完成=2026-08-13T07:00:01.000Z');
  });

  it('serializes per-dataset freshness boundaries into the actual LLM text', () => {
    const output = formatQuantitativeSnapshot({
      schemaVersion: 'quantitative_snapshot.v2',
      datasets: {
        market: createDatasetStatus('READY', {
          source: 'Tencent',
          observedAt: '2026-08-13T06:59:58.000Z',
          fetchedAt: '2026-08-13T07:00:00.000Z',
          staleAfter: '2026-08-13T07:15:00.000Z',
          expiresAt: '2026-08-13T07:30:00.000Z',
        }),
      },
    });

    expect(output).toContain('observedAt=2026-08-13T06:59:58.000Z');
    expect(output).toContain('fetchedAt=2026-08-13T07:00:00.000Z');
    expect(output).toContain('staleAfter=2026-08-13T07:15:00.000Z');
    expect(output).toContain('expiresAt=2026-08-13T07:30:00.000Z');
  });

  it('prints missing observation and freshness fields instead of silently omitting them', () => {
    const output = formatQuantitativeSnapshot({
      datasets: {
        northbound: createDatasetStatus('MISSING', { fetchedAt: '2026-08-13T07:00:00.000Z' }),
      },
    });

    expect(output).toContain('observedAt=MISSING');
    expect(output).toContain('fetchedAt=2026-08-13T07:00:00.000Z');
    expect(output).toContain('staleAfter=MISSING');
  });

  it('labels each macro field with unit, frequency, source, period, and unknown publication time', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async url => ({
      text: async () => JSON.stringify({
        contents: JSON.stringify(url.includes('CPI')
          ? { result: { data: [{ NATIONAL_SAME: 1.8, REPORT_DATE: '2026-07-01' }] } }
          : { result: { data: [{ PMI: 50.2, REPORT_DATE: '2026-07-01' }] } }),
      }),
    })));

    const result = await HANDLER_MAP.get('get_macro_data')({
      args: {},
      settings: { proxyMode: 'allorigins' },
    });

    expect(result.output).toContain('CPI同比: 1.8 | 单位=% | 频率=MONTHLY');
    expect(result.output).toContain('制造业PMI: 50.2 | 单位=INDEX_POINT | 频率=MONTHLY');
    expect(result.output).toContain('来源=Eastmoney RPT_ECONOMY_CPI');
    expect(result.output).toContain('观测期=2026-07-01');
    expect(result.output).toContain('来源发布时间=MISSING');
    expect(result.output).toContain('抓取开始=');
    expect(result.output).toContain('请求完成=');
  });

  it('returns one freshness-aware evidence envelope per CPI/PMI field', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async url => ({
      text: async () => JSON.stringify({
        contents: JSON.stringify(url.includes('CPI')
          ? { result: { data: [{ NATIONAL_SAME: 1.8, REPORT_DATE: '2026-07-01' }] } }
          : { result: { data: [{ PMI: 50.2, REPORT_DATE: '2026-07-01' }] } }),
      }),
    })));

    const result = await HANDLER_MAP.get('get_macro_data')({
      args: {},
      settings: { proxyMode: 'allorigins' },
    });

    const fieldEvidence = result.evidence.filter(item => item.grain === 'macro_indicator');
    expect(fieldEvidence).toEqual(expect.arrayContaining([
      expect.objectContaining({
        status: 'DEGRADED',
        observedAt: null,
        unit: '%',
        grain: 'macro_indicator',
        data: expect.objectContaining({ indicator: 'CPI', value: 1.8, observationPeriod: '2026-07-01' }),
        qualityFlags: expect.arrayContaining(['MISSING_SOURCE_PUBLICATION_TIME']),
      }),
      expect.objectContaining({
        status: 'DEGRADED',
        observedAt: null,
        unit: 'INDEX_POINT',
        grain: 'macro_indicator',
        data: expect.objectContaining({ indicator: 'PMI', value: 50.2, observationPeriod: '2026-07-01' }),
      }),
    ]));
  });

  it('keeps failed CPI/PMI requests as explicit MISSING field evidence', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')));

    const result = await HANDLER_MAP.get('get_macro_data')({
      args: {},
      settings: { proxyMode: 'allorigins' },
    });

    const fieldEvidence = result.evidence.filter(item => item.grain === 'macro_indicator');
    expect(fieldEvidence).toHaveLength(2);
    expect(fieldEvidence).toEqual(expect.arrayContaining([
      expect.objectContaining({ status: 'MISSING', observedAt: null, data: expect.objectContaining({ indicator: 'CPI', value: null }) }),
      expect.objectContaining({ status: 'MISSING', observedAt: null, data: expect.objectContaining({ indicator: 'PMI', value: null }) }),
    ]));
    expect(result.output).toContain('CPI同比: MISSING');
    expect(result.output).toContain('制造业PMI: MISSING');
  });
});
