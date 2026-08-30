// 微观结构 Worker 原始行情字段的严格解析与数据缺口测试
import { afterEach, describe, expect, it, vi } from 'vitest';

import microstructureWorker from '../my-cors-proxy';

const encoded = text => new TextEncoder().encode(text).buffer;

describe('microstructure Worker source contract', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('does not turn polluted exchange-repo fields into valid rates or a recommendation', async () => {
    const fetchSpy = vi.fn().mockImplementation(async url => ({
      ok: true,
      arrayBuffer: async () => encoded(String(url).includes('sh204001') || String(url).includes('sh204007')
        ? 'var hq_str_sh204001="GC001,1.8x,1.7x,1.8x,1.9x,1.6x";var hq_str_sh204007="GC007,2.1x,2.0x,2.1x,2.2x,2.0x";'
        : ''),
    }));
    vi.stubGlobal('fetch', fetchSpy);

    const result = await microstructureWorker.fetchMicrostructure();

    expect(result.liquidity.ON_rate).toBeUndefined();
    expect(result.liquidity.DR007_proxy_rate).toBeUndefined();
    expect(result.overall_signal).toBe('DATA_GAP');
  });

  it('keeps a complete Sina snapshot signal and source freshness timestamps', async () => {
    const indexFields = Array(32).fill('');
    indexFields[0] = '沪深300';
    indexFields[2] = '4000';
    indexFields[3] = '4001';
    indexFields[4] = '4010';
    indexFields[5] = '3990';
    indexFields[30] = '2026-08-28';
    indexFields[31] = '15:00:00';
    const repo = 'var hq_str_sh204001="GC001,1.79,1.78,1.80,1.90,1.70";var hq_str_sh204007="GC007,2.09,2.08,2.10,2.20,2.00";';
    const fetchSpy = vi.fn().mockImplementation(async url => ({
      ok: true,
      arrayBuffer: async () => encoded(String(url).includes('sh204001') || String(url).includes('sh204007')
        ? repo
        : String(url).includes('us.VIX') ? '' : `var hq_str_sh000300="${indexFields.join(',')}";`),
    }));
    vi.stubGlobal('fetch', fetchSpy);

    const result = await microstructureWorker.fetchMicrostructure();

    expect(result).toMatchObject({
      overall_signal: '⚪ neutral',
      observedAt: '2026-08-28T07:00:00.000Z',
      effectiveAvailableAt: '2026-08-28T07:00:00.000Z',
      staleAfter: '2026-08-28T07:15:00.000Z',
    });
    expect(result.liquidity).toMatchObject({ ON_rate: 1.8, DR007_proxy_rate: 2.1 });
  });
});
