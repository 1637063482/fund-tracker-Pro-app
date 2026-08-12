// 行情请求取消信号测试
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchIntradayTrend, fetchMultiPeriodKLines, parseLlmLimitEventCounts } from '../utils/ai/market-data';

describe('结构化行情历史抓取', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('LLM分时仅保留15分钟采样点，不暴露每分钟原始点', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      json: async () => ({ data: { sh000001: { data: { data: [
        '0930 3809.66',
        '0931 3810.12',
        '0945 3811.22',
        '0946 3811.50',
        '1000 3815.99',
      ] } } } }),
    }));

    const result = await fetchIntradayTrend('sh000001', { proxyMode: 'custom', customProxyUrl: 'https://proxy/?url=' }, { includeStructured: true });

    expect(result.data).toMatchObject({ code: 'sh000001', granularity: 'minute', sample: 'M15' });
    expect(result.data.points).toEqual([
      { time: '09:30', price: 3809.66 },
      { time: '09:45', price: 3811.22 },
      { time: '10:00', price: 3815.99 },
    ]);
  });

  it('保留日周月K线的完整开高低收和成交量', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      json: async () => ({ data: { sh000001: { day: [['2026-08-01', '3800', '3810', '3820', '3790', '123']] } } }),
    }));

    const result = await fetchMultiPeriodKLines('sh000001', 'day', 60, { proxyMode: 'custom', customProxyUrl: 'https://proxy/?url=' }, null, { includeStructured: true });

    expect(result.data).toMatchObject({ code: 'sh000001', period: 'day', count: 60 });
    expect(result.data.rows).toEqual([{ date: '2026-08-01', open: 3800, close: 3810, high: 3820, low: 3790, volume: 123 }]);
  });

  it('解析LLM独立获取的涨跌停家数', () => {
    expect(parseLlmLimitEventCounts({
      data: { ydlist: [{ t: 4, ct: 97 }, { t: 8, ct: 1 }] },
    })).toEqual({ limitUpCount: 97, limitDownCount: 1 });
  });

  it('stops an intraday request when the analysis signal is cancelled', async () => {
    const controller = new AbortController();
    const fetchSpy = vi.fn().mockImplementation(() => {
      controller.abort();
      return Promise.reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
    });
    vi.stubGlobal('fetch', fetchSpy);

    await expect(fetchIntradayTrend('sh000001', {}, {
      includeStructured: true,
      signal: controller.signal,
    })).rejects.toMatchObject({ name: 'AbortError' });
  });
});
