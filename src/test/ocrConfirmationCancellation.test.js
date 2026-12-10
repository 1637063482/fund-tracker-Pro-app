// OCR 人工确认后的 AI 请求必须复用可取消的聊天调用链
import { describe, expect, it, vi } from 'vitest';

const aiSpies = vi.hoisted(() => ({ chat: vi.fn(async () => 'reply') }));

vi.mock('firebase/firestore', () => ({
  doc: vi.fn(), setDoc: vi.fn(), getDoc: vi.fn(), getDocs: vi.fn(),
  collection: vi.fn(), query: vi.fn(), where: vi.fn(), orderBy: vi.fn(),
  limit: vi.fn(), updateDoc: vi.fn(),
}));
vi.mock('../config/firebase', () => ({ db: {}, appId: 'test-app' }));
vi.mock('../utils/ai', () => ({ chatWithPortfolioAI: aiSpies.chat }));

// ---
import { handleDataConfirmation } from '../components/Chat/actionHandlers';

describe('OCR confirmation cancellation', () => {
  it('forwards the active conversation AbortSignal to chatWithPortfolioAI', async () => {
    const controller = new AbortController();
    let messages = [{ role: 'user', content: 'analyze' }];
    const setMessages = updater => { messages = typeof updater === 'function' ? updater(messages) : updater; };

    await handleDataConfirmation({
      action: {
        cardId: 'card-1', conversationId: 'conv-1', fileName: 'report.pdf',
        pageOrImageIndex: 'MODEL_REPORTED_UNVERIFIED:3', extractedAt: '2026-08-13T07:00:00.000Z',
      },
      formData: { extractedText: 'evidence' },
      setMessages,
      settings: {},
      portfolioStats: {},
      useWebSearch: false,
      enableMacroRadar: false,
      messages,
      todos: [],
      memos: [],
      user: null,
      activeConvId: 'conv-1',
      signal: controller.signal,
    });

    expect(aiSpies.chat).toHaveBeenCalledWith(
      expect.anything(), expect.anything(), expect.anything(), expect.stringContaining('USER_PROVIDED_UNSTRUCTURED_EVIDENCE'),
      expect.anything(), expect.anything(), expect.anything(), expect.anything(), null, null,
      { signal: controller.signal },
    );
  });

  it('does not mark the action completed when the AI request is cancelled', async () => {
    const controller = new AbortController();
    aiSpies.chat.mockImplementationOnce(async () => {
      controller.abort(new DOMException('cancelled', 'AbortError'));
      throw Object.assign(new Error('cancelled'), { name: 'AbortError' });
    });
    let messages = [{
      isAction: true,
      actions: [{ cardId: 'card-2', status: 'pending' }],
    }];
    const setMessages = updater => { messages = typeof updater === 'function' ? updater(messages) : updater; };

    await expect(handleDataConfirmation({
      action: { cardId: 'card-2', conversationId: 'conv-1', fileName: 'report.pdf' },
      formData: { extractedText: 'evidence' },
      setMessages,
      settings: {},
      portfolioStats: {},
      useWebSearch: false,
      enableMacroRadar: false,
      messages,
      todos: [],
      memos: [],
      user: null,
      activeConvId: 'conv-1',
      signal: controller.signal,
    })).rejects.toMatchObject({ name: 'AbortError' });

    expect(messages[0].actions[0].status).toBe('pending');
  });
});
