// 搜索引擎适配器模块：统一封装 Tavily、Exa、Serper 三家搜索 API 的调用接口，供 AI 联网搜索使用
import { buildProxyUrl } from './proxy';

// 搜索服务只允许走用户明确配置的代理；未配置时安全降级，避免 API 密钥直连外部服务。
const getConfiguredSearchUrl = (settings, targetUrl) => {
  if (settings?.proxyMode !== 'custom' || !settings?.customProxyUrl) return null;
  return buildProxyUrl(settings, targetUrl);
};

const throwIfAborted = signal => {
  if (!signal?.aborted) return;
  if (signal.reason?.name === 'AbortError') throw signal.reason;
  const error = new Error('AI request cancelled');
  error.name = 'AbortError';
  throw error;
};

export const fetchTavilyNewsItems = async (apiKey, query, settings = {}, timeRange = 'd1', maxResults = 6, signal) => {
  if (!apiKey) return [];
  throwIfAborted(signal);
  try {
    const targetUrl = 'https://api.tavily.com/search';
    const fetchUrl = getConfiguredSearchUrl(settings, targetUrl);
    if (!fetchUrl) return [];
    const bodyPayload = {
      api_key: apiKey,
      query,
      search_depth: 'advanced',
      max_results: maxResults,
      topic: 'news',
      days: timeRange === 'd1' ? 1 : (timeRange === 'w1' ? 7 : (timeRange === 'd3' ? 3 : 1)),
      include_domains: ['cls.cn', 'wallstreetcn.com', 'jin10.com', 'yicai.com', 'stcn.com', 'caixin.com'],
      exclude_domains: ['eastmoney.com', 'baidu.com', 'zhihu.com'],
    };
    const res = await fetch(fetchUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bodyPayload),
      signal,
    });
    if (!res.ok) return [];
    const data = await res.json();
    return (data.results || []).map(result => ({
      title: result.title || '',
      content: result.content || '',
      url: result.url || '',
      time: result.published_date || '',
      source: 'Tavily',
      retrieval: 'keyword_news',
    }));
  } catch (error) {
    if (signal?.aborted || error?.name === 'AbortError') throw error;
    return [];
  }
};

export const fetchExaNewsItems = async (apiKey, query, settings = {}, maxResults = 4, signal) => {
  if (!apiKey) return [];
  throwIfAborted(signal);
  try {
    const targetUrl = 'https://api.exa.ai/search';
    const fetchUrl = getConfiguredSearchUrl(settings, targetUrl);
    if (!fetchUrl) return [];
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - 3);
    const res = await fetch(fetchUrl, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json', 'x-api-key': apiKey },
      body: JSON.stringify({
        query,
        numResults: maxResults,
        useAutoprompt: true,
        startPublishedDate: startDate.toISOString(),
        contents: { highlights: { numSentences: 3, highlightsPerUrl: 2, query } },
      }),
      signal,
    });
    if (!res.ok) return [];
    const data = await res.json();
    return (data.results || []).map(result => ({
      title: result.title || '',
      content: (result.highlights || []).join('\n') || result.text || '',
      url: result.url || '',
      time: result.publishedDate || '',
      source: 'Exa',
      retrieval: 'semantic_news',
    }));
  } catch (error) {
    if (signal?.aborted || error?.name === 'AbortError') throw error;
    return [];
  }
};

export const fetchSerperNewsItems = async (apiKey, query, timeRange = 'qdr:d', maxResults = 4, settings = {}, signal) => {
  if (!apiKey) return [];
  throwIfAborted(signal);
  try {
    const bodyPayload = { q: query, num: maxResults };
    if (timeRange && timeRange !== 'all') bodyPayload.tbs = timeRange;
    const fetchUrl = getConfiguredSearchUrl(settings, 'https://google.serper.dev/search');
    if (!fetchUrl) return [];
    const res = await fetch(fetchUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-API-KEY': apiKey },
      body: JSON.stringify(bodyPayload),
      signal,
    });
    if (!res.ok) return [];
    const data = await res.json();
    return (data.organic || []).map(result => ({
      title: result.title || '',
      content: result.snippet || '',
      url: result.link || '',
      time: result.date || '',
      source: 'Serper',
      retrieval: 'keyword_news_fallback',
    }));
  } catch (error) {
    if (signal?.aborted || error?.name === 'AbortError') throw error;
    return [];
  }
};

export const fetchTavilySearch = async (apiKey, query, searchType = "news", settings = {}, timeRange = "d1", maxResults = 4, signal) => {
  if (!apiKey) return "";
  throwIfAborted(signal);
  try {
    const targetUrl = 'https://api.tavily.com/search';
    const fetchUrl = getConfiguredSearchUrl(settings, targetUrl);
    if (!fetchUrl) return '';
    const bodyPayload = {
      api_key: apiKey,
      query,
      search_depth: "basic",
      max_results: maxResults,
      topic: searchType || "news",
      days: timeRange === "d1" ? 1 : (timeRange === "w1" ? 7 : (timeRange === "d3" ? 3 : 1)),
      include_domains: ["cls.cn", "wallstreetcn.com", "jin10.com", "yicai.com", "stcn.com", "caixin.com"],
      exclude_domains: ["eastmoney.com", "baidu.com", "zhihu.com"]
    };

    const res = await fetch(fetchUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(bodyPayload), signal });
    const data = await res.json();
    if (data.results && data.results.length > 0) {
      return data.results.map(r => `【发布时间】${r.published_date || '近期'}\n【信息源】${r.url}\n【标题】${r.title}\n【量化摘要】${r.content}`).join('\n\n---\n');
    }
    return "";
  } catch (error) {
    if (signal?.aborted || error?.name === 'AbortError') throw error;
    return "";
  }
};

export const fetchExaSearch = async (apiKey, query, settings = {}, maxResults = 2, signal) => {
  if (!apiKey) return "";
  throwIfAborted(signal);
  try {
    const targetUrl = 'https://api.exa.ai/search';
    const fetchUrl = getConfiguredSearchUrl(settings, targetUrl);
    if (!fetchUrl) return '';

    const sixMonthsAgo = new Date();
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);

    const res = await fetch(fetchUrl, {
      method: 'POST',
      headers: { 'accept': 'application/json', 'content-type': 'application/json', 'x-api-key': apiKey },
      body: JSON.stringify({
        query,
        numResults: maxResults,
        useAutoprompt: true,
        startPublishedDate: sixMonthsAgo.toISOString(),
        contents: {
          highlights: { numSentences: 5, highlightsPerUrl: 3, query }
        }
      }),
      signal,
    });

    if (!res.ok) throw new Error(`Exa HTTP ${res.status}`);
    const data = await res.json();

    if (data.results && data.results.length > 0) {
      return data.results.map(r => {
        const pubDate = r.publishedDate ? r.publishedDate.split('T')[0] : '近期';
        const hlText = (r.highlights && r.highlights.length > 0)
          ? r.highlights.map(hl => `> ${hl}`).join('\n')
          : '未提取到高亮核心摘要';
        return `【发布时间】${pubDate}\n【信息源】${r.url || '缺失'}\n【文献标题】${r.title}\n【核心提取】\n${hlText}`;
      }).join('\n\n---\n');
    }
    return "";
  } catch (e) {
    if (signal?.aborted || e?.name === 'AbortError') throw e;
    console.warn("Exa 引擎执行失败:", e);
    return "";
  }
};

export const fetchSerperSearch = async (apiKey, query, timeRange = "qdr:d", maxResults = 4, settings, signal) => {
  if (!apiKey) return "";
  throwIfAborted(signal);
  try {
    const bodyPayload = { q: query, num: maxResults };
    if (timeRange && timeRange !== "all") {
      bodyPayload.tbs = timeRange;
    }

    const serperUrl = 'https://google.serper.dev/search';
    const fetchUrl = getConfiguredSearchUrl(settings, serperUrl);
    if (!fetchUrl) return '';
    const res = await fetch(fetchUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-API-KEY': apiKey },
      body: JSON.stringify(bodyPayload),
      signal,
    });
    const data = await res.json();
    if (data.organic && data.organic.length > 0) {
      return data.organic.map(r => `【发布时间】${r.date || '未知'}\n【信息源】${r.link || '缺失'}\n【网页标题】${r.title}\n【摘要】${r.snippet}`).join('\n\n---\n');
    }
    return "";
  } catch (error) {
    if (signal?.aborted || error?.name === 'AbortError') throw error;
    return "";
  }
};
