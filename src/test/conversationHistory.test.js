// 多轮对话历史切片与角色连续性测试
import { describe, expect, it } from 'vitest';

// ---
import { downsampleHistory, selectPriorChatHistory } from '../utils/ai/context/history';

const now = () => new Date().toISOString();

describe('conversation history continuity', () => {
  it('keeps the first user-assistant turn when the conversation has a welcome message', () => {
    const messages = [
      { role: 'assistant', content: '欢迎使用投资助手', timestamp: now() },
      { role: 'user', content: '第一轮问题', timestamp: now() },
      { role: 'assistant', content: '第一轮回答', timestamp: now() },
      { role: 'user', content: '第二轮追问', timestamp: now() },
    ];

    const history = downsampleHistory(selectPriorChatHistory(messages), { maxHistoryMessages: 6 });

    expect(history.map(message => message.role)).toEqual(['user', 'assistant']);
    expect(history[0].content).toBe('第一轮问题');
    expect(history[1].content).toContain('第一轮回答');
  });

  it('keeps the first user turn when the conversation has no welcome message', () => {
    const messages = [
      { role: 'user', content: '第一轮问题', timestamp: now() },
      { role: 'assistant', content: '第一轮回答', timestamp: now() },
      { role: 'user', content: '第二轮追问', timestamp: now() },
    ];

    expect(selectPriorChatHistory(messages)).toEqual(messages.slice(0, 2));
    expect(downsampleHistory(selectPriorChatHistory(messages), { maxHistoryMessages: 6 }))
      .toEqual([
        { role: 'user', content: '第一轮问题' },
        { role: 'assistant', content: expect.stringContaining('第一轮回答') },
      ]);
  });

  it('only removes a tail user message from the history selection', () => {
    const completedMessages = [
      { role: 'user', content: '问题', timestamp: now() },
      { role: 'assistant', content: '回答', timestamp: now() },
    ];

    expect(selectPriorChatHistory(completedMessages)).toEqual(completedMessages);
  });

  it('does not treat leading, deleted, or consecutive assistant messages as user turns', () => {
    const messages = [
      { role: 'assistant', content: '欢迎使用投资助手', timestamp: now() },
      { role: 'assistant', content: '没有对应问题的旧回复', timestamp: now() },
      { role: 'user', content: '第一轮问题', timestamp: now() },
      { role: 'assistant', content: '第一轮回答', timestamp: now() },
      { role: 'assistant', content: '重复的旧回复', timestamp: now() },
      { role: 'user', content: '当前问题', timestamp: now() },
    ];

    const history = downsampleHistory(selectPriorChatHistory(messages), { maxHistoryMessages: 6 });

    expect(history.map(message => message.role)).toEqual(['user', 'assistant']);
    expect(history[0].content).toBe('第一轮问题');
    expect(history[1].content).toContain('第一轮回答');
    expect(history.map(message => message.content).join('\n')).not.toContain('没有对应问题');
    expect(history.map(message => message.content).join('\n')).not.toContain('重复的旧回复');
  });

  it('lets later turns inherit strategy context while requiring current facts to be rechecked', () => {
    const history = downsampleHistory([
      { role: 'user', content: '刚才怎么看？', timestamp: now() },
      { role: 'assistant', content: '当前许可 OPPORTUNISTIC，建议观察。', timestamp: now() },
    ], { maxHistoryMessages: 6 });

    expect(history[1].content).toContain('MODEL_HISTORY_NOT_CURRENT_FACT');
    expect(history[1].content).toContain('可继承策略框架、用户偏好、条件与未完成决策');
    expect(history[1].content).toContain('当前行情、许可、净值、金额与执行状态必须重新核验');
  });
});
