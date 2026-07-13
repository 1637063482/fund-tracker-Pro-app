// 网页全文提取层 — Jina AI Reader (免费 1000次/天)
// LLM 从搜索结果中选择 URL → 调用此工具 → 获得完整 Markdown 正文
// https://jina.ai/reader
//
// 说明: 直接请求 r.jina.ai，不经过 Workers 代理转发。
// r.jina.ai 原生支持 CORS，代理转发反而会因单出口 IP 导致 Jina 限流桶集中（HTTP 429）。

const MAX_CHARS = 3000;
const TIMEOUT = 12000;
const MAX_RETRIES = 3;

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

export const fetchArticleContent = async (url, settings = {}) => {
  if (!url || !url.startsWith('http')) return null;

  const jinaUrl = `https://r.jina.ai/${url}`;

  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), TIMEOUT);
      const res = await fetch(jinaUrl, {
        signal: ctrl.signal,
        headers: { 'Accept': 'text/markdown' }
      });
      clearTimeout(timer);

      if (res.ok) {
        const text = await res.text();
        return text.length > MAX_CHARS ? text.substring(0, MAX_CHARS) + '\n\n...(截断)' : text;
      }

      // 429 Too Many Requests → 指数退避: 2s → 4s
      if (res.status === 429 && attempt < MAX_RETRIES - 1) {
        const delay = 2000 * Math.pow(2, attempt);
        console.warn(`[article-fetcher] 429 限流, ${delay}ms 后重试 (${attempt + 1}/${MAX_RETRIES - 1}): ${url}`);
        await sleep(delay);
        continue;
      }

      // 其他 HTTP 错误 → 不重试
      throw new Error(`HTTP ${res.status}`);
    } catch (e) {
      if (attempt >= MAX_RETRIES - 1) {
        console.warn(`[article-fetcher] 提取失败 ${url}:`, e.message);
        return null;
      }
      // 网络性错误（超时/断网）可重试一次
      if (e.name === 'AbortError' || e.message.includes('Failed to fetch')) {
        await sleep(1000);
        continue;
      }
      // 其他错误不重试
      console.warn(`[article-fetcher] 提取失败 ${url}:`, e.message);
      return null;
    }
  }
  return null;
};

export const fetchArticleBatch = async (urls, settings = {}) => {
  const limited = urls.slice(0, 3);
  const results = [];
  for (const url of limited) {
    const content = await fetchArticleContent(url, settings);
    if (content) results.push({ url, content });
    // Jina 免费版限流: 请求间隔 1200ms
    if (limited.indexOf(url) < limited.length - 1) {
      await sleep(1200);
    }
  }
  return results;
};
