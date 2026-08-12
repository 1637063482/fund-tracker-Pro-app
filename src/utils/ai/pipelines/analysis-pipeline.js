// 单次分析管道 — 无工具循环，用于单基诊断和全盘体检
import { AIRequestError, createAIRequestError, normalizeAIError } from '../adapters/base';

export async function runAnalysisPipeline(adapter, ctx) {
  let stage = 'build';
  let request;
  try {
    request = adapter.buildRequest(ctx);
    stage = 'execute';
    const data = await adapter.executeOnce(request, { signal: ctx.signal });
    stage = 'parse';
    const text = adapter.parseText(data);
    const reasoning = adapter.parseReasoning(data);

    if (!text) {
      throw createAIRequestError({
        provider: adapter.provider,
        stage,
        code: 'AI_EMPTY_RESPONSE',
        message: 'API 未返回有效文本',
        request,
      });
    }

    if (reasoning) {
      const thinkProcess = reasoning.replace(/\n/g, '<br/>');
      return `### 🧠 AI 深度思考过程\n<div class="text-slate-400 dark:text-slate-500 text-xs opacity-90 border-l-4 border-slate-300 dark:border-slate-600 pl-3 py-2 mb-4 bg-slate-50 dark:bg-slate-900/50 rounded-r-lg">${thinkProcess}</div>\n\n` + text;
    }
    return text;
  } catch (error) {
    if (error instanceof AIRequestError) throw error;
    throw normalizeAIError(error, { provider: adapter.provider, stage, request });
  }
}
