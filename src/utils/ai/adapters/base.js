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
    try {
      const res = await fetch(request.url, {
        method: 'POST',
        headers: request.headers,
        body: JSON.stringify(request.body),
        signal,
      });
      let data;
      try {
        data = await res.json();
      } catch {
        throw createAIRequestError({
          provider: this.provider,
          stage: 'execute',
          code: 'AI_INVALID_RESPONSE',
          message: '服务返回不可解析的响应',
          request,
        });
      }
      if (res.ok === false) {
        throw createAIRequestError({
          provider: this.provider,
          stage: 'execute',
          code: 'AI_PROVIDER_ERROR',
          message: data?.error?.message || data?.message || `HTTP ${res.status}`,
          request,
        });
      }
      if (data?.error) {
        throw createAIRequestError({
          provider: this.provider,
          stage: 'execute',
          code: 'AI_PROVIDER_ERROR',
          message: data.error.message || 'provider 返回错误',
          request,
        });
      }
      if (data?.message && !data.choices && !data.candidates) {
        throw createAIRequestError({
          provider: this.provider,
          stage: 'execute',
          code: 'AI_PROVIDER_ERROR',
          message: data.message,
          request,
        });
      }
      return data;
    } catch (error) {
      if (error instanceof AIRequestError) throw error;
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
  }
}

export class AIRequestError extends Error {
  constructor({ provider, stage, code, message }) {
    super(`[${provider}/${stage}] ${message}`);
    this.name = 'AIRequestError';
    this.provider = provider;
    this.stage = stage;
    this.code = code;
  }
}

const redactRequestSecrets = (message, request) => {
  const secrets = [
    request?.headers?.Authorization?.replace(/^Bearer\s+/i, ''),
    request?.url?.match(/[?&]key=([^&]+)/i)?.[1],
  ].filter(Boolean);
  return secrets.reduce((safeMessage, secret) => safeMessage.split(secret).join('[redacted]'), String(message));
};

export const createAIRequestError = ({ provider, stage, code, message, request }) => new AIRequestError({
  provider,
  stage,
  code,
  message: redactRequestSecrets(message, request),
});

export const normalizeAIError = (error, { provider, stage, request, code = 'AI_REQUEST_FAILED' }) => createAIRequestError({
  provider,
  stage,
  code,
  message: error?.message || 'AI 请求失败',
  request,
});
