// 行情快照的时间语义、完整性传播、宏观元数据与 VR 历史合同测试
import { describe, expect, it, vi } from 'vitest';

// ---
import {
  createDatasetStatus,
  createMacroIndicatorRecord,
  buildTurnoverFeaturesFromArchiveHistory,
  createTurnoverFeaturesWithHistoryContract,
  deriveQuantitativeSnapshotStatus,
  fetchMacroSnapshot,
  formatQuantitativeSnapshot,
  readArchiveTurnoverFeatures,
} from '../utils/ai/market-snapshot';
import { HANDLER_MAP } from '../utils/ai/tools/handlers';
import { getPreviousTradingDayKeys } from '../utils/holidayCalendar';

describe('market snapshot status and time contracts', () => {
  const createArchiveTurnoverRecord = (dayKey, value, overrides = {}) => ({
    recordId: `turnover-${dayKey}`,
    dayKey,
    schemaVersion: 'data_archive.v2',
    ownerId: 'owner-user',
    lifecycleStatus: 'OFFICIAL_READY',
    publicationStatus: 'OFFICIAL_READY',
    capturePhase: 'POST_CLOSE',
    completeness: 'COMPLETE',
    publishedAt: `${dayKey}T09:00:00.000Z`,
    effectiveAvailableAt: `${dayKey}T09:01:00.000Z`,
    fetchedAt: `${dayKey}T09:02:00.000Z`,
    sourceUrls: [`https://archive.example/${dayKey}`],
    data: { todayTurnoverYi: value },
    ...overrides,
  });

  const createArchiveHistoryResult = records => ({
    status: 'READY',
    methodVersion: 'archive-v2-history-reader.v2',
    asOf: '2026-08-14T12:00:00.000Z',
    eligibleRecords: records,
    excludedSummary: [],
  });

  const priorTwentyDayKeys = [
    '2026-08-13', '2026-08-12', '2026-08-11', '2026-08-10', '2026-08-07',
    '2026-08-06', '2026-08-05', '2026-08-04', '2026-08-03', '2026-07-31',
    '2026-07-30', '2026-07-29', '2026-07-28', '2026-07-27', '2026-07-24',
    '2026-07-23', '2026-07-22', '2026-07-21', '2026-07-20', '2026-07-17',
  ];

  const createCompleteTwentyDayRecords = () => [
    ...priorTwentyDayKeys.map(dayKey => createArchiveTurnoverRecord(dayKey, 1000)),
    createArchiveTurnoverRecord('2026-08-14', 1200),
  ];

  it('computes strict VR from today and five prior official-ready archive turnovers', () => {
    const records = [
      createArchiveTurnoverRecord('2026-08-07', 1000),
      createArchiveTurnoverRecord('2026-08-10', 1000),
      createArchiveTurnoverRecord('2026-08-11', 1000),
      createArchiveTurnoverRecord('2026-08-12', 1000),
      createArchiveTurnoverRecord('2026-08-13', 1000),
      createArchiveTurnoverRecord('2026-08-14', 1200),
    ];

    const result = buildTurnoverFeaturesFromArchiveHistory({
      todayDayKey: '2026-08-14',
      historyResult: createArchiveHistoryResult(records),
    });
    expect(result).toMatchObject({
      status: 'READY',
      todayTurnoverYi: 1200,
      average5TurnoverYi: 1000,
      vr: 1.2,
      methodVersion: 'archive-v2-strict-vr.v1',
      todayInputRef: 'archive:2026-08-14:turnover-2026-08-14',
      prior5InputRefs: [
        'archive:2026-08-13:turnover-2026-08-13',
        'archive:2026-08-12:turnover-2026-08-12',
        'archive:2026-08-11:turnover-2026-08-11',
        'archive:2026-08-10:turnover-2026-08-10',
        'archive:2026-08-07:turnover-2026-08-07',
      ],
    });
  });

  it('keeps VR missing when one prior trading day is degraded or unavailable', () => {
    const records = [
      createArchiveTurnoverRecord('2026-08-10', 1000),
      createArchiveTurnoverRecord('2026-08-11', 1000),
      createArchiveTurnoverRecord('2026-08-12', 1000),
      createArchiveTurnoverRecord('2026-08-13', 1000),
      createArchiveTurnoverRecord('2026-08-14', 1200),
    ];

    const result = buildTurnoverFeaturesFromArchiveHistory({
      todayDayKey: '2026-08-14',
      historyResult: {
        ...createArchiveHistoryResult(records),
        status: 'DEGRADED',
        excludedSummary: [{ reasonCode: 'OFFICIAL_DEGRADED', count: 1 }],
      },
    });

    expect(result).toMatchObject({ status: 'MISSING', vr: null, reasonCode: 'PRIOR_TRADING_DAY_UNAVAILABLE' });
    expect(result.prior5InputRefs).toEqual([]);
  });

  it('keeps VR missing when a key record was not available at the query asOf', () => {
    const records = [
      createArchiveTurnoverRecord('2026-08-07', 1000),
      createArchiveTurnoverRecord('2026-08-10', 1000),
      createArchiveTurnoverRecord('2026-08-11', 1000),
      createArchiveTurnoverRecord('2026-08-12', 1000),
      createArchiveTurnoverRecord('2026-08-13', 1000, { effectiveAvailableAt: '2026-08-15T09:01:00.000Z' }),
      createArchiveTurnoverRecord('2026-08-14', 1200),
    ];

    const result = buildTurnoverFeaturesFromArchiveHistory({
      todayDayKey: '2026-08-14',
      historyResult: createArchiveHistoryResult(records),
      asOf: '2026-08-14T12:00:00.000Z',
    });

    expect(result).toMatchObject({ status: 'MISSING', vr: null, reasonCode: 'RECORD_NOT_AVAILABLE_AT_ASOF' });
  });

  it('keeps VR available while the twenty-day statistic is warming up', () => {
    const records = [
      createArchiveTurnoverRecord('2026-08-07', 1000),
      createArchiveTurnoverRecord('2026-08-10', 1000),
      createArchiveTurnoverRecord('2026-08-11', 1000),
      createArchiveTurnoverRecord('2026-08-12', 1000),
      createArchiveTurnoverRecord('2026-08-13', 1000),
      createArchiveTurnoverRecord('2026-08-14', 1200),
    ];

    const result = buildTurnoverFeaturesFromArchiveHistory({
      todayDayKey: '2026-08-14',
      historyResult: createArchiveHistoryResult(records),
    });

    expect(result).toMatchObject({
      status: 'READY',
      vr: 1.2,
      average20TurnoverYi: null,
      average20Status: 'WARMING',
      average20AvailableCount: 5,
    });
  });

  it('keeps VR ready when the bounded trading-day scan confirms only five prior days', () => {
    const priorDayKeys = [
      '2026-08-13',
      '2026-08-12',
      '2026-08-11',
      '2026-08-10',
      '2026-08-07',
    ];
    const records = [
      ...priorDayKeys.map(dayKey => createArchiveTurnoverRecord(dayKey, 1000)),
      createArchiveTurnoverRecord('2026-08-14', 1200),
    ];
    const tradingDayResolver = dayKey => dayKey === '2026-08-14' || priorDayKeys.includes(dayKey);

    const result = buildTurnoverFeaturesFromArchiveHistory({
      todayDayKey: '2026-08-14',
      historyResult: createArchiveHistoryResult(records),
      tradingDayResolver,
    });

    expect(result).toMatchObject({
      status: 'READY',
      vr: 1.2,
      average20TurnoverYi: null,
      average20Status: 'WARMING',
      average20AvailableCount: 5,
    });
  });

  it('keeps twenty-day value and status consistent when excluded records are unrelated', () => {
    const result = buildTurnoverFeaturesFromArchiveHistory({
      todayDayKey: '2026-08-14',
      historyResult: {
        ...createArchiveHistoryResult(createCompleteTwentyDayRecords()),
        status: 'DEGRADED',
        excludedSummary: [{ reasonCode: 'OFFICIAL_DEGRADED', count: 1 }],
      },
    });

    expect(result).toMatchObject({
      status: 'READY',
      average20TurnoverYi: 1000,
      average20Status: 'READY',
      average20AvailableCount: 20,
    });
  });

  it('keeps inputRefs limited to today and the actual contiguous prior window', () => {
    const extraDay = createArchiveTurnoverRecord('2026-07-16', 999);
    const duplicateExtraDay = createArchiveTurnoverRecord('2026-07-16', 998, {
      recordId: 'turnover-2026-07-16-duplicate',
    });
    const result = buildTurnoverFeaturesFromArchiveHistory({
      todayDayKey: '2026-08-14',
      historyResult: {
        ...createArchiveHistoryResult([
          ...createCompleteTwentyDayRecords(),
          extraDay,
          duplicateExtraDay,
        ]),
        inputRefs: [
          'archive:2026-07-16:turnover-2026-07-16',
          'https://archive.example/2026-07-16',
          'reader:excluded-gap',
        ],
      },
    });

    expect(result.status).toBe('READY');
    expect(result.inputRefs).toEqual([
      'archive:2026-08-14:turnover-2026-08-14',
      ...priorTwentyDayKeys.map(dayKey => `archive:${dayKey}:turnover-${dayKey}`),
    ]);
    expect(result.inputRefs).not.toContain('reader:excluded-gap');
    expect(result.inputRefs).not.toContain('https://archive.example/2026-07-16');
  });

  it('does not leak refs from a post-five-day gap while the twenty-day window warms', () => {
    const result = buildTurnoverFeaturesFromArchiveHistory({
      todayDayKey: '2026-08-14',
      historyResult: {
        ...createArchiveHistoryResult([
          createArchiveTurnoverRecord('2026-08-07', 1000),
          createArchiveTurnoverRecord('2026-08-10', 1000),
          createArchiveTurnoverRecord('2026-08-11', 1000),
          createArchiveTurnoverRecord('2026-08-12', 1000),
          createArchiveTurnoverRecord('2026-08-13', 1000),
          createArchiveTurnoverRecord('2026-08-14', 1200),
          createArchiveTurnoverRecord('2026-08-05', 999),
          createArchiveTurnoverRecord('2026-08-05', 998, { recordId: 'turnover-2026-08-05-duplicate' }),
        ]),
        inputRefs: ['archive:2026-08-05:turnover-2026-08-05', 'reader:gap'],
      },
    });

    expect(result).toMatchObject({
      status: 'READY',
      average20TurnoverYi: null,
      average20Status: 'WARMING',
      average20AvailableCount: 5,
      inputRefs: [
        'archive:2026-08-14:turnover-2026-08-14',
        'archive:2026-08-13:turnover-2026-08-13',
        'archive:2026-08-12:turnover-2026-08-12',
        'archive:2026-08-11:turnover-2026-08-11',
        'archive:2026-08-10:turnover-2026-08-10',
        'archive:2026-08-07:turnover-2026-08-07',
      ],
    });
    expect(result.inputRefs).not.toContain('reader:gap');
    expect(result.inputRefs).not.toContain('archive:2026-08-05:turnover-2026-08-05');
  });

  it('returns an explicit bounded failure when a resolver stops after an initial match', () => {
    const resolver = vi.fn(dayKey => dayKey === '2026-08-13');

    expect(getPreviousTradingDayKeys('2026-08-14', 20, resolver)).toEqual(['2026-08-13']);
    expect(resolver).toHaveBeenCalledTimes(160);
  });

  it('keeps archive reader errors out of snapshot and provider-facing text', async () => {
    const sensitiveMessage = 'Authorization=Bearer secret-token';
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const result = await readArchiveTurnoverFeatures({
        firestoreContext: {
          archiveStore: {
            list: vi.fn().mockRejectedValue(new Error(sensitiveMessage)),
          },
          appId: 'fund-tracker',
          userId: 'owner-user',
        },
        todayDayKey: '2026-08-14',
        asOf: '2026-08-14T12:00:00.000Z',
        todayTurnoverYi: 1200,
      });

      expect(result).toMatchObject({ status: 'MISSING', reasonCode: 'ARCHIVE_READER_ERROR' });
      expect(result.reason).toBe('Archive V2 成交额 reader 失败，已按安全策略隐藏内部错误细节。');
      expect(JSON.stringify(result)).not.toContain(sensitiveMessage);
      expect(warn).toHaveBeenCalled();
      expect(warn.mock.calls.at(-1)?.[1]).toEqual({ code: 'UNKNOWN_ERROR', name: 'Error' });
      expect(JSON.stringify(warn.mock.calls)).not.toContain(sensitiveMessage);
    } finally {
      warn.mockRestore();
    }
  });

  it('skips weekends and a project-calendar holiday when finding prior trading days', () => {
    const records = [
      createArchiveTurnoverRecord('2026-08-07', 1000),
      createArchiveTurnoverRecord('2026-08-10', 1000),
      createArchiveTurnoverRecord('2026-08-11', 1000),
      createArchiveTurnoverRecord('2026-08-12', 1000),
      createArchiveTurnoverRecord('2026-08-14', 1000),
      createArchiveTurnoverRecord('2026-08-17', 1200),
    ];
    const resolver = dayKey => !['2026-08-08', '2026-08-09', '2026-08-13', '2026-08-15', '2026-08-16'].includes(dayKey);

    const result = buildTurnoverFeaturesFromArchiveHistory({
      todayDayKey: '2026-08-17',
      historyResult: {
        ...createArchiveHistoryResult(records),
        asOf: '2026-08-17T12:00:00.000Z',
      },
      tradingDayResolver: resolver,
    });

    expect(result).toMatchObject({ status: 'READY', vr: 1.2 });
    expect(result.prior5InputRefs).toEqual([
      'archive:2026-08-14:turnover-2026-08-14',
      'archive:2026-08-12:turnover-2026-08-12',
      'archive:2026-08-11:turnover-2026-08-11',
      'archive:2026-08-10:turnover-2026-08-10',
      'archive:2026-08-07:turnover-2026-08-07',
    ]);
  });

  it('rejects zero five-day average and does not manufacture VR', () => {
    const records = [
      createArchiveTurnoverRecord('2026-08-07', 0),
      createArchiveTurnoverRecord('2026-08-10', 0),
      createArchiveTurnoverRecord('2026-08-11', 0),
      createArchiveTurnoverRecord('2026-08-12', 0),
      createArchiveTurnoverRecord('2026-08-13', 0),
      createArchiveTurnoverRecord('2026-08-14', 1200),
    ];

    const result = buildTurnoverFeaturesFromArchiveHistory({
      todayDayKey: '2026-08-14',
      historyResult: createArchiveHistoryResult(records),
    });

    expect(result).toMatchObject({ status: 'MISSING', vr: null, reasonCode: 'ZERO_PRIOR5_AVERAGE' });
  });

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
        mainFundFlow: createDatasetStatus('DEGRADED_CONTEXT_ONLY', { fetchedAt: '2026-08-13T07:00:00.000Z' }),
      },
    });

    expect(output).toContain('observedAt=MISSING');
    expect(output).toContain('fetchedAt=2026-08-13T07:00:00.000Z');
    expect(output).toContain('staleAfter=MISSING');
    expect(output).not.toContain('northbound:');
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

  it('does not promote a report period into macro publication evidence', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async url => ({
      text: async () => JSON.stringify({
        contents: JSON.stringify(url.includes('CPI')
          ? { result: { data: [{ NATIONAL_SAME: 1.8, report_date: '2026-07-01' }] } }
          : { result: { data: [{ PMI: 50.2, report_date: '2026-07-01' }] } }),
      }),
    })));

    const result = await HANDLER_MAP.get('get_macro_data')({
      args: {},
      settings: { proxyMode: 'allorigins' },
    });

    result.evidence.forEach(item => expect(item).toMatchObject({
      status: 'DEGRADED',
      publishedAt: null,
      observedAt: null,
      reason: 'MISSING_SOURCE_PUBLICATION_TIME',
    }));
  });

  it('preserves date-only publication granularity in CPI and PMI evidence', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async url => ({
      text: async () => JSON.stringify({
        contents: JSON.stringify(url.includes('CPI')
          ? { result: { data: [{ NATIONAL_SAME: 1.8, REPORT_DATE: '2026-07-01', PUBLISH_DATE: '2026-08-09' }] } }
          : { result: { data: [{ PMI: 50.2, REPORT_DATE: '2026-07-01', PUBLISH_DATE: '2026-08-01' }] } }),
      }),
    })));

    const result = await HANDLER_MAP.get('get_macro_data')({
      args: {},
      settings: { proxyMode: 'allorigins' },
    });

    expect(result.evidence).toEqual(expect.arrayContaining([
      expect.objectContaining({
        status: 'READY',
        data: expect.objectContaining({ indicator: 'CPI', publicationTimeGranularity: 'DATE' }),
        qualityFlags: expect.arrayContaining(['SOURCE_PUBLICATION_DATE_ONLY']),
      }),
      expect.objectContaining({
        status: 'READY',
        data: expect.objectContaining({ indicator: 'PMI', publicationTimeGranularity: 'DATE' }),
        qualityFlags: expect.arrayContaining(['SOURCE_PUBLICATION_DATE_ONLY']),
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
