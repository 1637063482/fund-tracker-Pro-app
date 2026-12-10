// OpenAI-compatible Adapter — 统一处理 OpenAI / DeepSeek / SiliconFlow
import { AIAdapter } from './base';
import { buildReasoningConfig } from '../providers/shared';
import {
  buildAnswerContractSchema,
  createUnsupportedFallback,
  createUnassessedFallback,
  parseAnswerContract as normalizeAnswerContract,
} from '../answer-contract';

const API_ENDPOINTS = {
  openai: 'https://api.openai.com/v1/chat/completions',
  deepseek: 'https://api.deepseek.com/chat/completions',
  siliconflow: 'https://api.siliconflow.cn/v1/chat/completions',
};

const isContractPayload = value => value && typeof value === 'object' && !Array.isArray(value)
  && typeof value.content === 'string'
  && Array.isArray(value.claims)
  && Array.isArray(value.proposedActions);

const textFromContent = content => {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.filter(part => part?.type === 'text' && typeof part.text === 'string')
    .map(part => part.text).join('\n');
};

const MAX_CONTRACT_REPAIR_LENGTH = 256 * 1024;
const UNSUPPORTED_CONTRACT_MESSAGE = '【安全提示】模型返回的回答格式不完整，已隐藏未确认内容，请重试。';
const CONTRACT_TEXT_PREFIX = /^\s*\{\s*"content"\s*:/;

const looksLikeContractText = text => typeof text === 'string' && CONTRACT_TEXT_PREFIX.test(text);

const CONTENT_ONLY_CONTRACT = Symbol('contentOnlyContract');
const RECOVERED_CONTENT = Symbol('recoveredContent');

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

const escapeRawJsonControlsInStrings = text => {
  if (text.length > MAX_CONTRACT_REPAIR_LENGTH) return null;

  let inString = false;
  let escaped = false;
  let repaired = '';
  for (const char of text) {
    if (!inString) {
      repaired += char;
      if (char === '"') inString = true;
      continue;
    }
    if (escaped) {
      repaired += char;
      escaped = false;
      continue;
    }
    if (char === '\\') {
      repaired += char;
      escaped = true;
      continue;
    }
    if (char === '"') {
      repaired += char;
      inString = false;
      continue;
    }
    const code = char.charCodeAt(0);
    if (code <= 0x1f) {
      if (char === '\n') repaired += '\\n';
      else if (char === '\r') repaired += '\\r';
      else if (char === '\t') repaired += '\\t';
      else repaired += `\\u${code.toString(16).padStart(4, '0')}`;
      continue;
    }
    repaired += char;
  }
  return repaired;
};

const parseContractText = text => {
  if (!text || typeof text !== 'string') return null;
  try {
    const parsed = JSON.parse(text);
    if (isContentOnlyPayload(parsed)) return createContentOnlyContract(parsed.content);
    if (isContractPayload(parsed)) return parsed;
    return null;
  } catch {
    const repairedText = escapeRawJsonControlsInStrings(text);
    if (!repairedText) return null;
    try {
      const parsed = JSON.parse(repairedText);
      if (isContentOnlyPayload(parsed)) return createRecoveredContract(parsed.content, parsed, true);
      if (isContractPayload(parsed)) {
        return { ...parsed, [RECOVERED_CONTENT]: true };
      }
      return null;
    } catch {
      return null;
    }
  }
};

const hasRecoverableContractTail = tail => {
  if (!/"(?:claims|proposedActions)"\s*:/.test(tail)) return false;

  let objectDepth = 1;
  let arrayDepth = 0;
  let inString = false;
  let escaped = false;
  for (const char of tail) {
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      continue;
    }
    if (char === '{') objectDepth += 1;
    else if (char === '}') objectDepth -= 1;
    else if (char === '[') arrayDepth += 1;
    else if (char === ']') arrayDepth -= 1;
    else if (char.charCodeAt(0) <= 0x1f && !['\n', '\r', '\t'].includes(char)) return false;
  }

  return inString || objectDepth !== 0 || arrayDepth !== 0 || /[,:]\s*$/.test(tail);
};

const encodeRecoveredJsonString = value => {
  let encoded = '';
  let escaped = false;
  for (const char of value) {
    if (escaped) {
      encoded += '\\' + char;
      escaped = false;
      continue;
    }
    if (char === '\\') {
      encoded += '\\';
      escaped = true;
      continue;
    }
    if (char === '"') {
      encoded += '\\"';
      continue;
    }
    const code = char.charCodeAt(0);
    if (code <= 0x1f) {
      if (char === '\n') encoded += '\\n';
      else if (char === '\r') encoded += '\\r';
      else if (char === '\t') encoded += '\\t';
      else encoded += '\\u' + code.toString(16).padStart(4, '0');
      continue;
    }
    encoded += char;
  }
  if (escaped) encoded += '\\\\';
  return '"' + encoded + '"';
};

const recoverCompleteContractContent = (text, valueStart) => {
  const tailPattern = /,\s*"claims"\s*:/g;
  let tailMatch;
  while ((tailMatch = tailPattern.exec(text))) {
    let tail;
    try {
      tail = JSON.parse('{' + text.slice(tailMatch.index + 1));
    } catch {
      continue;
    }
    if (!Array.isArray(tail.claims) || !Array.isArray(tail.proposedActions)) continue;

    const rawValue = text.slice(valueStart, tailMatch.index).trimEnd();
    if (!rawValue.startsWith('"') || !rawValue.endsWith('"')) continue;
    try {
      const content = JSON.parse(encodeRecoveredJsonString(rawValue.slice(1, -1)));
      if (typeof content === 'string') return { content, contract: tail };
    } catch {
      // Continue scanning in case the content mentions a contract field.
    }
  }
  return null;
};

const recoverContractContent = text => {
  if (!text || typeof text !== 'string' || text.length > MAX_CONTRACT_REPAIR_LENGTH) return null;

  const prefix = text.match(/^\s*\{\s*"content"\s*:\s*/);
  if (!prefix || text[prefix[0].length] !== '"') return null;

  const valueStart = prefix[0].length;
  const completeContent = recoverCompleteContractContent(text, valueStart);
  if (completeContent !== null) {
    const { contract } = completeContent;
    const contentOnly = contract.claims.length === 0 && contract.proposedActions.length === 0;
    return createRecoveredContract(completeContent.content, contract, contentOnly);
  }

  let escaped = false;
  let valueEnd = -1;
  for (let index = valueStart + 1; index < text.length; index += 1) {
    const char = text[index];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (char === '\\') {
      escaped = true;
      continue;
    }
    if (char === '"') {
      valueEnd = index;
      break;
    }
  }
  if (valueEnd < 0) return null;
  if (!hasRecoverableContractTail(text.slice(valueEnd + 1))) return null;

  const rawValue = text.slice(valueStart, valueEnd + 1);
  const repairedValue = escapeRawJsonControlsInStrings(rawValue);
  if (!repairedValue) return null;
  try {
    const content = JSON.parse(repairedValue);
    return typeof content === 'string' ? content : null;
  } catch {
    return null;
  }
};

const createRecoveredContract = (content, recoveredFields = {}, contentOnly = false) => ({
  ...recoveredFields,
  content,
  claims: Array.isArray(recoveredFields.claims) ? recoveredFields.claims : [],
  proposedActions: Array.isArray(recoveredFields.proposedActions) ? recoveredFields.proposedActions : [],
  ...(Array.isArray(recoveredFields.claims) && Array.isArray(recoveredFields.proposedActions)
    ? {}
    : { evidenceStatus: 'UNSUPPORTED' }),
  ...(contentOnly ? { [CONTENT_ONLY_CONTRACT]: true } : {}),
  [RECOVERED_CONTENT]: true,
});

const extractProviderPayload = data => {
  const message = data?.choices?.[0]?.message;
  const directValues = [message?.answerContract, message?.contract, message?.parsed];
  const directContentOnly = directValues
    .find(isContentOnlyPayload);
  if (directContentOnly) return createContentOnlyContract(directContentOnly.content);
  const direct = directValues
    .find(isContractPayload);
  if (direct) return direct;
  if (isContentOnlyPayload(message?.content)) return createContentOnlyContract(message.content.content);
  if (isContractPayload(message?.content)) return message.content;
  const text = textFromContent(message?.content);
  const parsed = parseContractText(text);
  if (parsed) return parsed;
  const recovered = recoverContractContent(text);
  if (recovered === null) return null;
  return recovered && typeof recovered === 'object' && recovered[RECOVERED_CONTENT]
    ? recovered
    : createRecoveredContract(recovered);
};

const extractProviderText = data => textFromContent(data?.choices?.[0]?.message?.content);

export class OpenAIAdapter extends AIAdapter {
  constructor(provider) {
    super(provider);
    this.providerType = provider; // 'openai' | 'deepseek' | 'siliconflow'
  }

  buildRequest(ctx) {
    const { apiKey, targetModel, apiBase } = ctx.provider;
    const url = this.providerType === 'openai'
      ? ((apiBase || 'https://api.openai.com/v1').replace(/\/+$/, '') + '/chat/completions')
      : (API_ENDPOINTS[this.providerType] || 'https://api.deepseek.com/chat/completions');

    const messages = [{ role: 'system', content: ctx.systemPrompt }];

    // History (已降采样)
    if (ctx.history) {
      for (const msg of ctx.history) {
        messages.push({ role: msg.role, content: msg.content });
      }
    }

    // State wrapper — 永远在最末尾，前面全是可缓存的前缀
    messages.push({ role: 'user', content: ctx.stateWrapper });

    const responseFormat = this.providerType === 'openai'
      ? (!apiBase || /^https:\/\/api\.openai\.com(?:\/|$)/i.test(apiBase)
        ? {
          type: 'json_schema',
          json_schema: {
            name: 'investment_answer_contract',
            strict: true,
            schema: buildAnswerContractSchema('openai'),
          },
        }
        : { type: 'json_object' })
      : this.providerType === 'siliconflow'
        ? { type: 'json_object' }
        : null;

    const body = {
      model: targetModel,
      messages,
      temperature: ctx.settings.temperature ?? 0.1,
      top_p: ctx.settings.topP ?? 0.1,
      max_tokens: ctx.settings.maxOutputTokens || 8192,
      tools: ctx.toolRegistry?.getDefinitions() || [],
      ...(responseFormat ? { response_format: responseFormat } : {}),
      ...((this.providerType === 'deepseek' || this.providerType === 'siliconflow') &&
        buildReasoningConfig(ctx.settings.reasoningEffort))
    };

    return {
      url,
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
      body
    };
  }

  parseText(data) {
    const contract = extractProviderPayload(data);
    const text = extractProviderText(data);
    return contract ? contract.content : (looksLikeContractText(text) ? UNSUPPORTED_CONTRACT_MESSAGE : text);
  }

  parseAnswerContract(data) {
    const content = extractProviderText(data);
    const contract = extractProviderPayload(data);
    if (contract?.[RECOVERED_CONTENT]) {
      return contract[CONTENT_ONLY_CONTRACT]
        ? createUnassessedFallback(contract.content)
        : createUnsupportedFallback(contract.content);
    }
    if (contract?.[CONTENT_ONLY_CONTRACT]) return createUnassessedFallback(contract.content);
    return contract
      ? normalizeAnswerContract(contract, content)
      : (looksLikeContractText(content)
        ? createUnsupportedFallback(UNSUPPORTED_CONTRACT_MESSAGE)
        : createUnassessedFallback(content));
  }

  parseReasoning(data) {
    return data?.choices?.[0]?.message?.reasoning_content || null;
  }

  hasToolCalls(data) {
    return !!(data?.choices?.[0]?.message?.tool_calls?.length);
  }

  extractToolCalls(data) {
    const toolCalls = data?.choices?.[0]?.message?.tool_calls || [];
    return toolCalls.map(tc => {
      let args = {};
      try { args = JSON.parse(tc.function.arguments || '{}'); } catch { /* ignore */ }
      return { id: tc.id, name: tc.function.name, args };
    });
  }

  applyToolResults(body, channel, prevData) {
    const responseMsg = prevData?.choices?.[0]?.message;
    if (!responseMsg) return;

    // Push assistant message with tool_calls
    body.messages.push(responseMsg);

    // Push tool results
    if (responseMsg.tool_calls) {
      for (const tc of responseMsg.tool_calls) {
        const output = channel.getModelPayload(tc.id, {
          compactEvidence: this.providerType === 'deepseek',
        }) || '';
        body.messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: output
        });
      }
    }
  }

  appendCompletionRequest(body, prevData, instruction) {
    const responseMsg = prevData?.choices?.[0]?.message;
    if (!responseMsg || !Array.isArray(body?.messages)) return;
    body.messages.push(responseMsg);
    body.messages.push({ role: 'user', content: instruction });
  }
}
