// 普通聊天从公开入口到 provider 的取消信号集成测试
import { afterEach, describe, expect, it, vi } from 'vitest';

// ---
import { chatWithPortfolioAI } from '../utils/ai/core';
import { HANDLER_MAP } from '../utils/ai/tools/handlers';

describe('normal chat cancellation', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('forwards the caller signal through core, orchestrator and adapter fetch', async () => {
    const controller = new AbortController();
    const fetchSpy = vi.fn(async (_url, options) => {
      expect(options.signal).toBe(controller.signal);
      throw new DOMException('cancelled', 'AbortError');
    });
    vi.stubGlobal('fetch', fetchSpy);

    const pending = chatWithPortfolioAI(
      { aiProvider: 'openai', openaiApiKey: 'key', openaiModel: 'model', maxToolLoops: 2 },
      {
        computedFundsWithMetrics: [],
        totalCurrentValue: 0,
        totalProfit: 0,
        overallXirr: 0,
        overallSimpleReturn: 0,
        alpha: 0,
        deviationAmount: 0,
      },
      [],
      '请分析',
      '【纯净模式】',
      false,
      [],
      [],
      null,
      null,
      { signal: controller.signal },
    );
    controller.abort();

    await expect(pending).rejects.toMatchObject({ code: 'AI_REQUEST_CANCELLED' });
    expect(fetchSpy).toHaveBeenCalledOnce();
  });

  it('does not convert a cancelled fund data tool into a normal source error', async () => {
    const controller = new AbortController();
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(Object.assign(new Error('cancelled'), { name: 'AbortError' })));

    await expect(HANDLER_MAP.get('get_realtime_fund_data')({
      args: { fundCode: '000001' },
      settings: {},
      signal: controller.signal,
    })).rejects.toMatchObject({ name: 'AbortError' });
  });
});
