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

    if (!text) {
      throw createAIRequestError({
        provider: adapter.provider,
        stage,
        code: 'AI_EMPTY_RESPONSE',
        message: 'API 未返回有效文本',
        request,
      });
    }

    return text;
  } catch (error) {
    if (error instanceof AIRequestError) throw error;
    throw normalizeAIError(error, { provider: adapter.provider, stage, request });
  }
}
