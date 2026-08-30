// 财经快讯聚合模块：并行拉取新浪财经免费快讯 + 搜索引擎兜底，去重合并后供 AI 引用
import { fetchTextWithProxyFallback } from './proxy';
import { fetchExaNewsItems, fetchSerperNewsItems, fetchTavilyNewsItems, fetchTavilySearch, fetchSerperSearch } from './search-engines';
import { debugLog } from '../debugLog';
import { buildNewsEvidencePacket } from './news-evidence';

// 新浪财经栏目：免费、无需认证、结构化 JSON
const SINA_LID_MAP = {
  macro:  [
    { lid: 2509, label: '综合财经' },
    { lid: 2516, label: '要闻' },
    { lid: 2511, label: '全球' },
    { lid: 2514, label: '国际' },
  ],
  market: [
    { lid: 2510, label: 'A股' },
    { lid: 2515, label: '港股' },
    { lid: 2509, label: '综合' },
  ],
  bond:   [
    { lid: 2512, label: '债券' },
    { lid: 2509, label: '综合' },
  ],
  fund:   [
    { lid: 2513, label: '基金' },
    { lid: 2509, label: '综合' },
  ],
};

// ========================
// 新浪财经
// ========================
function buildSinaUrl(lid, limit) {
  return `https://feed.mix.sina.com.cn/api/roll/get?pageid=153&lid=${lid}&k=&num=${limit}&page=1&r=${Math.random()}`;
}

async function fetchSinaFeed(settings, lid, limit, signal) {
  const targetUrl = buildSinaUrl(lid, limit);
  const { text } = await fetchTextWithProxyFallback(settings, targetUrl, { signal });
  let data;
  try { data = JSON.parse(text); } catch { return []; }

  const now = Date.now();
  const DAY = 24 * 60 * 60 * 1000;
  let items = (data?.result?.data || [])
    .map(item => ({
      title: (item.title || '').replace(/<[^>]+>/g, '').trim(),
      content: (item.intro || '').replace(/<[^>]+>/g, '').trim(),
      // 保留带 Z 的 ISO 时点；去掉时区会让后续规范化按运行环境本地时区再次偏移。
      time: item.ctime ? new Date(parseInt(item.ctime) * 1000).toISOString() : '',
      ts: item.ctime ? parseInt(item.ctime) * 1000 : 0,
      source: '新浪',
      url: item.url || item.url_mobile || item.link || '',
      retrieval: 'syndicated_feed',
    }))
    .filter(item => item.ts > 0);
  // 优先保留 24h 内，不足时放宽到 72h
  const recent = items.filter(i => now - i.ts < DAY);
  if (recent.length >= 3) return recent;
  return items.filter(i => now - i.ts < 3 * DAY);
}

async function fetchAllSina(settings, topic, limit, signal) {
  const sources = SINA_LID_MAP[topic] || SINA_LID_MAP.market;
  const perSource = Math.ceil(limit / sources.length);
  const results = await Promise.all(sources.map(s => fetchSinaFeed(settings, s.lid, perSource, signal)));
  const seen = new Set();
  const merged = [];
  for (const list of results) {
    for (const item of list) {
      if (!seen.has(item.title)) { seen.add(item.title); merged.push(item); }
    }
  }
  merged.sort((a, b) => (b.time || '').localeCompare(a.time || ''));
  return merged.slice(0, limit);
}

// ========================
// 搜索聚合
// ========================
const SEARCH_TOPIC_MAP = {
  macro:  '中国 央行 货币政策 降准降息 宏观经济 最新政策',
  market: 'A股 大盘 行情 异动 原因 最新',
  bond:   '中国 债券市场 信用债 利率债 最新',
  fund:   '公募基金 最新 新闻',
};

async function fetchSearchNews(settings, topic, signal) {
  const query = SEARCH_TOPIC_MAP[topic] || SEARCH_TOPIC_MAP.market;
  const items = [];

  // Tavily 为主
  if (settings.tavilyApiKey) {
    try {
      const text = await fetchTavilySearch(settings.tavilyApiKey, query, 'news', settings, 'd1', 4, signal);
      if (text) {
        // 解析 Tavily 返回的文本为条目
        const blocks = text.split('---').filter(b => b.trim());
        for (const block of blocks) {
          const titleMatch = block.match(/【标题】(.+)/);
          const contentMatch = block.match(/【量化摘要】(.+)/);
          const timeMatch = block.match(/【发布时间】(.+)/);
          if (titleMatch) {
            items.push({
              title: titleMatch[1].trim(),
              content: (contentMatch ? contentMatch[1].trim() : '').substring(0, 300),
              time: timeMatch ? timeMatch[1].trim() : '',
              source: 'Tavily',
            });
          }
        }
      }
    } catch (e) {
      if (signal?.aborted || e?.name === 'AbortError') throw e;
    }
  }

  // Serper 补充
  if (settings.serperApiKey && items.length < 4) {
    try {
      const text = await fetchSerperSearch(settings.serperApiKey, query + ' (site:cls.cn OR site:wallstreetcn.com)', 'qdr:d', 4, settings, signal);
      if (text) {
        const blocks = text.split('\n\n---\n');
        for (const block of blocks) {
          const titleMatch = block.match(/【网页标题】(.+)/);
          const snippetMatch = block.match(/【摘要】(.+)/);
          if (titleMatch) {
            items.push({
              title: titleMatch[1].trim(),
              content: (snippetMatch ? snippetMatch[1].trim() : '').substring(0, 300),
              time: '',
              source: 'Google',
            });
          }
        }
      }
    } catch (e) {
      if (signal?.aborted || e?.name === 'AbortError') throw e;
    }
  }

  return items;
}

// ========================
// 保留 URL 与发布时间的证据检索：Tavily 时效搜索 + Exa 语义搜索 + Serper 补缺
// ========================
async function fetchEvidenceSearchNews(settings, topic, signal) {
  const query = SEARCH_TOPIC_MAP[topic] || SEARCH_TOPIC_MAP.market;
  const primaryResults = await Promise.all([
    settings.tavilyApiKey
      ? fetchTavilyNewsItems(settings.tavilyApiKey, query, settings, 'd1', 6, signal)
      : Promise.resolve([]),
    settings.exaApiKey
      ? fetchExaNewsItems(settings.exaApiKey, query, settings, 4, signal)
      : Promise.resolve([]),
  ]);
  const items = primaryResults.flat();
  if (settings.serperApiKey && items.length < 6) {
    items.push(...await fetchSerperNewsItems(
      settings.serperApiKey,
      query + ' (site:cls.cn OR site:wallstreetcn.com OR site:caixin.com OR site:yicai.com)',
      'qdr:d',
      4,
      settings,
      signal,
    ));
  }
  // 未配置结构化检索时保留旧路径作为信息展示；证据契约会将其降为 context。
  return items.length > 0 ? items : fetchSearchNews(settings, topic, signal);
}

// ========================
// 主入口：并行聚合
// ========================
export async function fetchFinancialNews(settings, topic = 'market', limit = 12, signal) {
  const fetchedAt = new Date().toISOString();
  // 新浪 + 搜索 并行
  const [sinaItems, searchItems] = await Promise.all([
    fetchAllSina(settings, topic, limit, signal),
    fetchEvidenceSearchNews(settings, topic, signal),
  ]);

  // 去重合并（标题相似度简单去重）
  const seen = new Set();
  for (const item of sinaItems) seen.add(item.title);
  const allItems = [...sinaItems];

  for (const item of searchItems) {
    if (!seen.has(item.title) && allItems.length < limit + 4) {
      seen.add(item.title);
      allItems.push(item);
    }
  }

  allItems.sort((a, b) => (b.time || '').localeCompare(a.time || ''));
  const final = allItems.slice(0, limit);
  const evidencePacket = buildNewsEvidencePacket(final, topic, fetchedAt);

  if (evidencePacket.items.length > 0) {
    debugLog('[财经快讯] 聚合 ' + final.length + ' 条（新浪 ' + sinaItems.length + ' + 搜索 ' + searchItems.length + '）');
  }

  return {
    source: '多源聚合（含语义检索）',
    fetchedAt,
    items: evidencePacket.items,
    actionableClusters: evidencePacket.actionableClusters,
  };
}
