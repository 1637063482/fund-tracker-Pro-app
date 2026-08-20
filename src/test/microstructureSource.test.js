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
});
