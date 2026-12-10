// 历史行情工具的代理轮换、原始K线保留与技术指标禁用合同测试
import { afterEach, describe, expect, it, vi } from 'vitest';

// ---
import { fetchShanghaiCompositeDailyCloses, HANDLER_MAP } from '../utils/ai/tools/handlers';

const rows = Array.from({ length: 12 }, (_, index) => [
  `2026-08-${String(index + 1).padStart(2, '0')}`,
  100 + index,
  101 + index,
  102 + index,
  99 + index,
  1000 + index,
]);

afterEach(() => vi.unstubAllGlobals());

describe('get_market_historical_intraday source contract', () => {
  it('rotates proxy sources and keeps raw monthly OHLCV while disabling unsupported derivations', async () => {
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 502, json: async () => null })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ data: { sh000001: { month: rows } } }) });
    vi.stubGlobal('fetch', fetchSpy);

    const result = await HANDLER_MAP.get('get_market_historical_intraday')({
      args: { code: 'sh000001', period: 'month', count: 12 },
      settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url={{url}}' },
    });

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy.mock.calls[1][0]).toContain('api.allorigins.win');
    expect(result.evidence[0]).toMatchObject({ status: 'READY', data: { bars: expect.any(Array) } });
    expect(result.evidence[1]).toMatchObject({ status: 'DISABLED', reason: 'TECHNICAL_INDICATORS_REQUIRE_DAY_OR_WEEK_AND_MINIMUM_SAMPLES' });
    expect(result.output).toContain('技术派生：DISABLED');
    expect(result.output).toContain('恢复条件');
  });

  it('uses the rotating proxy contract for market-review outcome bars', async () => {
    const payload = { data: { sh000001: { day: [['2026-08-13', '100', '101']] } } };
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 502 })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ contents: JSON.stringify(payload) }) });
    vi.stubGlobal('fetch', fetchSpy);

    const result = await fetchShanghaiCompositeDailyCloses({
      proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url={{url}}',
    });

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy.mock.calls[1][0]).toContain('api.allorigins.win');
    expect(result).toEqual([{ date: '2026-08-13', close: 101 }]);
  });

  it('does not normalize an impossible K-line date into a READY observation', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ data: { sh000001: { month: [['2026-02-30', '100', '101', '102', '99', '1000']] } } }),
    });
    vi.stubGlobal('fetch', fetchSpy);

    const result = await HANDLER_MAP.get('get_market_historical_intraday')({
      args: { code: 'sh000001', period: 'month', count: 1 }, settings: {},
    });

    expect(result.evidence[0]).toMatchObject({ status: 'MISSING', reason: 'INVALID_SOURCE_FIELDS' });
  });

  it('marks a K-line stale at the exact period freshness boundary', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-02T07:00:00.000Z'));
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ data: { sh000001: { month: [['2026-08-01', '100', '101', '102', '99', '1000']] } } }),
    }));

    try {
      const result = await HANDLER_MAP.get('get_market_historical_intraday')({
        args: { code: 'sh000001', period: 'month', count: 1 }, settings: {},
      });

      expect(result.evidence[0]).toMatchObject({ status: 'STALE', reason: 'MARKET_OBSERVATION_STALE' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('degrades an ETF technical series when only unadjusted K-lines are available', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ data: { sh511260: {
        day: [['2026-08-13', '90', '91', '92', '89', '1000']],
      } } }),
    });
    vi.stubGlobal('fetch', fetchSpy);

    const result = await HANDLER_MAP.get('get_market_historical_intraday')({
      args: { code: 'sh511260', period: 'day', count: 1 }, settings: {},
    });

    expect(result.evidence[0]).toMatchObject({ status: 'DEGRADED', reason: 'ETF_UNADJUSTED_SERIES' });
    expect(result.evidence[0].data.bars[0]).toMatchObject({ close: 91 });
    expect(result.evidence[0].qualityFlags).toContain('RAW_UNADJUSTED_ETF_SERIES');
  });

  it('degrades a mixed series when any source bar has an invalid date or numeric field', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ data: { sh000001: { day: [
        ['2026-08-12', '100', '101', '102', '99', '1000'],
        ['2026-02-30', '100', '101', '102', '99', '1000'],
        ['2026-08-13', '100x', '101', '102', '99', '1000'],
      ] } } }),
    });
    vi.stubGlobal('fetch', fetchSpy);

    const result = await HANDLER_MAP.get('get_market_historical_intraday')({
      args: { code: 'sh000001', period: 'day', count: 3 }, settings: {},
    });

    expect(result.evidence[0]).toMatchObject({ status: 'DEGRADED', reason: 'INVALID_SOURCE_FIELDS' });
    expect(result.evidence[1]).toMatchObject({ status: 'DISABLED', reason: 'TECHNICAL_INDICATORS_REQUIRE_DAY_OR_WEEK_AND_MINIMUM_SAMPLES' });
    expect(result.evidence[0].data.bars).toHaveLength(1);
  });

  it('degrades a K-line series when volume is non-numeric or negative', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-13T12:00:00Z'));
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ data: { sh000001: { day: [
        ['2026-08-12', '100', '101', '102', '99', 'not-a-number'],
        ['2026-08-13', '100', '101', '102', '99', '-1'],
      ] } } }),
    });
    vi.stubGlobal('fetch', fetchSpy);

    try {
      const result = await HANDLER_MAP.get('get_market_historical_intraday')({
        args: { code: 'sh000001', period: 'day', count: 2 }, settings: {},
      });

      expect(result.evidence[0]).toMatchObject({ status: 'MISSING', reason: 'INVALID_SOURCE_FIELDS' });
      expect(result.evidence[0].data.bars).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('propagates caller cancellation instead of converting it into a normal tool error', async () => {
    const controller = new AbortController();
    const fetchSpy = vi.fn().mockRejectedValue(Object.assign(new Error('cancelled'), { name: 'AbortError' }));
    vi.stubGlobal('fetch', fetchSpy);

    await expect(HANDLER_MAP.get('get_market_historical_intraday')({
      args: { code: 'sh000001', period: 'day', count: 20 },
      settings: {},
      signal: controller.signal,
    })).rejects.toMatchObject({ name: 'AbortError' });
  });
});
