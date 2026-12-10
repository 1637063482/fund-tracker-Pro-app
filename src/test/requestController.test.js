// 聊天请求 controller ownership helper 的回归测试
import { describe, expect, it, vi } from 'vitest';

// ---
import { isRequestCancelled, releaseRequestController } from '../components/Chat/requestController';

describe('request controller ownership', () => {
  it('does not clear replacement loading when a stale request finishes', () => {
    const controllers = new Map();
    const pendingConversationRef = { current: 'conv-1' };
    const setLoading = vi.fn();
    const staleController = new AbortController();
    const replacementController = new AbortController();

    controllers.set('conv-1', replacementController);

    expect(releaseRequestController({
      controllers,
      conversationId: 'conv-1',
      controller: staleController,
      pendingConversationRef,
      setLoading,
    })).toBe(false);

    expect(setLoading).not.toHaveBeenCalled();
    expect(pendingConversationRef.current).toBe('conv-1');
    expect(controllers.get('conv-1')).toBe(replacementController);
  });

  it('clears loading and pending state when the request still owns the conversation', () => {
    const controllers = new Map();
    const pendingConversationRef = { current: 'conv-1' };
    const setLoading = vi.fn();
    const controller = new AbortController();
    controllers.set('conv-1', controller);

    expect(releaseRequestController({
      controllers,
      conversationId: 'conv-1',
      controller,
      pendingConversationRef,
      setLoading,
    })).toBe(true);

    expect(setLoading).toHaveBeenCalledWith('conv-1', false);
    expect(pendingConversationRef.current).toBeNull();
    expect(controllers.has('conv-1')).toBe(false);
  });

  it('classifies explicit cancellation without treating it as a provider failure', () => {
    expect(isRequestCancelled(new DOMException('cancelled', 'AbortError'), new AbortController().signal)).toBe(true);
    expect(isRequestCancelled({ code: 'AI_REQUEST_CANCELLED' }, new AbortController().signal)).toBe(true);
  });

  it('classifies an aborted request signal as cancellation', () => {
    const controller = new AbortController();
    controller.abort();

    expect(isRequestCancelled(new Error('request stopped'), controller.signal)).toBe(true);
  });
});
