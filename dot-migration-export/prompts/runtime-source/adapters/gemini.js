// Gemini Adapter — functionCall / functionResponse 协议
import { AIAdapter } from './base';
import {
  buildAnswerContractSchema,
  createUnsupportedFallback,
  createUnassessedFallback,
  parseAnswerContract as normalizeAnswerContract,
} from '../answer-contract';

const UNSUPPORTED_CONTRACT_MESSAGE = '【安全提示】模型返回的回答格式不完整，已隐藏未确认内容，请重试。';
const CONTRACT_TEXT_PREFIX = /^\s*\{\s*"content"\s*:/;

const looksLikeContractText = text => typeof text === 'string' && CONTRACT_TEXT_PREFIX.test(text);
const CONTENT_ONLY_CONTRACT = Symbol('contentOnlyContract');

const isContentOnlyPayload = value => value && typeof value === 'object' && !Array.isArray(value)
  && typeof value.content === 'string'
  && (!Array.isArray(value.claims) || !Array.isArray(value.proposedActions)
    || (value.claims.length === 0 && value.proposedActions.length === 0));

const createContentOnlyContract = content => ({
  content,
  claims: [],
  proposedActions: [],
  [CONTENT_ONLY_CONTRACT]: true,
});

export class GeminiAdapter extends AIAdapter {
  constructor() {
    super('gemini');
  }

  getCapabilities() {
    return { webSearch: true };
  }

  buildRequest(ctx) {
    const { targetModel, apiKey } = ctx.provider;
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${targetModel}:generateContent?key=<REDACTED>`;

    // 构建 contents 序列 — 去掉 rulebook，纯历史+状态
    const mkPart = (text) => ({ parts: [{ text }] });

    const contents = [];

    // History (已降采样)
    if (ctx.history) {
      for (const msg of ctx.history) {
        contents.push({
          role: msg.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: msg.content }]
        });
      }
    }

    // State wrapper — 永远在最末尾，前面全是可缓存的前缀
    contents.push(mkPart(ctx.stateWrapper));

    // 工具声明（清洗 Gemini 不兼容字段）
    const sanitizeSchema = (node) => {
      if (!node || typeof node !== 'object') return node;
      if (Array.isArray(node)) return node.map(sanitizeSchema);
      const out = {};
      for (const key of Object.keys(node)) {
        if (key === 'additionalProperties') continue;
        if (key === 'enum' && Array.isArray(node.enum) && node.enum.some(v => typeof v === 'number')) {
          out[key] = node.enum.map(String);
        } else if (key === 'properties' || key === 'items') {
          out[key] = sanitizeSchema(node[key]);
        } else {
          out[key] = node[key];
        }
      }
      return out;
    };

    const geminiDeclarations = (ctx.toolRegistry?.getDefinitions() || []).map(t => ({
      name: t.function.name,
      description: t.function.description,
      parameters: sanitizeSchema(t.function.parameters)
    }));

    const exposure = ctx.toolRegistry?.getExposure?.() || {
      builtInSearch: ctx.useWebSearch === true && this.getCapabilities().webSearch,
      mode: 'FUNCTION_TOOLS_ONLY',
    };
    const useBuiltInSearch = exposure.builtInSearch === true;
    const tools = [];
    if (geminiDeclarations.length > 0) tools.push({ functionDeclarations: geminiDeclarations });
    if (useBuiltInSearch) tools.push({ googleSearch: {} });
    const body = {
      systemInstruction: { parts: [{ text: ctx.systemPrompt }] },
      contents,
      tools,
      ...(geminiDeclarations.length > 0 ? { toolConfig: { functionCallingConfig: { mode: exposure.mode === 'COMBINED_SEARCH' ? 'VALIDATED' : 'AUTO' } } } : {}),
      generationConfig: {
        temperature: ctx.settings.temperature ?? 0.1,
        topP: ctx.settings.topP ?? 0.1,
        maxOutputTokens: ctx.settings.maxOutputTokens || 8192,
        responseMimeType: 'application/json',
        responseSchema: buildAnswerContractSchema('gemini'),
      },
      safetySettings: [
        { category: "HARM_CATEGORY_HARASSMENT", threshold: "BLOCK_ONLY_HIGH" },
        { category: "HARM_CATEGORY_HATE_SPEECH", threshold: "BLOCK_ONLY_HIGH" },
        { category: "HARM_CATEGORY_SEXUALLY_EXPLICIT", threshold: "BLOCK_ONLY_HIGH" },
        { category: "HARM_CATEGORY_DANGEROUS_CONTENT", threshold: "BLOCK_ONLY_HIGH" }
      ]
    };

    return { url, headers: { 'Content-Type': 'application/json' }, body };
  }

  parseText(data) {
    const contract = this.extractAnswerContractPayload(data);
    const text = this.extractText(data);
    return contract
      ? contract.content
      : (looksLikeContractText(text) ? UNSUPPORTED_CONTRACT_MESSAGE : text);
  }

  parseAnswerContract(data) {
    const content = this.extractText(data);
    const contract = this.extractAnswerContractPayload(data);
    if (contract?.[CONTENT_ONLY_CONTRACT]) return createUnassessedFallback(contract.content);
    return contract
      ? normalizeAnswerContract(contract, content)
      : (looksLikeContractText(content)
        ? createUnsupportedFallback(UNSUPPORTED_CONTRACT_MESSAGE)
        : createUnassessedFallback(content));
  }

  parseReasoning(data) {
    if (!data?.candidates?.[0]) return null;
    const parts = data.candidates[0].content?.parts || [];
    const reasoning = parts
      .filter(part => part?.thought === true && typeof part.text === 'string')
      .map(part => part.text)
      .join('\n');
    return reasoning || null;
  }

  extractText(data) {
    if (!data.candidates || !data.candidates[0]) return '';
    const parts = data.candidates[0].content?.parts || [];
    return parts
      .filter(p => p?.thought !== true && typeof p?.text === 'string')
      .map(p => p.text)
      .join('\n');
  }

  extractAnswerContractPayload(data) {
    const candidate = data?.candidates?.[0];
    const directValues = [candidate?.answerContract, candidate?.contract, candidate?.parsed];
    const directContentOnly = directValues.find(isContentOnlyPayload);
    if (directContentOnly) return createContentOnlyContract(directContentOnly.content);
    const direct = directValues
      .find(value => value && typeof value === 'object' && !Array.isArray(value)
        && typeof value.content === 'string'
        && Array.isArray(value.claims)
        && Array.isArray(value.proposedActions));
    if (direct) return direct;
    const text = this.extractText(data);
    if (!text) return null;
    try {
      const parsed = JSON.parse(text);
      if (isContentOnlyPayload(parsed)) return createContentOnlyContract(parsed.content);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        && typeof parsed.content === 'string'
        && Array.isArray(parsed.claims)
        && Array.isArray(parsed.proposedActions)) return parsed;
      return null;
    } catch {
      return null;
    }
  }

  hasToolCalls(data) {
    if (!data.candidates || !data.candidates[0]) return false;
    const parts = data.candidates[0].content?.parts || [];
    return parts.some(p => p.functionCall);
  }

  extractToolCalls(data) {
    if (!data.candidates || !data.candidates[0]) return [];
    const parts = data.candidates[0].content?.parts || [];
    const calls = parts
      .filter(p => p.functionCall)
      .map((p, index) => ({
        id: p.functionCall.id || `gemini_call_${index}`,
        name: p.functionCall.name,
        args: p.functionCall.args || {}
      }));
    const ids = calls.map(call => call.id);
    if (new Set(ids).size !== ids.length) throw new Error('DUPLICATE_TOOL_CALL_ID');
    return calls;
  }

  applyToolResults(body, channel, prevData) {
    if (!prevData.candidates) return;

    // 添加 model 消息（含 functionCall parts）
    const parts = prevData.candidates[0].content?.parts || [];
    body.contents.push({ role: 'model', parts });

    // 构建 functionResponse parts
    const functionCalls = this.extractToolCalls(prevData);
    const functionResponseParts = channel.formatForGemini(functionCalls);

    if (functionResponseParts.length > 0) {
      body.contents.push({ role: 'user', parts: functionResponseParts });
    }
  }

  appendCompletionRequest(body, prevData, instruction) {
    const responseContent = prevData?.candidates?.[0]?.content;
    if (!responseContent || !Array.isArray(body?.contents)) return;
    body.contents.push({
      role: 'model',
      parts: responseContent.parts || [],
    });
    body.contents.push({ role: 'user', parts: [{ text: instruction }] });
  }
}
