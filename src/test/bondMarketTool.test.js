// 中债公开收益率曲线信用利差工具的真实来源与安全边界测试
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ---
import { buildFullSystemPrompt } from '../utils/ai/prompts/system';
import { defineTools } from '../utils/ai/tools-definitions';
import { HANDLER_MAP } from '../utils/ai/tools/handlers';

const workerPayload = {
  schemaVersion: 'bond-credit-spread.v1',
  status: 'READY',
  sourceUrl: 'https://yield.chinabond.com.cn/cbweb-cbrc-web/cbrc/showCbrc?locale=zh_CN',
  asOf: '2026-08-13',
  observedAt: '2026-08-13T09:30:00.000Z',
  effectiveAvailableAt: '2026-08-13T10:00:00.000Z',
  fetchedAt: '2026-08-13T10:00:00.000Z',
  staleAfter: '2026-08-17T09:30:00.000Z',
  spreads: [
    { spreadKey: 'AAA_CP_NOTE_MINUS_GOVERNMENT', label: 'AAA中短期票据-国债', maturityYears: 1, rating: 'AAA', governmentYieldPct: 1.21, creditYieldPct: 1.53, spreadBps: 32, unit: 'BASIS_POINTS', asOf: '2026-08-13' },
    { spreadKey: 'AAA_CP_NOTE_MINUS_GOVERNMENT', label: 'AAA中短期票据-国债', maturityYears: 3, rating: 'AAA', governmentYieldPct: 1.26, creditYieldPct: 1.66, spreadBps: 40, unit: 'BASIS_POINTS', asOf: '2026-08-13' },
    { spreadKey: 'AAA_CP_NOTE_MINUS_GOVERNMENT', label: 'AAA中短期票据-国债', maturityYears: 5, rating: 'AAA', governmentYieldPct: 1.40, creditYieldPct: 1.76, spreadBps: 36, unit: 'BASIS_POINTS', asOf: '2026-08-13' },
    { spreadKey: 'AAA_CP_NOTE_MINUS_GOVERNMENT', label: 'AAA中短期票据-国债', maturityYears: 10, rating: 'AAA', governmentYieldPct: 1.70, creditYieldPct: 2.07, spreadBps: 37, unit: 'BASIS_POINTS', asOf: '2026-08-13' },
    { spreadKey: 'AAA_COMMERCIAL_BANK_MINUS_GOVERNMENT', label: 'AAA商业银行普通债-国债', maturityYears: 1, rating: 'AAA', governmentYieldPct: 1.21, creditYieldPct: 1.49, spreadBps: 28, unit: 'BASIS_POINTS', asOf: '2026-08-13' },
    { spreadKey: 'AAA_COMMERCIAL_BANK_MINUS_GOVERNMENT', label: 'AAA商业银行普通债-国债', maturityYears: 3, rating: 'AAA', governmentYieldPct: 1.26, creditYieldPct: 1.55, spreadBps: 29, unit: 'BASIS_POINTS', asOf: '2026-08-13' },
    { spreadKey: 'AAA_COMMERCIAL_BANK_MINUS_GOVERNMENT', label: 'AAA商业银行普通债-国债', maturityYears: 5, rating: 'AAA', governmentYieldPct: 1.40, creditYieldPct: 1.61, spreadBps: 21, unit: 'BASIS_POINTS', asOf: '2026-08-13' },
    { spreadKey: 'AAA_COMMERCIAL_BANK_MINUS_GOVERNMENT', label: 'AAA商业银行普通债-国债', maturityYears: 10, rating: 'AAA', governmentYieldPct: 1.70, creditYieldPct: 1.96, spreadBps: 26, unit: 'BASIS_POINTS', asOf: '2026-08-13' },
  ],
};

describe('get_bond_market_data', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-14T00:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('returns same-date same-maturity AAA credit spreads from ChinaBond curves', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => workerPayload,
    }));

    const result = await HANDLER_MAP.get('get_bond_market_data')({
      args: {},
      settings: { cfWorkerUrl: 'https://worker.example', cfWorkerSecret: 'secret' },
    });

    expect(result.output).toContain('AAA中短期票据-国债');
    expect(result.output).toContain('1Y');
    expect(result.output).toContain('32.00 bp');
    expect(result.output).not.toContain('DISABLED');
    expect(result.output).not.toContain('000012');
    expect(result.evidence[0]).toMatchObject({
      status: 'READY',
      source: 'ChinaBond CCDC public yield curves',
      observedAt: '2026-08-13T09:30:00.000Z',
      effectiveAvailableAt: expect.any(String),
      unit: 'BASIS_POINTS',
      grain: 'ccdc_aaa_cp_note_minus_government_by_maturity',
      data: { asOf: '2026-08-13' },
    });
  });

  it('reports tightening or widening only when the Worker supplies a prior-date delta', async () => {
    const directionalPayload = {
      ...workerPayload,
      previousAsOf: '2026-08-12',
      directionAvailable: true,
      spreads: workerPayload.spreads.map(item => ({
        ...item,
        previousAsOf: '2026-08-12',
        previousSpreadBps: item.spreadBps + 1,
        deltaBps: -1,
        direction: 'TIGHTENING',
      })),
    };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => directionalPayload }));

    const result = await HANDLER_MAP.get('get_bond_market_data')({
      args: {}, settings: { cfWorkerUrl: 'https://worker.example', cfWorkerSecret: 'secret' },
    });

    expect(result.output).toContain('方向=收窄');
    expect(result.output).toContain('变动=-1.00 bp');
    expect(result.evidence[0].data).toMatchObject({ previousAsOf: '2026-08-12' });
  });

  it('keeps a scheduled publication time separate from publishedAt in evidence', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        ...workerPayload,
        publishedAt: null,
        scheduledPublicationAt: '2026-08-13T09:30:00.000Z',
      }),
    }));

    const result = await HANDLER_MAP.get('get_bond_market_data')({
      args: {}, settings: { cfWorkerUrl: 'https://worker.example', cfWorkerSecret: 'secret' },
    });

    expect(result.evidence[0]).toMatchObject({ publishedAt: null });
    expect(result.evidence[0].data).toMatchObject({
      scheduledPublicationAt: '2026-08-13T09:30:00.000Z',
    });
  });

  it('fails closed without substituting bond-index returns when the official curve source fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 502,
      json: async () => ({ schemaVersion: 'bond-credit-spread.v1', status: 'ERROR', reason: 'CHINABOND_UPSTREAM_HTTP_503', spreads: [] }),
    }));

    const result = await HANDLER_MAP.get('get_bond_market_data')({
      args: {},
      settings: { cfWorkerUrl: 'https://worker.example', cfWorkerSecret: 'secret' },
    });

    expect(result.output).toContain('未使用债券指数涨跌幅替代信用利差');
    expect(result.evidence[0]).toMatchObject({
      status: 'ERROR',
      reason: 'CHINABOND_UPSTREAM_HTTP_503',
    });
  });

  it('fails closed when a worker response has an invalid source or numeric payload', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        schemaVersion: 'bond-credit-spread.v1',
        status: 'READY',
        sourceUrl: 'https://untrusted.example/curve',
        spreads: [{ spreadKey: 'AAA_CP_NOTE_MINUS_GOVERNMENT', maturityYears: 1, spreadBps: '32', unit: 'BASIS_POINTS' }],
      }),
    }));

    const result = await HANDLER_MAP.get('get_bond_market_data')({
      args: {},
      settings: { cfWorkerUrl: 'https://worker.example', cfWorkerSecret: 'secret' },
    });

    expect(result.evidence[0]).toMatchObject({ status: 'ERROR', reason: 'BOND_CREDIT_SPREAD_WORKER_SCHEMA_INVALID' });
  });

  it('does not accept an empty READY payload as complete market evidence', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        ...workerPayload,
        spreads: [],
      }),
    }));

    const result = await HANDLER_MAP.get('get_bond_market_data')({
      args: {}, settings: { cfWorkerUrl: 'https://worker.example', cfWorkerSecret: 'secret' },
    });

    expect(result.evidence[0]).toMatchObject({ status: 'ERROR', reason: 'BOND_CREDIT_SPREAD_WORKER_SCHEMA_INVALID' });
  });

  it('rejects duplicate maturity identities from a supposedly READY worker payload', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        ...workerPayload,
        spreads: workerPayload.spreads.map(item => item.maturityYears === 3
          ? { ...item, maturityYears: 1 }
          : item),
      }),
    }));

    const result = await HANDLER_MAP.get('get_bond_market_data')({
      args: {}, settings: { cfWorkerUrl: 'https://worker.example', cfWorkerSecret: 'secret' },
    });

    expect(result.evidence[0]).toMatchObject({ status: 'ERROR', reason: 'BOND_CREDIT_SPREAD_WORKER_SCHEMA_INVALID' });
  });

  it('rejects a READY worker payload without complete freshness timestamps', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ ...workerPayload, observedAt: null, staleAfter: null }),
    }));

    const result = await HANDLER_MAP.get('get_bond_market_data')({
      args: {}, settings: { cfWorkerUrl: 'https://worker.example', cfWorkerSecret: 'secret' },
    });

    expect(result.evidence[0]).toMatchObject({ status: 'ERROR', reason: 'BOND_CREDIT_SPREAD_WORKER_SCHEMA_INVALID' });
  });

  it('preserves a worker MISSING status instead of converting a validated source gap into transport ERROR', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 502,
      json: async () => ({
        schemaVersion: 'bond-credit-spread.v1',
        status: 'MISSING',
        reason: 'CHINABOND_CURVE_HEADER_MISSING',
        sourceUrl: 'https://yield.chinabond.com.cn/cbweb-cbrc-web/cbrc/showCbrc?locale=zh_CN',
        spreads: [],
      }),
    }));

    const result = await HANDLER_MAP.get('get_bond_market_data')({
      args: {}, settings: { cfWorkerUrl: 'https://worker.example', cfWorkerSecret: 'secret' },
    });

    expect(result.evidence.map(item => item.status)).toEqual(['MISSING', 'MISSING']);
    expect(result.output).toContain('数据状态：MISSING');
  });

  it('keeps a complete credit family READY when the other family is missing', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        ...workerPayload,
        status: 'DEGRADED',
        reason: 'CHINABOND_CURVE_PARTIAL',
        spreads: workerPayload.spreads.filter(item => item.spreadKey === 'AAA_CP_NOTE_MINUS_GOVERNMENT'),
      }),
    }));

    const result = await HANDLER_MAP.get('get_bond_market_data')({
      args: {}, settings: { cfWorkerUrl: 'https://worker.example', cfWorkerSecret: 'secret' },
    });

    expect(result.evidence.map(item => item.status)).toEqual(['DEGRADED', 'MISSING']);
  });

  it('marks an otherwise valid source stale after the declared staleAfter time', async () => {
    vi.setSystemTime(new Date('2026-08-18T00:00:00.000Z'));
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => workerPayload,
    }));

    const result = await HANDLER_MAP.get('get_bond_market_data')({
      args: {}, settings: { cfWorkerUrl: 'https://worker.example', cfWorkerSecret: 'secret' },
    });

    expect(result.evidence.map(item => item.status)).toEqual(['STALE', 'STALE']);
    expect(result.output).toContain('CHINABOND_CURVE_STALE');
  });

  it('marks an otherwise valid source stale at the exact declared staleAfter time', async () => {
    vi.setSystemTime(new Date(workerPayload.staleAfter));
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => workerPayload,
    }));

    const result = await HANDLER_MAP.get('get_bond_market_data')({
      args: {}, settings: { cfWorkerUrl: 'https://worker.example', cfWorkerSecret: 'secret' },
    });

    expect(result.evidence.map(item => item.status)).toEqual(['STALE', 'STALE']);
    expect(result.output).toContain('CHINABOND_CURVE_STALE');
  });

  it('advertises the official curve definition and not the former index-return proxy', () => {
    const tool = defineTools({}).find(item => item.function.name === 'get_bond_market_data');
    const prompt = buildFullSystemPrompt();

    expect(tool.function.description).toContain('中债');
    expect(tool.function.description).toContain('同日同期限');
    expect(tool.function.description).toContain('bp');
    expect(tool.function.description).not.toContain('000012');
    expect(tool.function.description).not.toContain('DISABLED');
    expect(prompt).toContain('中债同日同期限');
    expect(prompt).toContain('不得使用债券指数涨跌幅替代信用利差');
  });

  it('does not upgrade a DEGRADED worker payload to READY family evidence', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        ...workerPayload,
        status: 'DEGRADED',
        reason: 'CHINABOND_CURVE_PARTIAL',
        spreads: workerPayload.spreads.filter(item => item.spreadKey === 'AAA_CP_NOTE_MINUS_GOVERNMENT'),
      }),
    }));

    const result = await HANDLER_MAP.get('get_bond_market_data')({
      args: {}, settings: { cfWorkerUrl: 'https://worker.example', cfWorkerSecret: 'secret' },
    });

    expect(result.evidence.map(item => item.status)).toEqual(['DEGRADED', 'MISSING']);
  });

  it('rejects a READY worker payload whose curve rows are not same-day as the declared observation', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        ...workerPayload,
        spreads: workerPayload.spreads.map((item, index) => index === 0
          ? { ...item, asOf: '2026-08-12' }
          : item),
      }),
    }));

    const result = await HANDLER_MAP.get('get_bond_market_data')({
      args: {}, settings: { cfWorkerUrl: 'https://worker.example', cfWorkerSecret: 'secret' },
    });

    expect(result.evidence[0]).toMatchObject({ status: 'ERROR', reason: 'BOND_CREDIT_SPREAD_WORKER_SCHEMA_INVALID' });
  });

  it('rejects a direction claim without a previous direction for every curve row', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ...workerPayload, directionAvailable: true, previousAsOf: '2026-08-12' }),
    }));

    const result = await HANDLER_MAP.get('get_bond_market_data')({
      args: {}, settings: { cfWorkerUrl: 'https://worker.example', cfWorkerSecret: 'secret' },
    });

    expect(result.evidence[0]).toMatchObject({ status: 'ERROR', reason: 'BOND_CREDIT_SPREAD_WORKER_SCHEMA_INVALID' });
  });
});
