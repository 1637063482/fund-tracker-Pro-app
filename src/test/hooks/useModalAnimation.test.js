// 模态框 FLIP 动画 Hook 的可打断时序测试
import React, { useEffect } from 'react';
import { act, render, renderHook } from '@testing-library/react';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { useModalAnimation } from '../../hooks/useModalAnimation';

const triggerRect = { left: 24, top: 48, width: 44, height: 44 };
let animationRecords;
let originalAnimate;

const installAnimationMock = () => {
  animationRecords = [];
  originalAnimate = Element.prototype.animate;
  Element.prototype.animate = function animate(keyframes, options) {
    let resolveFinished;
    let settled = false;
    const finished = new Promise(resolve => {
      resolveFinished = resolve;
    });
    const animation = {
      keyframes,
      options,
      cancel: vi.fn(),
      finish: () => {
        if (settled) return;
        settled = true;
        resolveFinished();
      },
      finished,
    };
    animationRecords.push({ element: this, animation });
    return animation;
  };
};

const settleAnimation = async () => {
  for (let i = 0; i < 12; i += 1) {
    await act(async () => {
      animationRecords?.forEach(({ animation }) => animation.finish());
      vi.runOnlyPendingTimers();
      await Promise.resolve();
    });
  }
};

const MotionHarness = ({ openRequest, onMotion, autoOpen = true }) => {
  const motion = useModalAnimation(null, triggerRect, 1, 2, 50, autoOpen, openRequest);

  useEffect(() => {
    onMotion(motion);
  }, [motion, onMotion]);

  return React.createElement(
    'div',
    { ref: motion.overlayRef, 'data-motion-overlay': true },
    React.createElement('div', { ref: motion.backdropRef, 'data-motion-backdrop': true }),
    React.createElement('div', { ref: motion.panelRef, 'data-motion-panel': true }),
  );
};

describe('useModalAnimation interruptible lifecycle', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    installAnimationMock();
    const requestFrame = (callback) => setTimeout(callback, 16);
    const cancelFrame = (id) => clearTimeout(id);
    vi.stubGlobal('requestAnimationFrame', requestFrame);
    vi.stubGlobal('cancelAnimationFrame', cancelFrame);
    window.requestAnimationFrame = requestFrame;
    window.cancelAnimationFrame = cancelFrame;
  });

  afterEach(() => {
    Element.prototype.animate = originalAnimate;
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
    let latestMotion;
    render(React.createElement(MotionHarness, {
      openRequest: 0,
      autoOpen: false,
      onMotion: motion => { latestMotion = motion; },
    }));

    act(() => latestMotion.open());

    expect(latestMotion.isOpen).toBe(true);
    expect(latestMotion.phase).toBe('opening');

    await act(async () => {
      await Promise.resolve();
    });
    const openingPanel = animationRecords
      .filter(({ element }) => element.dataset.motionPanel)
      .at(-1)?.animation;
    const openingBackdrop = animationRecords
      .filter(({ element }) => element.dataset.motionBackdrop)
      .at(-1)?.animation;
    expect(openingPanel?.keyframes[0]).toMatchObject({ opacity: '1' });
    expect(openingBackdrop?.keyframes[0]).toMatchObject({ opacity: '1' });
    expect(openingBackdrop?.options.duration).toBeLessThan(openingPanel?.options.duration);
    expect(openingBackdrop?.options.duration).toBe(120);

    await settleAnimation();

    expect(latestMotion.phase).toBe('open');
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

  it('reopens from the exact current dialog and backdrop frame', async () => {
    let latestMotion;
    const onMotion = motion => { latestMotion = motion; };
    const getComputedStyleMock = vi.fn(element => {
      if (element?.dataset?.motionPanel) {
        return { transform: 'matrix(1, 0, 0, 1, 18, 22)', opacity: '0.42' };
      }
      if (element?.dataset?.motionBackdrop) {
        return { transform: 'none', opacity: '0.68' };
      }
      return { transform: 'none', opacity: '1' };
    });
    vi.stubGlobal('getComputedStyle', getComputedStyleMock);
    window.getComputedStyle = getComputedStyleMock;

    render(React.createElement(MotionHarness, { openRequest: 0, onMotion }));
    await settleAnimation();

    expect(latestMotion?.panelRef).toBeDefined();
    act(() => latestMotion.close());
    await act(async () => {
      await Promise.resolve();
    });
    act(() => latestMotion.open(triggerRect));
    await act(async () => {
      await Promise.resolve();
    });

    expect(latestMotion.panelRef.current.style.transform).toBe('matrix(1, 0, 0, 1, 18, 22)');
    expect(latestMotion.panelRef.current.style.opacity).toBe('0.42');
    expect(latestMotion.backdropRef.current.style.opacity).toBe('0.68');

    const panelAnimations = animationRecords.filter(({ element }) => element.dataset.motionPanel);
    const backdropAnimations = animationRecords.filter(({ element }) => element.dataset.motionBackdrop);
    const reopenPanel = panelAnimations.at(-1)?.animation;
    const reopenBackdrop = backdropAnimations.at(-1)?.animation;

    expect(reopenPanel?.keyframes[0]).toMatchObject({
      transform: 'matrix(1, 0, 0, 1, 18, 22)',
      opacity: '0.42',
    });
    expect(reopenBackdrop?.keyframes[0]).toMatchObject({ opacity: '0.68' });
  });

  it('closes the dialog and backdrop continuously on one shared timeline', async () => {
    let latestMotion;
    render(React.createElement(MotionHarness, { openRequest: 0, onMotion: motion => { latestMotion = motion; } }));
    await settleAnimation();

    act(() => latestMotion.close());
    await act(async () => {
      await Promise.resolve();
    });

    const closeBackdrop = animationRecords
      .filter(({ element }) => element.dataset.motionBackdrop)
      .at(-1)?.animation;
    const closePanel = animationRecords
      .filter(({ element }) => element.dataset.motionPanel)
      .at(-1)?.animation;

    expect(closePanel?.options.duration).toBe(closeBackdrop?.options.duration);
    expect(closePanel?.keyframes).toHaveLength(2);
    expect(closeBackdrop?.keyframes).toEqual([
      { opacity: '1' },
      { opacity: '0' },
    ]);
    expect(closePanel?.options.easing).toBe(closeBackdrop?.options.easing);
  });

  it('falls back to CSS transitions when WAAPI is unavailable', async () => {
    Element.prototype.animate = undefined;
    let latestMotion;
    render(React.createElement(MotionHarness, {
      openRequest: 0,
      onMotion: motion => { latestMotion = motion; },
    }));

    await act(async () => {
      vi.advanceTimersByTime(16);
    });
    expect(latestMotion.panelRef.current.style.transition).toContain('transform');
    expect(latestMotion.backdropRef.current.style.transition).toContain('opacity');

    await act(async () => {
      vi.advanceTimersByTime(900);
    });
    expect(latestMotion.phase).toBe('open');

    act(() => latestMotion.close());
    await act(async () => {
      vi.advanceTimersByTime(16);
    });
    expect(latestMotion.backdropRef.current.style.transition).toContain('cubic-bezier');

    await act(async () => {
      vi.advanceTimersByTime(1700);
    });
    expect(latestMotion.isOpen).toBe(false);
  });
});
