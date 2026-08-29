// AI Adapter 抽象基类 — Adapter 只处理协议序列化/反序列化
// 工具循环由 Pipeline 统一驱动

export class AIAdapter {
  constructor(provider) {
    this.provider = provider;
  }

  getCapabilities() {
    return { webSearch: false };
  }

  // 构建完整请求: { url, headers, body }
  buildRequest() {
    throw new Error('subclass must implement buildRequest');
  }

  // 从响应提取最终文本
  parseText() {
    throw new Error('subclass must implement parseText');
  }

  // 从响应提取推理过程
  parseReasoning() {
    return null;  // optional
  }

  // 检查是否有工具调用
  hasToolCalls() {
    return false;
  }

  // 提取工具调用 → [{ id, name, args }]
  extractToolCalls() {
    return [];
  }

  // 将工具结果写入 body 供下一轮使用
  applyToolResults() {
    // subclass implements
  }

  // 将一次不完整的最终回答和补全指令追加到同一个 Provider 上下文
  appendCompletionRequest() {
    // subclass implements
  }

  // 执行一次 HTTP 请求
  async executeOnce(request, { signal } = {}) {
    const maxAttempts = 2;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      let res;
      try {
        res = await fetch(request.url, {
          method: 'POST',
          headers: request.headers,
          body: JSON.stringify(request.body),
          signal,
        });
      } catch (error) {
        if (error?.name === 'AbortError') {
          throw createAIRequestError({
            provider: this.provider,
            stage: 'execute',
            code: 'AI_REQUEST_CANCELLED',
            message: '请求已取消',
            request,
          });
        }
        throw normalizeAIError(error, {
          provider: this.provider,
          stage: 'execute',
          request,
        });
      }

      const responseMeta = getResponseMeta(res);
      const parsedResponse = await readResponseBody(res);
      responseMeta.bodyLength = parsedResponse.responseMeta?.bodyLength || 0;
      const statusIndicatesError = Number.isFinite(responseMeta.status)
        && (responseMeta.status < 200 || responseMeta.status >= 300);
      const responseFailed = res.ok === false || statusIndicatesError;
      const shouldRetry = attempt < maxAttempts - 1
        && (isRetryableStatus(responseMeta.status)
          || (!responseFailed && !parsedResponse.parsed));

      if (!parsedResponse.parsed) {
        if (shouldRetry) continue;
        throw createAIRequestError({
          provider: this.provider,
          stage: 'execute',
          code: 'AI_INVALID_RESPONSE',
          message: formatInvalidResponseMessage(responseMeta),
          request,
          responseMeta,
        });
      }

      const { data } = parsedResponse;
      if (responseFailed) {
        if (shouldRetry) continue;
        throw createAIRequestError({
          provider: this.provider,
          stage: 'execute',
          code: 'AI_PROVIDER_ERROR',
          message: data?.error?.message || data?.message || formatHttpStatus(responseMeta.status),
          request,
          responseMeta,
        });
      }
      if (data?.error) {
        throw createAIRequestError({
          provider: this.provider,
          stage: 'execute',
          code: 'AI_PROVIDER_ERROR',
          message: data.error.message || 'provider 返回错误',
          request,
          responseMeta,
        });
      }
      if (data?.message && !data.choices && !data.candidates) {
        throw createAIRequestError({
          provider: this.provider,
          stage: 'execute',
          code: 'AI_PROVIDER_ERROR',
          message: data.message,
          request,
          responseMeta,
        });
      }
      return data;
    }
  }
}

export class AIRequestError extends Error {
  constructor({ provider, stage, code, message, responseMeta }) {
    super(`[${provider}/${stage}] ${message}`);
    this.name = 'AIRequestError';
    this.provider = provider;
    this.stage = stage;
    this.code = code;
    if (responseMeta) {
      this.status = responseMeta.status;
      this.contentType = responseMeta.contentType;
      this.bodyLength = responseMeta.bodyLength;
    }
  }
}

const getHeader = (headers, name) => {
  if (!headers) return '';
  if (typeof headers.get === 'function') return headers.get(name) || '';
  if (typeof headers !== 'object') return '';
  const key = Object.keys(headers).find(candidate => candidate.toLowerCase() === name.toLowerCase());
  return key ? String(headers[key] ?? '') : '';
};

const getResponseMeta = response => ({
  status: Number.isFinite(response?.status) ? response.status : null,
  contentType: getHeader(response?.headers, 'content-type') || 'unknown',
  bodyLength: 0,
});

const formatHttpStatus = status => Number.isFinite(status) ? `HTTP ${status}` : 'HTTP unknown';

const formatInvalidResponseMessage = ({ status, contentType, bodyLength }) => (
  `服务返回不可解析的响应 (${formatHttpStatus(status)}; content-type: ${contentType}; body length: ${bodyLength})`
);

const isRetryableStatus = status => status === 429 || (status >= 500 && status <= 599);

const serializeResponseBody = data => {
  try {
    return JSON.stringify(data) || '';
  } catch {
    return '';
  }
};

const readResponseBody = async response => {
  if (typeof response?.text === 'function') {
    let bodyText;
    try {
      const rawText = await response.text();
      bodyText = typeof rawText === 'string' ? rawText : String(rawText ?? '');
    } catch {
      return { parsed: false, data: null, bodyText: '' };
    }
    const responseMeta = { bodyLength: bodyText.length };
    try {
      return { parsed: true, data: JSON.parse(bodyText), bodyText, responseMeta };
    } catch {
      return { parsed: false, data: null, bodyText, responseMeta };
    }
  }

  // Narrow compatibility path for existing test doubles that only expose json().
  if (typeof response?.json === 'function') {
    try {
      const data = await response.json();
      const bodyText = serializeResponseBody(data);
      return { parsed: true, data, bodyText, responseMeta: { bodyLength: bodyText.length } };
    } catch {
      return { parsed: false, data: null, bodyText: '', responseMeta: { bodyLength: 0 } };
    }
  }

  return { parsed: false, data: null, bodyText: '', responseMeta: { bodyLength: 0 } };
};

const redactRequestSecrets = (message, request) => {
  const secrets = [
    request?.headers?.Authorization?.replace(/^Bearer\s+/i, ''),
    request?.url?.match(/[?&]key=([^&]+)/i)?.[1],
  ].filter(Boolean);
  return secrets.reduce((safeMessage, secret) => safeMessage.split(secret).join('[redacted]'), String(message));
};

export const createAIRequestError = ({ provider, stage, code, message, request, responseMeta }) => new AIRequestError({
  provider,
  stage,
  code,
  message: redactRequestSecrets(message, request),
  responseMeta,
});

export const normalizeAIError = (error, { provider, stage, request, code = 'AI_REQUEST_FAILED' }) => createAIRequestError({
  provider,
  stage,
  code,
  message: error?.message || 'AI 请求失败',
  request,
});
