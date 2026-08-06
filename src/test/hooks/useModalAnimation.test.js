// 模态框 FLIP 动画 Hook 的可打断时序测试
import { act, renderHook } from '@testing-library/react';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { useModalAnimation } from '../../hooks/useModalAnimation';

const triggerRect = { left: 24, top: 48, width: 44, height: 44 };

const settleAnimation = async () => {
  for (let i = 0; i < 8; i += 1) {
    await act(async () => {
      vi.runOnlyPendingTimers();
    });
  }
};

describe('useModalAnimation interruptible lifecycle', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    const requestFrame = (callback) => setTimeout(callback, 16);
    const cancelFrame = (id) => clearTimeout(id);
    vi.stubGlobal('requestAnimationFrame', requestFrame);
    vi.stubGlobal('cancelAnimationFrame', cancelFrame);
    window.requestAnimationFrame = requestFrame;
    window.cancelAnimationFrame = cancelFrame;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('cancels a pending close when the same trigger requests reopen', async () => {
    const onClose = vi.fn();
    const { result, rerender } = renderHook(
      ({ openRequest }) => useModalAnimation(onClose, triggerRect, 1, 2, 50, true, openRequest),
      { initialProps: { openRequest: 0 } }
    );

    await settleAnimation();
    act(() => result.current.close());
    act(() => vi.advanceTimersByTime(100));

    expect(result.current.panelStyle.opacity).toBe(0);
    expect(onClose).not.toHaveBeenCalled();

    rerender({ openRequest: 1 });
    await settleAnimation();

    expect(result.current.isOpen).toBe(true);
    expect(result.current.panelStyle.opacity).toBe(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('distinguishes the opening phase from the fully open phase', async () => {
    const { result } = renderHook(() => useModalAnimation(null, triggerRect, 1, 2, 50, false));

    act(() => result.current.open());

    expect(result.current.isOpen).toBe(true);
    expect(result.current.phase).toBe('opening');

    await settleAnimation();

    expect(result.current.phase).toBe('open');
  });

  it('uses the trigger rect supplied by the opening request immediately', async () => {
    const { result } = renderHook(() => useModalAnimation(null, null, 1, 2, 50, false));

    act(() => result.current.open(triggerRect));

    expect(result.current.panelStyle.transform).toContain('scale(0.3)');
    expect(result.current.panelStyle.opacity).toBe(1);
    expect(result.current.panelStyle.transition).toBe('none');
    await settleAnimation();
  });

  it('opens again after the previous close has fully completed', async () => {
    const onClose = vi.fn();
    const { result, rerender } = renderHook(
      ({ openRequest }) => useModalAnimation(onClose, triggerRect, 1, 2, 50, true, openRequest),
      { initialProps: { openRequest: 0 } }
    );

    await settleAnimation();
    act(() => result.current.close());
    await settleAnimation();

    expect(result.current.isOpen).toBe(false);
    expect(onClose).toHaveBeenCalledTimes(1);

    rerender({ openRequest: 1 });
    await settleAnimation();

    expect(result.current.isOpen).toBe(true);
    expect(result.current.panelStyle.opacity).toBe(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps another modal independent while the first one is closing', async () => {
    const firstOnClose = vi.fn();
    const secondOnClose = vi.fn();
    const { result, rerender } = renderHook(
      ({ firstRequest, secondRequest }) => ({
        first: useModalAnimation(firstOnClose, triggerRect, 1, 2, 50, true, firstRequest),
        second: useModalAnimation(secondOnClose, triggerRect, 1, 2, 50, false, secondRequest)
      }),
      { initialProps: { firstRequest: 0, secondRequest: 0 } }
    );

    await settleAnimation();
    act(() => result.current.first.close());
    act(() => vi.advanceTimersByTime(100));

    rerender({ firstRequest: 0, secondRequest: 1 });
    for (let i = 0; i < 4; i += 1) {
      await act(async () => {
        vi.advanceTimersByTime(40);
      });
    }

    expect(result.current.first.isOpen).toBe(true);
    expect(result.current.first.panelStyle.opacity).toBe(0);
    expect(result.current.second.isOpen).toBe(true);
    expect(result.current.second.panelStyle.opacity).toBe(1);
    expect(firstOnClose).not.toHaveBeenCalled();
    expect(secondOnClose).not.toHaveBeenCalled();
  });
});
