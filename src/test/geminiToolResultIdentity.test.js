// Gemini 同名工具调用按唯一身份回灌测试
import { describe, expect, it } from 'vitest';

// ---
import { GeminiAdapter } from '../utils/ai/adapters/gemini';
import { ToolResultChannel } from '../utils/ai/tools/channel';

const responseWithCalls = calls => ({
  candidates: [{
    content: {
      parts: calls.map(call => ({ functionCall: call })),
    },
  }],
});

describe('Gemini tool result identity', () => {
  it('returns same-name different-argument results in provider call order despite reversed completion', () => {
    const adapter = new GeminiAdapter();
    const data = responseWithCalls([
      { name: 'get_realtime_fund_data', args: { fundCode: '000001' } },
      { name: 'get_realtime_fund_data', args: { fundCode: '000002' } },
    ]);
    const calls = adapter.extractToolCalls(data);
    const channel = new ToolResultChannel();

    channel.record(calls[1].id, 'result-000002', [], calls[1].name);
    channel.record(calls[0].id, 'result-000001', [], calls[0].name);
    const body = { contents: [] };
    adapter.applyToolResults(body, channel, data);

    expect(calls.map(call => call.id)).toEqual(['gemini_call_0', 'gemini_call_1']);
    expect(body.contents[1].parts).toEqual([
      {
        functionResponse: {
          id: 'gemini_call_0',
          name: 'get_realtime_fund_data',
          response: { result: 'result-000001' },
        },
      },
      {
        functionResponse: {
          id: 'gemini_call_1',
          name: 'get_realtime_fund_data',
          response: { result: 'result-000002' },
        },
      },
    ]);
  });

  it('preserves a provider call id when Gemini supplies one', () => {
    const adapter = new GeminiAdapter();
    const calls = adapter.extractToolCalls(responseWithCalls([
      { id: 'provider-call-7', name: 'get_macro_data', args: {} },
    ]));

    expect(calls[0].id).toBe('provider-call-7');
    const channel = new ToolResultChannel();
    channel.record('provider-call-7', 'macro', [], 'get_macro_data');
    const parts = channel.formatForGemini(calls);
    expect(parts[0].functionResponse.id).toBe('provider-call-7');
  });

  it('fails closed for duplicate or missing result identities', () => {
    const adapter = new GeminiAdapter();
    const duplicate = responseWithCalls([
      { id: 'same', name: 'get_macro_data', args: {} },
      { id: 'same', name: 'get_macro_data', args: {} },
    ]);
    expect(() => adapter.extractToolCalls(duplicate)).toThrow(/DUPLICATE_TOOL_CALL_ID/);

    const data = responseWithCalls([
      { name: 'get_macro_data', args: {} },
    ]);
    const body = { contents: [] };
    expect(() => adapter.applyToolResults(body, new ToolResultChannel(), data))
      .toThrow(/MISSING_TOOL_RESULT/);
  });

  it('rejects duplicate channel writes rather than silently replacing a prior result', () => {
    const channel = new ToolResultChannel();
    channel.record('call-1', 'first', [], 'get_macro_data');

    expect(() => channel.record('call-1', 'second', [], 'get_macro_data'))
      .toThrow(/DUPLICATE_TOOL_RESULT_ID/);
  });
});
