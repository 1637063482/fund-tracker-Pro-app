// 市场技术指标工具的不可靠派生信号安全边界测试
import { describe, expect, it, vi } from 'vitest';

// ---
import { buildFullSystemPrompt } from '../utils/ai/prompts/system';
import { defineTools } from '../utils/ai/tools-definitions';
import { bindAnswerContractEvidence } from '../utils/ai/answer-contract';
import { HANDLER_MAP } from '../utils/ai/tools/handlers';

const dailyBars = Array.from({ length: 120 }, (_, index) => {
  const base = 100 + index;
  return [`2026-01-${String((index % 28) + 1).padStart(2, '0')}`, String(base), String(base + 1), String(base + 2), String(base - 1), String(1000 + index)];
});

describe('get_market_historical_intraday', () => {
  it('defaults daily display to 20 bars while retaining 60 bars for indicator calculations', async () => {
    const bars = Array.from({ length: 80 }, (_, index) => {
      const date = new Date(Date.UTC(2026, 0, index + 1)).toISOString().slice(0, 10);
      const value = 100 + index;
      return [date, String(value), String(value + 1), String(value + 2), String(value - 1), '1000'];
    });
    const fetchSpy = vi.fn().mockResolvedValue({
      json: async () => ({ data: { sh000001: { day: bars } } }),
    });
    vi.stubGlobal('fetch', fetchSpy);

    const result = await HANDLER_MAP.get('get_market_historical_intraday')({
      args: { code: 'sh000001', period: 'day' },
      settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url=' },
    });

    expect(decodeURIComponent(fetchSpy.mock.calls[0][0])).toContain('param=sh000001,day,,,60,');
    expect(result.output).toContain('共 20 根');
    expect(result.output).toContain('逐根OHLC(最近20根)');
    expect(result.evidence[0].data).toMatchObject({
      requestedSampleSize: 20,
      calculationSampleSize: 60,
      displaySampleSize: 20,
    });
    expect(result.evidence[0].data.bars).toHaveLength(20);
    expect(result.evidence[1].data).toMatchObject({
      requestedSampleSize: 20,
      fetchCount: 60,
      calculationSampleSize: 60,
      displaySampleSize: 20,
      ma: expect.objectContaining({ ma60: expect.any(Number) }),
      macd: { status: 'READY' },
      bollinger: { status: 'READY' },
    });
    expect(result.evidence[1].data).not.toHaveProperty('bars');
  });

  it('keeps an explicit daily display count while allowing internal 60-bar warmup', async () => {
    const bars = Array.from({ length: 80 }, (_, index) => {
      const date = new Date(Date.UTC(2026, 0, index + 1)).toISOString().slice(0, 10);
      const value = 100 + index;
      return [date, String(value), String(value + 1), String(value + 2), String(value - 1), '1000'];
    });
    const fetchSpy = vi.fn().mockResolvedValue({
      json: async () => ({ data: { sh000001: { day: bars } } }),
    });
    vi.stubGlobal('fetch', fetchSpy);

    const result = await HANDLER_MAP.get('get_market_historical_intraday')({
      args: { code: 'sh000001', period: 'day', count: 12 },
      settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url=' },
    });

    expect(decodeURIComponent(fetchSpy.mock.calls[0][0])).toContain('param=sh000001,day,,,60,');
    expect(result.output).toContain('共 12 根');
    expect(result.evidence[0].data.bars).toHaveLength(12);
    expect(result.evidence[0].data).toMatchObject({
      requestedSampleSize: 12,
      calculationSampleSize: 60,
      displaySampleSize: 12,
    });
    expect(result.evidence[1].data).toMatchObject({
      requestedSampleSize: 12,
      fetchCount: 60,
      calculationSampleSize: 60,
      displaySampleSize: 12,
    });
  });

  it('keeps raw OHLCV and validated indicators while disabling volume-profile signals', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      json: async () => ({ data: { sh000001: { day: dailyBars } } }),
    }));

    const result = await HANDLER_MAP.get('get_market_historical_intraday')({
      args: { code: 'sh000001', period: 'day', count: 120 },
      settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url=' },
    });

    expect(result.output).toContain('POC/VA：DISABLED');
    expect(result.output).toContain('日线 OHLCV 不能解释为真实 volume-at-price');
    expect(result.output).toContain('ATR(14)');
    expect(result.output).toContain('RSI(14)');
    expect(result.output).toContain('MA20=');
    expect(result.output).toContain('逐根OHLC');
    expect(result.output).toContain('量');
    expect(result.output).toContain('MACD(12,26,9): MISSING(WARMING_UP)');
    expect(result.output).toContain('布林带(20,2): READY');
    expect(result.output).not.toMatch(/Value Area|筹码|机构护盘/);
  });

  it('binds historical base and trend fields independently from disabled POC/VA', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-03-01T08:00:00.000Z'));
    const bars = Array.from({ length: 60 }, (_, index) => {
      const date = new Date(Date.UTC(2026, 0, index + 1)).toISOString().slice(0, 10);
      const value = 100 + index;
      return [date, String(value), String(value + 1), String(value + 2), String(value - 1), '1000'];
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      json: async () => ({ data: { sh000001: { day: bars } } }),
    }));

    try {
      const toolResult = await HANDLER_MAP.get('get_market_historical_intraday')({
        args: { code: 'sh000001', period: 'day', count: 20 },
        settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url=' },
      });
      const bound = bindAnswerContractEvidence({
        content: '历史行情正文。',
        claims: [
          {
            id: 'claim-close',
            text: '收盘价可确认。',
            kind: 'FACT',
            evidenceRefs: [{
              callId: 'history-call', domain: 'market', status: 'DEGRADED',
              entityRefs: ['sh000001'], fieldRefs: ['close'],
            }],
          },
          {
            id: 'claim-trend',
            text: '趋势指标可确认。',
            kind: 'INFERENCE',
            evidenceRefs: [{
              callId: 'history-call', domain: 'market', status: 'DEGRADED',
              entityRefs: ['sh000001'], fieldRefs: ['trend'],
            }],
          },
          {
            id: 'claim-poc',
            text: 'POC 不可确认。',
            kind: 'FACT',
            evidenceRefs: [{
              callId: 'history-call', domain: 'market', status: 'READY',
              entityRefs: ['sh000001'], fieldRefs: ['poc'],
            }],
          },
        ],
        proposedActions: [],
      }, new Map([['history-call', {
        callIdentity: 'history-call',
        toolName: 'get_market_historical_intraday',
        status: 'DEGRADED',
        evidence: toolResult.evidence,
      }]]));

      expect(bound.claims).toEqual(expect.arrayContaining([
        expect.objectContaining({
          id: 'claim-close', supportStatus: 'SUPPORTED',
          evidenceRefs: [expect.objectContaining({ status: 'READY' })],
        }),
        expect.objectContaining({
          id: 'claim-trend', supportStatus: 'SUPPORTED',
          evidenceRefs: [expect.objectContaining({ status: 'READY' })],
        }),
        expect.objectContaining({
          id: 'claim-poc', supportStatus: 'UNSUPPORTED',
          evidenceRefs: [expect.objectContaining({ status: 'DISABLED' })],
        }),
      ]));
    } finally {
      vi.useRealTimers();
    }
  });

  it('deduplicates repeated source dates and marks the market evidence degraded', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      json: async () => ({ data: { sh000001: { day: dailyBars } } }),
    }));

    const result = await HANDLER_MAP.get('get_market_historical_intraday')({
      args: { code: 'sh000001', period: 'day', count: 120 },
      settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url=' },
    });

    expect(result.evidence[0].status).toBe('DEGRADED');
    expect(result.evidence[0].qualityFlags).toContain('DUPLICATE_DATE');
    expect(result.evidence[0].data.bars).toHaveLength(28);
    expect(new Set(result.evidence[0].data.bars.map(bar => bar.date)).size).toBe(28);
  });

  it('does not advertise disabled technical signals or request their reconstruction', () => {
    const tool = defineTools({}).find(item => item.function.name === 'get_market_historical_intraday');
    const prompt = buildFullSystemPrompt();

    expect(tool.function.description).toContain('POC/VA：DISABLED');
    expect(tool.function.description).toContain('原始 OHLCV、MA、ATR、RSI');
    expect(tool.function.description).toContain('日线 OHLCV 不能解释为真实 volume-at-price');
    expect(prompt).toContain('MACD 与布林带只有在工具明确返回 READY');
    expect(prompt).not.toMatch(/Value Area|筹码|机构护盘/);
    expect(prompt).toContain('不得用 execute_javascript、心算或改名近似重新构造');
  });

  it('computes retained ATR and RSI correctly from the minimum complete window', async () => {
    const minimumBars = dailyBars.slice(0, 15);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      json: async () => ({ data: { sh000001: { day: minimumBars } } }),
    }));

    const result = await HANDLER_MAP.get('get_market_historical_intraday')({
      args: { code: 'sh000001', period: 'day', count: 15 },
      settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url=' },
    });

    expect(result.output).toContain('ATR(14): 3.000');
    expect(result.output).toContain('RSI(14): 100');
    expect(result.output).not.toContain('K线数据库调用异常');
  });

  it('keeps raw OHLCV available when there are not enough bars for retained indicators', async () => {
    const incompleteBars = dailyBars.slice(0, 14);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      json: async () => ({ data: { sh000001: { day: incompleteBars } } }),
    }));

    const result = await HANDLER_MAP.get('get_market_historical_intraday')({
      args: { code: 'sh000001', period: 'day', count: 14 },
      settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url=' },
    });

    expect(result.output).toContain('逐根OHLC(最近14根)');
    expect(result.output).not.toContain('ATR(14)');
    expect(result.output).not.toContain('RSI(14)');
    expect(result.output).not.toContain('K线数据库调用异常');
  });

  it('includes the disabled-metric reason and recovery contract for monthly data', async () => {
    const monthlyBars = dailyBars.slice(0, 12);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      json: async () => ({ data: { sh000001: { month: monthlyBars } } }),
    }));

    const result = await HANDLER_MAP.get('get_market_historical_intraday')({
      args: { code: 'sh000001', period: 'month', count: 12 },
      settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url=' },
    });

    expect(result.output).toContain('逐根OHLC(最近12根)');
    expect(result.output).toContain('DISABLED');
    expect(result.output).toContain('原因：');
    expect(result.output).toContain('恢复条件：');
  });

  it('fetches weekly indicator warmup bars while exposing only the requested sample', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-02-10T08:00:00.000Z'));
    const weekBars = Array.from({ length: 34 }, (_, index) => {
      const date = new Date(Date.UTC(2026, 0, index + 8)).toISOString().slice(0, 10);
      const value = 100 + index;
      return [date, String(value), String(value), String(value + 1), String(value - 1), '1000'];
    });
    const fetchSpy = vi.fn().mockResolvedValue({
      json: async () => ({ data: { sh000001: { week: weekBars } } }),
    });
    vi.stubGlobal('fetch', fetchSpy);

    const result = await HANDLER_MAP.get('get_market_historical_intraday')({
      args: { code: 'sh000001', period: 'week', count: 20 },
      settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url=' },
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(decodeURIComponent(fetchSpy.mock.calls[0][0])).toContain('param=sh000001,week,,,34,');
    expect(result.evidence[0].data.bars).toHaveLength(20);
    expect(result.evidence[1]).toMatchObject({
      status: 'READY',
      data: {
        sampleSize: 34,
        fetchCount: 34,
        calculationSampleSize: 34,
        requestedSampleSize: 20,
        displaySampleSize: 20,
        macd: { status: 'READY' },
      },
    });
  });
});
