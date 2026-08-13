// AI 外部数据代理候选与失败轮换测试
import { describe, expect, it, vi } from 'vitest';

// ---
import {
  buildCorsProxyCandidates,
  fetchJsonWithProxyFallback,
  fetchTextWithProxyFallback,
} from '../utils/ai/proxy';

describe('AI external proxy fallback', () => {
  it('never exposes the direct external URL as a browser fetch candidate', () => {
    const targetUrl = 'https://qt.gtimg.cn/q=us.IXIC';
    const candidates = buildCorsProxyCandidates({
      proxyMode: 'custom',
      customProxyUrl: 'https://proxy.example/?url={{url}}',
    }, targetUrl);

    expect(candidates.length).toBeGreaterThanOrEqual(3);
    expect(candidates.map(candidate => candidate.url)).not.toContain(targetUrl);
    expect(candidates[0]).toMatchObject({ source: 'custom-proxy' });
  });

  it('rotates to the next proxy when the preferred route fails', async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 502 })
      .mockResolvedValueOnce({
        ok: true,
        text: async () => JSON.stringify({ contents: 'proxy payload' }),
      });

    const result = await fetchTextWithProxyFallback({
      proxyMode: 'custom',
      customProxyUrl: 'https://proxy.example/?url={{url}}',
    }, 'https://example.test/data', { fetchImpl });

    expect(result).toMatchObject({ text: 'proxy payload', source: 'allorigins-json' });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('propagates caller cancellation without trying another proxy', async () => {
    const controller = new AbortController();
    const abortError = new Error('cancelled');
    abortError.name = 'AbortError';
    const fetchImpl = vi.fn().mockImplementation(async () => {
      controller.abort();
      throw abortError;
    });

    await expect(fetchTextWithProxyFallback({}, 'https://example.test/data', {
      fetchImpl,
      signal: controller.signal,
    })).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('unwraps JSON proxy payloads after rotating away from a failed route', async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ contents: JSON.stringify({ data: { value: 7 } }) }),
      });

    const result = await fetchJsonWithProxyFallback({
      proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url={{url}}',
    }, 'https://example.test/data.json', { fetchImpl });

    expect(result.data).toEqual({ data: { value: 7 } });
    expect(result.source).toBe('allorigins-json');
  });
});
