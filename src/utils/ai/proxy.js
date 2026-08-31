// 代理 URL 构建模块：统一拼接 CORS 代理前缀与基金代码转换，消除 20+ 处重复的模板字符串拼接
export const buildProxyUrl = (settings, targetUrl) => {
  if (settings.proxyMode !== 'custom' || !settings.customProxyUrl) {
    return targetUrl;
  }
  const proxy = settings.customProxyUrl;
  return proxy.includes('{{url}}')
    ? proxy.replace('{{url}}', encodeURIComponent(targetUrl))
    : proxy + targetUrl;
};

// 公共 CORS 代理降级（用于非 custom 模式的外部 API 调用）
export const buildAllOriginsUrl = (targetUrl) => {
  return `https://api.allorigins.win/get?url=${encodeURIComponent(targetUrl)}`;
};

export const buildCorsProxyCandidates = (settings = {}, targetUrl) => {
  const candidates = [];
  if (settings.proxyMode === 'custom' && settings.customProxyUrl) {
    candidates.push({ source: 'custom-proxy', url: buildProxyUrl(settings, targetUrl), wrapper: 'raw' });
  }
  candidates.push(
    { source: 'allorigins-json', url: buildAllOriginsUrl(targetUrl), wrapper: 'allorigins' },
    { source: 'corsproxy-raw', url: `https://corsproxy.io/?${encodeURIComponent(targetUrl)}`, wrapper: 'raw' },
    { source: 'codetabs-raw', url: `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(targetUrl)}`, wrapper: 'raw' },
  );
  return candidates;
};

const readProxyText = async (response, candidate, encoding) => {
  if (candidate.wrapper === 'allorigins') {
    const payload = JSON.parse(await response.text());
    if (typeof payload?.contents !== 'string' || payload.contents.length === 0) {
      throw new Error('代理响应未包含正文');
    }
    return payload.contents;
  }
  if (encoding && encoding.toLowerCase() !== 'utf-8' && typeof response.arrayBuffer === 'function') {
    return new TextDecoder(encoding).decode(await response.arrayBuffer());
  }
  return response.text();
};

export const fetchTextWithProxyFallback = async (
  settings,
  targetUrl,
  { signal, encoding = 'utf-8', fetchImpl = fetch } = {},
) => {
  const errors = [];
  for (const candidate of buildCorsProxyCandidates(settings, targetUrl)) {
    if (signal?.aborted) {
      const error = signal.reason instanceof Error ? signal.reason : new Error('请求已取消');
      error.name = 'AbortError';
      throw error;
    }
    try {
      const response = await fetchImpl(candidate.url, { cache: 'no-store', signal });
      if (response.ok === false) throw new Error(`HTTP ${response.status || 'ERROR'}`);
      const text = await readProxyText(response, candidate, encoding);
      if (!text) throw new Error('代理响应为空');
      return { text, source: candidate.source, proxyUrl: candidate.url };
    } catch (error) {
      if (signal?.aborted || error?.name === 'AbortError') throw error;
      errors.push(`${candidate.source}: ${error.message}`);
    }
  }
  throw new Error(`全部 CORS 代理均失败：${errors.join(' | ')}`);
};

const unwrapJsonPayload = payload => {
  if (payload == null) return null;
  if (typeof payload === 'string') return payload ? JSON.parse(payload) : null;
  if (Object.hasOwn(payload, 'contents')) return unwrapJsonPayload(payload.contents);
  return payload;
};

const isProxyErrorPayload = payload => Boolean(
  payload
  && typeof payload === 'object'
  && (
    payload.success === false
    || (typeof payload.error === 'string' && payload.error.length > 0)
    || (payload.rc === undefined && Number.isFinite(Number(payload.status)) && Number(payload.status) >= 400)
  ),
);

export const fetchJsonWithProxyFallback = async (
  settings,
  targetUrl,
  { signal, fetchImpl = fetch } = {},
) => {
  const errors = [];
  for (const candidate of buildCorsProxyCandidates(settings, targetUrl)) {
    if (signal?.aborted) {
      const error = signal.reason instanceof Error ? signal.reason : new Error('请求已取消');
      error.name = 'AbortError';
      throw error;
    }
    try {
      const response = await fetchImpl(candidate.url, { cache: 'no-store', signal });
      if (response.ok === false) throw new Error(`HTTP ${response.status || 'ERROR'}`);
      let payload;
      if (typeof response.json === 'function') payload = await response.json();
      else payload = JSON.parse(await response.text());
      const data = unwrapJsonPayload(payload);
      if (data == null) throw new Error('代理响应为空');
      if (isProxyErrorPayload(data)) {
        const error = new Error(typeof data.message === 'string' ? data.message : '代理返回错误响应');
        error.code = 'PROXY_ERROR_RESPONSE';
        throw error;
      }
      return { data, source: candidate.source, proxyUrl: candidate.url };
    } catch (error) {
      if (signal?.aborted || error?.name === 'AbortError') throw error;
      errors.push(`${candidate.source}: ${error.message}`);
    }
  }
  const error = new Error(`全部 CORS 代理均失败：${errors.join(' | ')}`);
  error.code = 'PROXY_FALLBACK_EXHAUSTED';
  error.causes = errors;
  throw error;
};

// 智能前缀：000001 和 5 开头(沪市 ETF)加 sh，其他加 sz
export const toIfzqCode = (code) => {
  return (code === '000001' || code.startsWith('5')) ? 'sh' + code : 'sz' + code;
};
