// OpenAI-compatible Adapter — 统一处理 OpenAI / DeepSeek / SiliconFlow
import { AIAdapter } from './base';
import { buildReasoningConfig } from '../providers/shared';
import {
  buildAnswerContractSchema,
  createUnsupportedFallback,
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
    return isContractPayload(parsed) ? parsed : null;
  } catch {
    const repairedText = escapeRawJsonControlsInStrings(text);
    if (!repairedText) return null;
    try {
      const parsed = JSON.parse(repairedText);
      return isContractPayload(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
};

const extractProviderPayload = data => {
  const message = data?.choices?.[0]?.message;
  const direct = [message?.answerContract, message?.contract, message?.parsed]
    .find(isContractPayload);
  if (direct) return direct;
  if (isContractPayload(message?.content)) return message.content;
  return parseContractText(textFromContent(message?.content));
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

    const body = {
      model: targetModel,
      messages,
      temperature: ctx.settings.temperature ?? 0.1,
      top_p: ctx.settings.topP ?? 0.1,
      max_tokens: ctx.settings.maxOutputTokens || 8192,
      tools: ctx.toolRegistry?.getDefinitions() || [],
      response_format: this.providerType === 'openai'
        && (!apiBase || /^https:\/\/api\.openai\.com(?:\/|$)/i.test(apiBase))
        ? {
          type: 'json_schema',
          json_schema: {
            name: 'investment_answer_contract',
            strict: true,
            schema: buildAnswerContractSchema('openai'),
          },
        }
        : { type: 'json_object' },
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
    return contract ? contract.content : extractProviderText(data);
  }

  parseAnswerContract(data) {
    const content = extractProviderText(data);
    const contract = extractProviderPayload(data);
    return contract
      ? normalizeAnswerContract(contract, content)
      : createUnsupportedFallback(content);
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
        const output = channel.getModelPayload(tc.id) || '';
        body.messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: output
        });
      }
    }
  }
}
