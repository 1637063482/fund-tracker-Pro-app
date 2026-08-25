import { describe, expect, it } from 'vitest';

import {
  ARCHIVE_SCHEMA_VERSION,
  archiveBundleToMarkdown,
  archiveBundleToExportRows,
  buildArchiveManifest,
  buildArchivePath,
  chunkPayload,
  getArchiveDayKey,
  getArchiveCacheMode,
  getArchiveKindLabel,
  getArchiveRecordSubject,
  getFocusedArchiveRecords,
  mapArchiveSnapshotToRecords,
  mergeArchiveDaysState,
  normalizeArchiveRecord,
  sortArchiveRecords,
} from '../services/dataArchive';

describe('data archive contract', () => {
  it('uses the Shanghai calendar day for a capture', () => {
    expect(getArchiveDayKey('2026-08-02T16:30:00.000Z')).toBe('2026-08-03');
    expect(getArchiveDayKey('2026-08-03')).toBe('2026-08-03');
  });

  it('classifies archive reads as fresh, stale, or expired cache', () => {
    const now = 1_000_000;

    expect(getArchiveCacheMode(0, now)).toBe('empty');
    expect(getArchiveCacheMode(now - (4 * 60 * 1000), now)).toBe('fresh');
    expect(getArchiveCacheMode(now - (10 * 60 * 1000), now)).toBe('stale');
    expect(getArchiveCacheMode(now - (31 * 60 * 1000), now)).toBe('expired');
  });

  it('normalizes a record without hiding missing-source evidence', () => {
    const record = normalizeArchiveRecord({
      dayKey: '2026-08-03',
      kind: 'northbound',
      source: 'Eastmoney push2delay',
      sourceUrl: 'https://push2delay.eastmoney.com/api/qt/stock/get',
      capturedAt: '2026-08-03T07:00:00.000Z',
      status: 'MISSING',
      missingReason: 'browser CORS or anti-bot rejection',
      data: null,
    });

    expect(record).toMatchObject({
      schemaVersion: ARCHIVE_SCHEMA_VERSION,
      dayKey: '2026-08-03',
      kind: 'northbound',
      status: 'MISSING',
      missingReason: 'browser CORS or anti-bot rejection',
      data: null,
    });
    expect(record.recordId).toMatch(/^northbound-eastmoney-push2delay-/);
  });

  it('keeps record IDs stable for idempotent daily writes', () => {
    const input = {
      dayKey: '2026-08-03',
      kind: 'market',
      source: 'Tencent',
      asOf: '2026-08-03T07:00:00.000Z',
      capturedAt: '2026-08-03T07:00:03.000Z',
      status: 'READY',
      data: { sh: 3200 },
    };

    expect(normalizeArchiveRecord(input).recordId).toBe(normalizeArchiveRecord(input).recordId);
  });

  it('uses the capture minute for record identity so same-minute captures overwrite', () => {
    const first = normalizeArchiveRecord({
      kind: 'market',
      source: 'Tencent market quote',
      capturedAt: '2026-08-03T07:00:03.000Z',
      asOf: '2026-08-03T07:00:03.000Z',
      status: 'READY',
      data: { assets: [{ id: 'sh000001', price: 3800 }] },
    });
    const second = normalizeArchiveRecord({
      kind: 'market',
      source: 'Tencent market quote',
      capturedAt: '2026-08-03T07:00:59.000Z',
      asOf: '2026-08-03T07:00:59.000Z',
      status: 'READY',
      data: { assets: [{ id: 'sh000001', price: 3810 }] },
    });

    expect(first.recordId).toBe(second.recordId);
    expect(first.recordId).toContain('202608030700');
  });

  it('按分类和重要程度固定归档记录顺序', () => {
    const records = [
      { recordId: 'macro', kind: 'quant-macro', status: 'DEGRADED' },
      { recordId: 'bond30', kind: 'market-index', status: 'READY', data: { assets: [{ code: 'sh511090', name: '30年期国债ETF' }] } },
      { recordId: 'sector', kind: 'quant-sector-flow', status: 'READY' },
      { recordId: 'sz', kind: 'market-index', status: 'READY', data: { assets: [{ code: 'sz399001', name: '深证成指' }] } },
      { recordId: 'turnover', kind: 'quant-turnover', status: 'MISSING' },
      { recordId: 'breadth', kind: 'quant-breadth', status: 'READY' },
      { recordId: 'northbound', kind: 'quant-northbound', status: 'READY' },
      { recordId: 'sh', kind: 'market-index', status: 'READY', data: { assets: [{ code: 'sh000001', name: '上证指数' }] } },
      { recordId: 'bond10', kind: 'market-index', status: 'READY', data: { assets: [{ code: 'sh511260', name: '10年期国债ETF' }] } },
      { recordId: 'cy', kind: 'market-index', status: 'READY', data: { assets: [{ code: 'sz399006', name: '创业板指' }] } },
    ];

    expect(sortArchiveRecords(records).map(record => record.recordId)).toEqual([
      'sh', 'sz', 'cy', 'turnover', 'sector', 'breadth', 'macro', 'bond10', 'bond30', 'northbound',
    ]);
  });

  it('splits large serialized payloads into ordered chunks', () => {
    const chunks = chunkPayload({ values: 'abcdefghij' }, 5);

    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.map(chunk => chunk.index)).toEqual(chunks.map((_, index) => index));
    expect(chunks.map(chunk => chunk.data).join('')).toBe(JSON.stringify({ values: 'abcdefghij' }));
  });

  it('builds an owner-scoped day and record path', () => {
    expect(buildArchivePath('app-1', 'user-1', '2026-08-03')).toEqual([
      'artifacts', 'app-1', 'users', 'user-1', 'data_archive_days', '2026-08-03',
    ]);
    expect(buildArchivePath('app-1', 'user-1', '2026-08-03', 'market-tencent-1')).toEqual([
      'artifacts', 'app-1', 'users', 'user-1', 'data_archive_days', '2026-08-03',
      'records', 'market-tencent-1',
    ]);
  });

  it('summarizes ready, degraded, missing, and disabled records', () => {
    const manifest = buildArchiveManifest({
      dayKey: '2026-08-03',
      capturedAt: '2026-08-03T07:00:00.000Z',
      records: [
        { status: 'READY' },
        { status: 'DEGRADED' },
        { status: 'MISSING' },
        { status: 'DISABLED' },
      ],
    });

    expect(manifest).toMatchObject({
      schemaVersion: ARCHIVE_SCHEMA_VERSION,
      dayKey: '2026-08-03',
      recordCount: 4,
      statusCounts: { READY: 1, DEGRADED: 1, MISSING: 1, DISABLED: 1 },
    });
  });

  it('stores the expanded display count separately from raw dataset count', () => {
    const manifest = buildArchiveManifest({
      dayKey: '2026-08-04',
      capturedAt: '2026-08-04T05:00:00.000Z',
      records: [
        { kind: 'archive-market', status: 'READY', data: { assets: Array.from({ length: 13 }, (_, index) => ({ code: `sh00000${index + 1}` })) } },
        { kind: 'archive-turnover', status: 'READY' },
        { kind: 'archive-northbound', status: 'READY' },
        { kind: 'archive-sectorflow', status: 'READY' },
        { kind: 'archive-breadth', status: 'READY' },
        { kind: 'archive-macro', status: 'READY' },
      ],
    });

    expect(manifest).toMatchObject({
      recordCount: 17,
      rawRecordCount: 6,
      displayRecordCount: 17,
    });
  });

  it('flattens records into export rows while retaining source and quality fields', () => {
    const rows = archiveBundleToExportRows({
      dayKey: '2026-08-03',
      records: [{
        recordId: 'market-tencent-1',
        kind: 'market',
        source: 'Tencent',
        sourceUrl: 'https://qt.gtimg.cn/q=sh000001',
        capturedAt: '2026-08-03T07:00:00.000Z',
        status: 'READY',
        data: { assets: { sh: { price: 3200 } }, series: [1, 2] },
        derived: { vr: 1.2 },
      }],
    });

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      dayKey: '2026-08-03',
      source: 'Tencent',
      status: 'READY',
      'data.assets.sh.price': 3200,
      'derived.vr': 1.2,
    });
    expect(rows[0]['data.series']).toBe('[1,2]');
  });

  it('returns Chinese labels for market data kinds and does not register fund NAV archive data', () => {
    expect(getArchiveKindLabel('quant-northbound')).toEqual({ zh: '历史误标北向记录' });
    expect(getArchiveKindLabel('unknown-kind')).toEqual({ zh: 'unknown-kind' });
    expect(getArchiveKindLabel('fund-nav-state')).toEqual({ zh: 'fund-nav-state' });
  });

  it('identifies the concrete market assets instead of using a generic quote label', () => {
    const subject = getArchiveRecordSubject({
      kind: 'market',
      data: { assets: [
        { id: 'sh000001', name: '上证指数' },
        { id: 'sz399001', name: '深证成指' },
      ] },
    });

    expect(subject).toBe('上证指数、深证成指');
  });

  it('keeps all raw records but focuses the list on the latest repeated market quote', () => {
    const records = [
      { recordId: 'market-old', kind: 'market', capturedAt: '2026-08-03T07:00:00.000Z' },
      { recordId: 'northbound', kind: 'quant-northbound', capturedAt: '2026-08-03T07:01:00.000Z' },
      { recordId: 'market-new', kind: 'market', capturedAt: '2026-08-03T07:02:00.000Z' },
    ];

    expect(getFocusedArchiveRecords(records).map(record => record.recordId)).toEqual(['market-new']);
    expect(records).toHaveLength(3);
  });

  it('does not let the initial history listener erase a freshly fetched preview', () => {
    const previewRecords = [{ recordId: 'archive-market-preview', kind: 'archive-market' }];
    const previousState = {
      dayKey: '2026-08-03',
      selectedDayKey: '2026-08-03',
      records: [],
      previewRecords,
      previewManifest: { recordCount: 6 },
      archiveViewMode: 'preview',
      manifest: null,
    };

    const nextState = mergeArchiveDaysState(previousState, [{ id: '2026-08-02', recordCount: 13 }], '2026-08-03');

    expect(nextState).toMatchObject({
      selectedDayKey: '2026-08-03',
      previewRecords,
      previewManifest: { recordCount: 6 },
      archiveViewMode: 'preview',
    });
  });

  it('creates explicit missing placeholders when a snapshot omits a dataset', () => {
    const records = mapArchiveSnapshotToRecords({
      dayKey: '2026-08-03',
      capturedAt: '2026-08-03T07:00:00.000Z',
      snapshot: {
        schemaVersion: 'archive_snapshot.v1',
        asOf: '2026-08-03T07:00:00.000Z',
        fetchedAt: '2026-08-03T07:00:00.000Z',
        datasets: {
          market: { status: 'READY', source: '行情', values: { assets: [] } },
        },
      },
    });

    expect(records.map(record => record.kind)).toEqual([
      'archive-market',
      'archive-breadth',
      'archive-turnover',
      'archive-main-fund-flow',
      'archive-sectorflow',
      'archive-macro',
    ]);
    expect(records.find(record => record.kind === 'archive-macro')).toMatchObject({ status: 'MISSING', data: null });
    expect(records.some(record => record.kind === 'archive-northbound')).toBe(false);
  });

  it('maps main fund flow to its independent archive contract with raw provenance', () => {
    const records = mapArchiveSnapshotToRecords({
      dayKey: '2026-08-03', capturedAt: '2026-08-03T07:00:00.000Z',
      snapshot: {
        schemaVersion: 'archive_snapshot.v1', fetchedAt: '2026-08-03T07:00:00.000Z',
        datasets: {
          mainFundFlow: {
            status: 'READY', source: '东方财富主力资金流', fetchedAt: '2026-08-03T07:00:00.000Z',
            observedAt: null, effectiveAvailableAt: '2026-08-03T07:00:00.000Z',
            values: { mainInflow: 150, mainNetDirection: 'INFLOW', superLargeNetDirection: 'OUTFLOW', raw: { f135: 150, f137: 1, f140: -1 } },
          },
        },
      },
    });
    const record = records.find(item => item.kind === 'archive-main-fund-flow');
    expect(record).toMatchObject({ domainId: 'mainFundFlow', status: 'READY', data: { mainInflow: 150, mainNetDirection: 'INFLOW' } });
    expect(record.rawPayload.values.raw).toEqual({ f135: 150, f137: 1, f140: -1 });
  });

  it('exports a readable sectioned Markdown archive for VSCode', () => {
    const markdown = archiveBundleToMarkdown({
      dayKey: '2026-08-03',
      records: [{
        recordId: 'quant-northbound-1',
        kind: 'quant-northbound',
        source: 'Fund Tracker Pro',
        sourceUrl: 'https://example.com/nav',
        capturedAt: '2026-08-03T07:00:00.000Z',
        status: 'READY',
        data: { totalCumulativeYi: 123.45 },
        quality: { reachable: true },
      }],
    });

    expect(markdown).toContain('# 市场数据归档');
    expect(markdown).toContain('## 1. 历史误标北向记录');
    expect(markdown).toContain('### 数据');
    expect(markdown).toContain('totalCumulativeYi');
    expect(markdown).not.toContain('来源路径');
    expect(markdown).not.toContain('example.com');
  });

  it('renders market assets as a compact review table instead of one JSON noise cell', () => {
    const markdown = archiveBundleToMarkdown({
      dayKey: '2026-08-03',
      records: [{
        recordId: 'market-1',
        kind: 'market',
        source: 'Tencent',
        status: 'READY',
        data: { assets: [{ id: 'sh000001', name: '上证指数', price: 3809.66, change: -22.61, percent: -0.0059 }] },
      }],
    });

    expect(markdown).toContain('| 资产 | 代码 | 价格 | 涨跌 | 涨跌幅 |');
    expect(markdown).toContain('| 上证指数 | sh000001 | `3809.66` | `-22.61` | `-0.59%` |');
    expect(markdown).not.toContain('"price":3809.66');
  });
});
