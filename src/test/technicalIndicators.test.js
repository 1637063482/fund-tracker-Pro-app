// MACD 与布林带的固定向量、种子和暖机窗口测试
import { describe, expect, it, vi } from 'vitest';

// ---
import { calculateBollingerWindow, calculateMACD } from '../utils/ai/metrics/technical';
import { HANDLER_MAP } from '../utils/ai/tools/handlers';

describe('validated technical indicators', () => {
  it('seeds EMA with SMA and exposes MACD only after the signal warmup', () => {
    const values = Array.from({ length: 40 }, (_, index) => index + 1);
    const result = calculateMACD(values, { fastPeriod: 12, slowPeriod: 26, signalPeriod: 9 });

    expect(result.status).toBe('READY');
    expect(result.warmupSamples).toBe(34);
    expect(result.sampleSize).toBe(40);
    expect(result.series[24].dif).toBeNull();
    expect(result.series[25]).toMatchObject({ dif: 7, dea: null, histogram: null });
    expect(result.series[32].dea).toBeNull();
    expect(result.series[33]).toMatchObject({ dif: 7, dea: 7, histogram: 0 });
    expect(result.latest).toMatchObject({ dif: 7, dea: 7, histogram: 0 });
  });

  it('reports explicit MACD warmup state rather than partial values', () => {
    const result = calculateMACD(Array.from({ length: 33 }, (_, index) => index + 1));

    expect(result).toMatchObject({ status: 'MISSING', reason: 'WARMING_UP', sampleSize: 33, warmupSamples: 34 });
    expect(result.latest).toBeNull();
  });

  it('uses exactly the declared Bollinger window and population deviation', () => {
    const ready = calculateBollingerWindow(Array.from({ length: 25 }, (_, index) => index + 1), { window: 20, multiplier: 2 });
    const warming = calculateBollingerWindow(Array.from({ length: 19 }, (_, index) => index + 1), { window: 20, multiplier: 2 });

    expect(ready.status).toBe('READY');
    expect(ready.sampleSize).toBe(25);
    expect(ready.window).toBe(20);
    expect(ready.middle).toBeCloseTo(15.5, 10);
    expect(ready.upper).toBeCloseTo(27.0325625947, 8);
    expect(ready.lower).toBeCloseTo(3.9674374053, 8);
    expect(warming).toMatchObject({ status: 'MISSING', reason: 'WARMING_UP', sampleSize: 19, requiredSamples: 20 });
  });

  it('returns MACD and Bollinger metadata from the handler while POC/VA remain disabled', async () => {
    const bars = Array.from({ length: 40 }, (_, index) => {
      const value = index + 1;
      const date = new Date(Date.UTC(2026, 0, index + 1)).toISOString().slice(0, 10);
      return [date, String(value), String(value), String(value + 1), String(Math.max(0.1, value - 1)), '1000'];
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ json: async () => ({ data: { sh000001: { day: bars } } }) }));

    const result = await HANDLER_MAP.get('get_market_historical_intraday')({
      args: { code: 'sh000001', period: 'day', count: 40 },
      settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url=' },
    });

    expect(result.output).toContain('MACD(12,26,9): READY');
    expect(result.output).toContain('DIF=7.0000 | DEA=7.0000 | 柱=0.0000');
    expect(result.output).toContain('样本=40 | 暖机=34');
    expect(result.output).toContain('布林带(20,2): READY');
    expect(result.output).toContain('POC/VA：DISABLED');
    expect(result.output).not.toMatch(/机构护盘|筹码支撑/);
  });
});
