// 对话标题与最近活跃对话选择规则测试
import { describe, expect, it } from 'vitest';
import {
  buildConversationPatch,
  formatNewConversationTitle,
  getConversationTitle,
  isConversationTitleLocked,
  sortConversationEntries,
  selectLastActiveConversation,
} from '../utils/conversationMeta';

describe('conversation metadata rules', () => {
  it('uses the first user message for an unlocked conversation title', () => {
    const messages = [
      { role: 'assistant', content: '欢迎使用' },
      { role: 'user', content: '第一条问题' },
      { role: 'assistant', content: '第一条回复' },
      { role: 'user', content: '第二条问题' },
    ];

    expect(getConversationTitle(messages, { title: '新对话 2026-08-03 10:00', titleLocked: false }))
      .toBe('第一条问题');
  });

    it('keeps a manually locked title permanently', () => {
      const messages = [{ role: 'user', content: '第一条问题' }];

    expect(getConversationTitle(messages, { title: '我的资产复盘', titleLocked: true }))
        .toBe('我的资产复盘');
    });

    it('preserves the creation time while promoting the first user message to the title', () => {
      const createdAt = '2026-08-03T02:00:00.000Z';
      const patch = buildConversationPatch([
        { role: 'assistant', content: '欢迎使用' },
        { role: 'user', content: '请帮我复盘组合' },
      ], {
        title: '新对话 2026-08-03 10:00',
        titleLocked: false,
        createdAt,
      }, new Date('2026-08-03T02:05:00.000Z'));

      expect(patch.title).toBe('请帮我复盘组合');
      expect(patch.createdAt).toBe(createdAt);
      expect(patch.titleLocked).toBe(false);
      expect(patch.lastActiveAt).toBe('2026-08-03T02:05:00.000Z');
    });

    it('does not overwrite a locked title when messages are persisted again', () => {
      const patch = buildConversationPatch([
        { role: 'user', content: '后续问题' },
      ], {
        title: '我的固定标题',
        titleLocked: true,
        createdAt: '2026-08-03T02:00:00.000Z',
      }, new Date('2026-08-03T02:05:00.000Z'));

      expect(patch.title).toBe('我的固定标题');
      expect(patch.titleLocked).toBe(true);
    });

    it('treats a legacy non-generated title as manually fixed', () => {
      expect(isConversationTitleLocked({ title: '旧版固定标题' })).toBe(true);
      expect(isConversationTitleLocked({ title: '新对话 2026-08-03 10:00' })).toBe(false);
    });

  it('keeps an empty conversation title as date and time', () => {
    const createdAt = new Date(2026, 7, 3, 10, 20);
    expect(formatNewConversationTitle(createdAt)).toBe('新对话 2026-08-03 10:20');
    expect(getConversationTitle([], { title: formatNewConversationTitle(createdAt), titleLocked: false }))
      .toBe('新对话 2026-08-03 10:20');
  });

  it('restores the conversation with the latest activity timestamp', () => {
    const conversations = {
      default: { createdAt: '2026-08-01T10:00:00.000Z', lastActiveAt: '2026-08-01T10:00:00.000Z' },
      convOld: { createdAt: '2026-08-02T10:00:00.000Z', lastActiveAt: '2026-08-02T11:00:00.000Z' },
      convLatest: { createdAt: '2026-08-02T09:00:00.000Z', lastActiveAt: '2026-08-03T08:00:00.000Z' },
    };

    expect(selectLastActiveConversation(conversations)).toBe('convLatest');
  });

  it('orders the history list by last activity instead of creation time', () => {
    const conversations = {
      olderButActive: {
        createdAt: '2026-08-01T10:00:00.000Z',
        lastActiveAt: '2026-08-03T08:00:00.000Z',
      },
      newerButIdle: {
        createdAt: '2026-08-02T10:00:00.000Z',
        lastActiveAt: '2026-08-02T10:00:00.000Z',
      },
    };

    expect(sortConversationEntries(conversations).map(([id]) => id))
      .toEqual(['olderButActive', 'newerButIdle']);
  });

  it('persists content and reasoning as separate assistant fields', () => {
    const answerContract = {
      evidenceStatus: 'UNASSESSED',
      claims: [{ id: 'claim-1', supportStatus: 'UNSUPPORTED' }],
    };
    const pendingActions = [{ toolType: 'todo', evidenceStatus: 'DEGRADED' }];
    const patch = buildConversationPatch([
      { role: 'user', content: 'Show the public answer', timestamp: '2026-08-25T00:00:00.000Z' },
      {
        role: 'assistant',
        content: 'Public answer only',
        reasoning: 'Private reasoning must remain separate',
        answerContract,
        pendingActions,
        evidenceIssues: [{ status: 'MISSING', reason: 'internal audit detail' }],
        terminationReason: 'NORMAL_COMPLETION',
        auditMetadata: { provider: 'fixture-provider' },
        timestamp: '2026-08-25T00:00:01.000Z',
      },
    ], {}, new Date('2026-08-25T00:00:02.000Z'));

    expect(patch.messages[1]).toMatchObject({
      role: 'assistant',
      content: 'Public answer only',
      reasoning: 'Private reasoning must remain separate',
      answerContract,
      pendingActions,
    });
    expect(patch.messages[1]).not.toHaveProperty('evidenceIssues');
    expect(patch.messages[1]).not.toHaveProperty('terminationReason');
    expect(patch.messages[1]).not.toHaveProperty('auditMetadata');
    expect(patch.messages[1].content).not.toContain('Private reasoning');
  });
});
