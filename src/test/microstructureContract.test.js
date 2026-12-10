// 微观结构 Worker 的固定路由、鉴权和交易所回购语义测试
import { afterEach, describe, expect, it, vi } from 'vitest';

// ---
import { HANDLER_MAP } from '../utils/ai/tools/handlers';

afterEach(() => vi.unstubAllGlobals());

describe('get_market_microstructure', () => {
  it('uses the configured Cloudflare Worker with bearer auth and preserves exchange-repo semantics', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        liquidity: { ON_level: 'normal', ON_rate: 1.8, ON_change_bp: 2, DR007_proxy_level: 'high', DR007_proxy_rate: 2.1, DR007_change_bp: 5 },
        derivatives: {}, overall_signal: 'manual_review',
      }),
    });
    vi.stubGlobal('fetch', fetchSpy);

    const result = await HANDLER_MAP.get('get_market_microstructure')({
      args: {},
      settings: { cfWorkerUrl: 'https://worker.example', cfWorkerSecret: 'secret' },
    });

    expect(fetchSpy).toHaveBeenCalledWith(
      'https://worker.example/api/market-microstructure',
      expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer secret' }) }),
    );
    expect(result.output).toContain('交易所7日回购代理(GC007，非银行间DR007)');
    expect(result.output).toContain('【程序预计算】；人工复核必需');
    expect(result.output).not.toContain('【人工复核】');
    expect(result.output).not.toContain('GC007=银行间 DR007');
    expect(result.evidence[0].status).toBe('DEGRADED');
  });

  it('fails closed without a fixed Worker URL and secret', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const result = await HANDLER_MAP.get('get_market_microstructure')({ args: {}, settings: {} });

    expect(result.evidence[0]).toMatchObject({ status: 'ERROR', reason: 'MISSING_WORKER_URL' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('keeps strict numeric strings usable while dropping polluted derivative fields', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        liquidity: {
          ON_level: 'normal', ON_rate: '1.8', ON_change_bp: '2',
          DR007_proxy_level: 'high', DR007_proxy_rate: '2.1', DR007_change_bp: '5',
        },
        derivatives: {
          IF: { settlement: '4001x', spotClose: '4000', basisPct: '-0.2%', volume: 'bad', openInterest: null },
        },
        overall_signal: 'BUY', timestamp: '2026-08-13T08:00:00.000Z',
      }),
    }));

    const result = await HANDLER_MAP.get('get_market_microstructure')({
      args: {}, settings: { cfWorkerUrl: 'https://worker.example', cfWorkerSecret: 'secret' },
    });

    expect(result.evidence[0].status).toBe('DEGRADED');
    expect(result.output).toContain('1.800');
    expect(result.output).toContain('2.100');
    expect(result.output).not.toContain('4001');
    expect(result.output).not.toContain('BUY');
    expect(result.output).toContain('DATA_GAP');
  });
});
