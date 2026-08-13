// 工具结果通道 — 隔离工具执行结果，替代 body.messages 全局副作用
// 每个工具调用的结果按 toolCallId 存储，Adapters 按各自协议格式取用

export class ToolResultChannel {
  constructor() {
    this._results = new Map();
    this._pendingActions = [];
  }

  // 记录一次工具调用的结果
  record(toolCallId, output, pendingActions = [], toolName = null, metadata = {}) {
    if (!toolCallId) throw new Error('MISSING_TOOL_RESULT_ID');
    if (this._results.has(toolCallId)) throw new Error(`DUPLICATE_TOOL_RESULT_ID:${toolCallId}`);
    const result = {
      output,
      pendingActions: pendingActions || [],
      toolName,
      status: metadata.status || 'READY',
      timestamp: Date.now()
    };
    this._results.set(toolCallId, result);
    if (pendingActions && pendingActions.length > 0) {
      this._pendingActions.push(...pendingActions);
    }
  }

  // 获取单条结果文本
  get(toolCallId) {
    return this._results.get(toolCallId)?.output || '';
  }

  append(toolCallId, suffix) {
    const result = this._results.get(toolCallId);
    if (!result) throw new Error(`MISSING_TOOL_RESULT:${toolCallId}`);
    result.output = `${result.output}${suffix}`;
  }

  has(toolCallId) {
    return this._results.has(toolCallId);
  }

  hasErrors() {
    return [...this._results.values()].some(result => result.status === 'ERROR');
  }

  // 获取所有未完成的 pendingActions
  getPendingActions() {
    return this._pendingActions;
  }

  // 格式化所有工具结果为 OpenAI 格式的 tool messages
  formatForOpenAI(toolCallIds) {
    const messages = [];
    for (const id of toolCallIds) {
      const result = this._results.get(id);
      if (result) {
        messages.push({
          role: 'tool',
          tool_call_id: id,
          content: result.output
        });
      }
    }
    return messages;
  }

  // 格式化所有工具结果为 Gemini 格式的 functionResponse parts
  formatForGemini(toolCalls) {
    const parts = [];
    for (const toolCall of toolCalls) {
      const result = this._results.get(toolCall.id);
      if (!result) throw new Error(`MISSING_TOOL_RESULT:${toolCall.id}`);
      parts.push({
        functionResponse: {
          id: toolCall.id,
          name: toolCall.name,
          response: { result: result.output }
        }
      });
    }
    return parts;
  }

  // 清空（每轮 tool loop 开始时调用）
  clear() {
    this._results.clear();
  }

  get size() {
    return this._results.size;
  }
}
