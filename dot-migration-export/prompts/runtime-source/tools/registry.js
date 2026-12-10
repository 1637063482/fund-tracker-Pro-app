// 工具注册中心 — 统一管理工具定义、handler 映射、执行调度
import { defineTools } from '../tools-definitions';
import { HANDLER_MAP } from './handlers';
import { createSystemEvidence, deriveToolResultStatus } from '../evidence/tool-result';
import { runBoundedRecovery, RECOVERY_LIMITS } from '../evidence/recovery';

// 恢复策略由运行时固定，备用来源只能由 handler 显式声明合同，模型不能动态选择替代工具。
export const TOOL_RECOVERY_POLICY = Object.freeze({
  primaryRetries: RECOVERY_LIMITS.primaryRetries,
  fallbacks: RECOVERY_LIMITS.fallbacks,
});

const WEB_TOOL_NAMES = new Set([
  'get_financial_news',
  'search_fund_products',
  'google_macro_search',
  'tavily_news_search',
  'exa_research',
]);

// 仅这些尚未迁移的工具可通过显式 Legacy 合同继续工作；新增工具默认 fail closed。
export const LEGACY_UNSTRUCTURED_TOOL_WHITELIST = new Set([
  'generate_trend_chart',
  'execute_javascript',
]);

const isGemini3 = model => /^gemini-3(?:\.|-|$)/i.test(String(model || ''));

const createAbortError = reason => {
  if (reason?.name === 'AbortError') return reason;
  const error = new Error('请求已取消');
  error.name = 'AbortError';
  if (reason !== undefined) error.cause = reason;
  return error;
};

const runWithAbort = (promise, signal) => {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(createAbortError(signal.reason));
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(createAbortError(signal.reason));
    signal.addEventListener('abort', onAbort, { once: true });
    Promise.resolve(promise).then(
      value => { signal.removeEventListener('abort', onAbort); resolve(value); },
      error => { signal.removeEventListener('abort', onAbort); reject(error); },
    );
  });
};

export function resolveToolExposure(settings = {}, capability = {}) {
  const provider = capability.provider || settings.aiProvider || 'gemini';
  const useWebSearch = capability.useWebSearch !== false;
  const hasExternalSearchKey = Boolean(settings.serperApiKey || settings.tavilyApiKey || settings.exaApiKey);
  const builtInSearchAvailable = provider === 'gemini';

  if (!useWebSearch) {
    return { mode: 'FUNCTION_TOOLS_ONLY', allowWebFunctions: false, builtInSearch: false };
  }
  if (builtInSearchAvailable && !hasExternalSearchKey && !isGemini3(capability.targetModel)) {
    // Gemini 2.x 不能在同一请求中稳定组合 Google Search 与自定义函数。
    // 决策支持主路径优先保留持仓、净值和记账工具，本轮搜索明确降级。
    return { mode: 'FUNCTION_TOOLS_ONLY', allowWebFunctions: false, builtInSearch: false, searchReason: 'GEMINI_COMBINATION_UNAVAILABLE' };
  }
  if (builtInSearchAvailable && isGemini3(capability.targetModel)) {
    return { mode: 'COMBINED_SEARCH', allowWebFunctions: true, builtInSearch: true };
  }
  return { mode: 'FUNCTION_TOOLS_ONLY', allowWebFunctions: true, builtInSearch: false };
}

function hasRequiredToolKey(toolName, settings) {
  if (toolName === 'search_fund_products') return Boolean(settings.serperApiKey || settings.exaApiKey);
  return true;
}

export class ToolRegistry {
  constructor(settings = {}, capability = {}) {
    this.settings = settings;
    this.capability = capability;
    this.exposure = resolveToolExposure(settings, capability);
    this._handlers = HANDLER_MAP;
  }

  // 返回 AI 所需的 tools definitions (JSON Schema)
  getDefinitions() {
    if (this.exposure.mode === 'BUILTIN_SEARCH_ONLY') return [];
    return defineTools(this.settings).filter(tool => {
      const name = tool.function.name;
      if (!hasRequiredToolKey(name, this.settings)) return false;
      return this.exposure.allowWebFunctions || !WEB_TOOL_NAMES.has(name);
    });
  }

  getExposure() {
    return this.exposure;
  }

  getPromptCapabilityNotice(allowedToolNames = null) {
    const names = this.getDefinitions()
      .filter(tool => !allowedToolNames || allowedToolNames.has(tool.function.name))
      .map(tool => tool.function.name);
    const builtIn = this.exposure.builtInSearch ? ['googleSearch(built-in)'] : [];
    const searchReason = this.exposure.searchReason ? `\n搜索降级原因=${this.exposure.searchReason}` : '';
    return `【本轮实际可用工具】${[...names, ...builtIn].join(' / ') || 'NONE'}\n未列出的工具本轮不可调用；联网开关关闭时不得引用搜索能力。${searchReason}`;
  }

  // 检查某个工具是否存在
  has(toolName) {
    return this.getDefinitions().some(tool => tool.function.name === toolName)
      && this._handlers.has(toolName);
  }

  // 一次性执行一个工具，结果写入 channel
  async executeOne(toolName, args, toolCallId, ctx, channel) {
    const requestContext = ctx || {};
    channel?.setSignal?.(requestContext.signal);
    const startedAt = new Date().toISOString();
    const handler = this.has(toolName) ? this._handlers.get(toolName) : null;
    if (!handler) {
      const completedAt = new Date().toISOString();
      const evidence = [createSystemEvidence({
        status: 'ERROR', reason: 'UNKNOWN_TOOL', fetchedAt: completedAt, data: { toolName },
      })];
      channel.record(toolCallId || toolName, '工具不可用。', [], toolName, {
        status: 'ERROR', startedAt, completedAt, safeError: 'UNKNOWN_TOOL', argsSummary: args, evidence,
        signal: requestContext.signal,
      });
      return;
    }

    try {
      const handlerCtx = {
        ...requestContext,
        args,
        toolName,
        toolCallId,
        signal: requestContext.signal,
        recoveryPolicy: TOOL_RECOVERY_POLICY,
        recover: recoveryOptions => runBoundedRecovery({
          ...recoveryOptions,
          signal: requestContext.signal,
        }),
      };
      const result = await runWithAbort(handler(handlerCtx), requestContext.signal);
      const completedAt = new Date().toISOString();
      let evidence = Array.isArray(result.evidence) ? result.evidence : null;
      let output = result.output || '';
      let safeError = null;
      const nativeEvidenceMissing = !Array.isArray(evidence) || evidence.length === 0;
      if (nativeEvidenceMissing && !LEGACY_UNSTRUCTURED_TOOL_WHITELIST.has(toolName)) {
        const nativeReason = result.reason || result.safeError || 'MISSING_NATIVE_EVIDENCE';
        evidence = [createSystemEvidence({
          status: 'ERROR', reason: nativeReason, fetchedAt: completedAt, data: { toolName },
        })];
        output = '工具结果缺少原生结构化证据，已安全阻断。';
        safeError = nativeReason;
      }
      channel.record(
        toolCallId || toolName,
        output,
        result.pendingActions || [],
        toolName,
        {
          status: safeError ? 'ERROR' : (evidence ? deriveToolResultStatus(evidence) : undefined),
          evidence, argsSummary: args, startedAt, completedAt, safeError,
          recovery: result.recovery || null, signal: requestContext.signal,
        },
      );
    } catch (e) {
      if (e?.name === 'AbortError' || requestContext.signal?.aborted) throw createAbortError(requestContext.signal?.reason || e);
      console.error(`❌ [工具执行失败] ${toolName}:`, e);
      const completedAt = new Date().toISOString();
      const evidence = [createSystemEvidence({
        status: 'ERROR', reason: 'TOOL_EXECUTION_ERROR', fetchedAt: completedAt, data: null,
      })];
      channel.record(toolCallId || toolName, '工具执行失败；敏感异常细节仅保留在本地日志。', [], toolName, {
        status: 'ERROR', startedAt, argsSummary: args, safeError: 'TOOL_EXECUTION_ERROR',
        completedAt, evidence, signal: requestContext.signal,
      });
    }
  }

  // 并行执行一组工具调用
  async executeAll(toolCalls, ctx, channel) {
    const promises = toolCalls.map(tc => {
      const name = tc.function?.name || tc.name;
      let args = {};
      try {
        args = JSON.parse(tc.function?.arguments || tc.args || '{}');
      } catch { /* 忽略解析错误 */ }
      return this.executeOne(name, args, tc.id || name, ctx, channel);
    });
    await Promise.all(promises);
  }
}
