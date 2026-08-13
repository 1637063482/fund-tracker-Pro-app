// 财经新闻传输合同测试：新闻源必须经过代理并携带本轮抓取时间。
import { afterEach, describe, expect, it, vi } from 'vitest';

import { fetchFinancialNews } from '../utils/ai/financial-news';

const settings = {
  proxyMode: 'custom',
  customProxyUrl: 'https://proxy.example.test/?url={{url}}',
  tavilyApiKey: '',
  exaApiKey: '',
  serperApiKey: '',
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('financial news transport contract', () => {
  it('routes Sina feeds through the configured proxy and records fetch time', async () => {
    const nowSeconds = Math.floor(Date.now() / 1000);
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      text: async () => JSON.stringify({
        result: {
          data: [{
            title: 'market update',
            intro: 'proxy-delivered feed',
            ctime: String(nowSeconds),
            url: 'https://finance.sina.com.cn/example',
          }],
        },
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await fetchFinancialNews(settings, 'market', 3);
    const requestedUrls = fetchMock.mock.calls.map(([url]) => String(url));

    expect(requestedUrls.length).toBeGreaterThan(0);
    expect(requestedUrls.every(url => url.startsWith('https://proxy.example.test/'))).toBe(true);
    expect(requestedUrls.some(url => url.startsWith('https://feed.mix.sina.com.cn'))).toBe(false);
    expect(result.fetchedAt).toEqual(expect.any(String));
    expect(result.items[0].firstSeenAt).toBe(result.fetchedAt);
  });
});
