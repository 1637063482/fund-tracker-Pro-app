// 聊天工具轮次和终止原因合同测试
import { describe, expect, it, vi } from 'vitest';

// ---
import { runChatPipeline } from '../utils/ai/pipelines/chat-pipeline';
import { getEffectiveToolLoopLimit } from '../utils/ai/tool-budget';
import { createStructuredEvidence } from '../utils/ai/evidence/tool-result';

const toolResponse = id => ({ kind: 'tool', id });
const finalResponse = text => ({ kind: 'final', text });

const createAdapter = responses => ({
  provider: 'test',
  buildRequest: () => ({ body: { messages: [] } }),
  executeOnce: vi.fn(async () => responses.shift()),
  hasToolCalls: data => data?.kind === 'tool',
  extractToolCalls: data => data?.kind === 'tool'
    ? [{ id: data.id, name: 'get_macro_data', args: {} }]
    : [],
  parseText: data => data?.text || '',
  parseReasoning: () => '',
  applyToolResults: (body, channel, data) => {
    body.messages.push({ role: 'tool', content: channel.get(data.id) });
  },
});

const createCtx = maxToolLoops => ({
  settings: { maxToolLoops },
  portfolioStats: {},
  systemPrompt: '',
  stateWrapper: '',
  history: [],
  toolRegistry: {
    getDefinitions: () => [],
    executeAll: async (calls, _ctx, channel) => {
      calls.forEach(call => channel.record(call.id, `result:${call.id}`, [], call.function.name, {
        evidence: [createStructuredEvidence({
          status: 'READY', source: 'test source', provenance: 'TEST',
          fetchedAt: '2026-08-13T07:00:00.000Z', rawOrDerived: 'RAW', reason: null,
          data: { value: 1 }, evidenceType: 'TEXT', qualityFlags: [],
        })],
      }));
    },
  },
});

describe('chat pipeline termination', () => {
  it.each([[2, 2], [4, 4], [6, 6], [12, 6]])(
    'maps configured %s to an effective %s-round limit',
    (configured, expected) => expect(getEffectiveToolLoopLimit(configured)).toBe(expected),
  );

  it('returns NORMAL_COMPLETION after a final text response', async () => {
    const adapter = createAdapter([toolResponse('call-1'), finalResponse('done')]);
    const statuses = [];

    const result = await runChatPipeline(adapter, createCtx(2), status => statuses.push(status));

    expect(result).toMatchObject({ terminationReason: 'NORMAL_COMPLETION', text: 'done', roundNum: 1 });
    expect(statuses.at(-1)).toMatchObject({ type: 'termination', reason: 'NORMAL_COMPLETION' });
  });

  it('marks MAX_TOOL_ROUNDS in returned text, UI status, and serialized request context', async () => {
    const adapter = createAdapter([toolResponse('call-1'), toolResponse('call-2')]);
    const statuses = [];

    const result = await runChatPipeline(adapter, createCtx(2), status => statuses.push(status));

    expect(result.terminationReason).toBe('MAX_TOOL_ROUNDS');
    expect(result.text).toContain('MAX_TOOL_ROUNDS');
    expect(statuses.at(-1)).toMatchObject({ type: 'termination', reason: 'MAX_TOOL_ROUNDS' });
    expect(result.request.body.messages.at(-1).content).toContain('MAX_TOOL_ROUNDS');
    expect(adapter.executeOnce).toHaveBeenCalledTimes(2);
  });

  it('does not duplicate text from the tool-call response that reaches the round limit', async () => {
    const response = { kind: 'tool', id: 'call-1', text: 'partial-once' };
    const adapter = createAdapter([response]);

    const result = await runChatPipeline(adapter, createCtx(1));

    expect(result.terminationReason).toBe('MAX_TOOL_ROUNDS');
    expect(result.text.match(/partial-once/g)).toHaveLength(1);
  });

  it('distinguishes an empty provider completion', async () => {
    const adapter = createAdapter([finalResponse('')]);

    const result = await runChatPipeline(adapter, createCtx(2));

    expect(result).toMatchObject({ terminationReason: 'EMPTY_RESPONSE' });
    expect(result.text).toContain('EMPTY_RESPONSE');
  });

  it('distinguishes a tool execution error from normal completion', async () => {
    const adapter = createAdapter([toolResponse('call-1'), finalResponse('partial')]);
    const ctx = createCtx(2);
    ctx.toolRegistry.executeAll = async (calls, _ctx, channel) => {
      channel.record(calls[0].id, 'tool failed', [], calls[0].function.name, { status: 'ERROR' });
    };

    const result = await runChatPipeline(adapter, ctx);

    expect(result).toMatchObject({ terminationReason: 'TOOL_ERROR' });
    expect(result.text).toContain('TOOL_ERROR');
  });

  it.each(['MISSING', 'STALE', 'DEGRADED', 'DISABLED'])(
    'marks a %s evidence result as incomplete instead of normal completion',
    async (status) => {
      const adapter = createAdapter([toolResponse('call-1'), finalResponse('conditional answer')]);
      const ctx = createCtx(2);
      ctx.toolRegistry.executeAll = async (calls, _ctx, channel) => {
        channel.record(calls[0].id, `tool ${status}`, [{ toolType: 'ledger' }], calls[0].function.name, {
          evidence: [createStructuredEvidence({
            status,
            source: 'test source',
            provenance: 'TEST',
            fetchedAt: '2026-08-13T07:00:00.000Z',
            rawOrDerived: 'RAW',
            reason: `${status}_TEST_DATA`,
            data: null,
            evidenceType: 'TEXT',
            qualityFlags: [`${status}_TEST_DATA`],
          })],
        });
      };

      const result = await runChatPipeline(adapter, ctx);

      expect(result.terminationReason).toBe('EVIDENCE_INCOMPLETE');
      expect(result.text).toContain('EVIDENCE_INCOMPLETE');
      expect(result.pendingActions).toEqual([]);
    },
  );

  it('replaces provider trade amounts and permission conclusions when evidence is incomplete', async () => {
    const providerText = '许可结论：允许买入 12345 元，立即执行。';
    const adapter = createAdapter([
      { kind: 'tool', id: 'call-1', text: providerText },
      finalResponse(providerText),
    ]);
    const ctx = createCtx(2);
    ctx.toolRegistry.executeAll = async (calls, _ctx, channel) => {
      channel.record(calls[0].id, 'market evidence missing', [], calls[0].function.name, {
        evidence: [createStructuredEvidence({
          status: 'MISSING', source: 'test source', provenance: 'TEST',
          fetchedAt: '2026-08-13T07:00:00.000Z', rawOrDerived: 'RAW',
          reason: 'MISSING_MARKET', data: null, evidenceType: 'TEXT',
          qualityFlags: ['MISSING_MARKET'],
        })],
      });
    };

    const result = await runChatPipeline(adapter, ctx);

    expect(result.terminationReason).toBe('EVIDENCE_INCOMPLETE');
    expect(result.text).not.toContain(providerText);
    expect(result.text).not.toContain('12345');
    expect(result.pendingActions).toEqual([]);
  });

  it('keeps a fail-closed tool error termination when evidence is incomplete', async () => {
    const providerText = '许可结论：允许买入 54321 元。';
    const adapter = createAdapter([
      { kind: 'tool', id: 'call-1', text: providerText },
      finalResponse(providerText),
    ]);
    const ctx = createCtx(2);
    ctx.toolRegistry.executeAll = async (calls, _ctx, channel) => {
      channel.record(calls[0].id, providerText, [{ toolType: 'ledger' }], calls[0].function.name, { status: 'ERROR' });
    };

    const result = await runChatPipeline(adapter, ctx);

    expect(result.terminationReason).toBe('TOOL_ERROR');
    expect(result.text).not.toContain(providerText);
    expect(result.pendingActions).toEqual([]);
  });

  it('blocks later write actions when an earlier decision input was incomplete', async () => {
    const adapter = createAdapter([
      toolResponse('missing-market'),
      toolResponse('write-ledger'),
      finalResponse('record it'),
    ]);
    adapter.extractToolCalls = data => data?.kind === 'tool'
      ? [{
        id: data.id,
        name: data.id === 'write-ledger' ? 'update_ledger' : 'get_macro_data',
        args: {},
      }]
      : [];
    const ctx = createCtx(3);
    ctx.toolRegistry.executeAll = async (calls, _ctx, channel) => {
      const call = calls[0];
      const isWrite = call.function.name === 'update_ledger';
      channel.record(call.id, isWrite ? 'ready write' : 'missing market', isWrite ? [{ toolType: 'ledger' }] : [], call.function.name, {
        evidence: [createStructuredEvidence({
          status: isWrite ? 'READY' : 'MISSING',
          source: 'test source', provenance: 'TEST', fetchedAt: '2026-08-13T07:00:00.000Z',
          rawOrDerived: 'RAW', reason: isWrite ? null : 'MISSING_MARKET',
          data: isWrite ? { action: 'write' } : null, evidenceType: 'TEXT',
          qualityFlags: isWrite ? ['PENDING_USER_CONFIRMATION'] : ['MISSING_MARKET'],
        })],
      });
    };

    const result = await runChatPipeline(adapter, ctx);

    expect(result.terminationReason).toBe('EVIDENCE_INCOMPLETE');
    expect(result.pendingActions).toEqual([]);
  });

  it('treats a tool-budget block as incomplete evidence instead of normal completion', async () => {
    const adapter = createAdapter([
      toolResponse('call-1'),
      toolResponse('call-2'),
      finalResponse('conditional answer'),
    ]);

    const result = await runChatPipeline(adapter, createCtx(3));

    expect(result.terminationReason).toBe('EVIDENCE_INCOMPLETE');
    expect(result.text).toContain('EVIDENCE_INCOMPLETE');
    expect(result.pendingActions).toEqual([]);
  });

  it('reports cancellation before rethrowing the provider error', async () => {
    const cancellation = Object.assign(new Error('cancelled'), { code: 'AI_REQUEST_CANCELLED' });
    const adapter = createAdapter([]);
    adapter.executeOnce.mockRejectedValue(cancellation);
    const statuses = [];

    await expect(runChatPipeline(adapter, createCtx(2), status => statuses.push(status)))
      .rejects.toBe(cancellation);
    expect(statuses.at(-1)).toMatchObject({ type: 'termination', reason: 'CANCELLED' });
  });

  it('forwards the caller AbortSignal to every provider execution', async () => {
    const adapter = createAdapter([finalResponse('done')]);
    const controller = new AbortController();
    const ctx = { ...createCtx(2), signal: controller.signal };

    await runChatPipeline(adapter, ctx);

    expect(adapter.executeOnce).toHaveBeenCalledWith(expect.any(Object), { signal: controller.signal });
  });

  it('terminates as CANCELLED while a tool handler is still in flight', async () => {
    const adapter = createAdapter([toolResponse('call-1')]);
    const controller = new AbortController();
    const statuses = [];
    const ctx = { ...createCtx(2), signal: controller.signal };
    let signalToolStarted;
    const toolStarted = new Promise(resolve => { signalToolStarted = resolve; });
    ctx.toolRegistry.executeAll = async () => new Promise((resolve, reject) => {
      signalToolStarted();
      controller.signal.addEventListener('abort', () => reject(new DOMException('cancelled', 'AbortError')), { once: true });
    });

    const pending = runChatPipeline(adapter, ctx, status => statuses.push(status));
    await toolStarted;
    controller.abort();

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(statuses.at(-1)).toMatchObject({ type: 'termination', reason: 'CANCELLED' });
  });
});
