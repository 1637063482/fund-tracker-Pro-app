// 工具注册中心 — 统一管理工具定义、handler 映射、执行调度
import { defineTools } from '../tools-definitions';
import { HANDLER_MAP } from './handlers';

const WEB_TOOL_NAMES = new Set([
  'get_financial_news',
  'search_fund_products',
  'google_macro_search',
  'tavily_news_search',
  'exa_research',
]);

const isGemini3 = model => /^gemini-3(?:\.|-|$)/i.test(String(model || ''));

export function resolveToolExposure(settings = {}, capability = {}) {
  const provider = capability.provider || settings.aiProvider || 'gemini';
  const useWebSearch = capability.useWebSearch !== false;
  const hasExternalSearchKey = Boolean(settings.serperApiKey || settings.tavilyApiKey || settings.exaApiKey);
  const builtInSearchAvailable = capability.provider === 'gemini';

  if (!useWebSearch) {
    return { mode: 'FUNCTION_TOOLS_ONLY', allowWebFunctions: false, builtInSearch: false };
  }
  if (builtInSearchAvailable && !hasExternalSearchKey && !isGemini3(capability.targetModel)) {
    return { mode: 'BUILTIN_SEARCH_ONLY', allowWebFunctions: false, builtInSearch: true };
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

  getPromptCapabilityNotice() {
    const names = this.getDefinitions().map(tool => tool.function.name);
    const builtIn = this.exposure.builtInSearch ? ['googleSearch(built-in)'] : [];
    return `【本轮实际可用工具】${[...names, ...builtIn].join(' / ') || 'NONE'}\n未列出的工具本轮不可调用；联网开关关闭时不得引用搜索能力。`;
  }

  // 检查某个工具是否存在
  has(toolName) {
    return this.getDefinitions().some(tool => tool.function.name === toolName)
      && this._handlers.has(toolName);
  }

  // 一次性执行一个工具，结果写入 channel
  async executeOne(toolName, args, toolCallId, ctx, channel) {
    const handler = this.has(toolName) ? this._handlers.get(toolName) : null;
    if (!handler) {
      channel.record(toolCallId || toolName, `未知工具: ${toolName}`, [], toolName, { status: 'ERROR' });
      return;
    }

    try {
      const handlerCtx = {
        ...ctx,
        args,
        toolName,
        toolCallId
      };
      const result = await handler(handlerCtx);
      channel.record(
        toolCallId || toolName,
        result.output || '',
        result.pendingActions || [],
        toolName
      );
    } catch (e) {
      console.error(`❌ [工具执行失败] ${toolName}:`, e);
      channel.record(toolCallId || toolName, `工具执行异常: ${e.message}`, [], toolName, { status: 'ERROR' });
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
