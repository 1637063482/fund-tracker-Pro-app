// 搜索传输合同测试：未配置代理时不得让 API 密钥直连第三方搜索服务。
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  fetchExaNewsItems,
  fetchExaSearch,
  fetchSerperNewsItems,
  fetchSerperSearch,
  fetchTavilyNewsItems,
  fetchTavilySearch,
} from '../utils/ai/search-engines';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('search transport contract', () => {
  it('fails closed for every provider when no explicit proxy is configured', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const noProxy = { proxyMode: 'allorigins' };

    const [tavilyNews, exaNews, serperNews, tavilySearch, exaSearch, serperSearch] = await Promise.all([
      fetchTavilyNewsItems('tavily-secret', 'market', noProxy),
      fetchExaNewsItems('exa-secret', 'market', noProxy),
      fetchSerperNewsItems('serper-secret', 'market', 'qdr:d', 4, noProxy),
      fetchTavilySearch('tavily-secret', 'market', 'news', noProxy),
      fetchExaSearch('exa-secret', 'market', noProxy),
      fetchSerperSearch('serper-secret', 'market', 'qdr:d', 4, noProxy),
    ]);

    expect(tavilyNews).toEqual([]);
    expect(exaNews).toEqual([]);
    expect(serperNews).toEqual([]);
    expect(tavilySearch).toBe('');
    expect(exaSearch).toBe('');
    expect(serperSearch).toBe('');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('uses the configured proxy for an enabled provider', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ results: [] }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const settings = {
      proxyMode: 'custom',
      customProxyUrl: 'https://proxy.example.test/?url={{url}}',
    };

    await fetchTavilyNewsItems('tavily-secret', 'market', settings);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/^https:\/\/proxy\.example\.test\//);
    expect(String(fetchMock.mock.calls[0][0])).not.toContain('api.tavily.com/search');
  });

  it('does not swallow caller cancellation', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const controller = new AbortController();
    controller.abort();

    await expect(fetchTavilyNewsItems(
      'tavily-secret',
      'market',
      { proxyMode: 'custom', customProxyUrl: 'https://proxy.example.test/?url={{url}}' },
      'd1',
      3,
      controller.signal,
    )).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
