// 通用弹层首帧与遮罩过渡回归测试
import React from 'react';
import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AnimatedModal } from '../components/UI/AnimatedModal';

const triggerRect = { left: 24, top: 48, width: 44, height: 44 };
let frameTimers;
let nextFrameId;

const settleAnimation = async () => {
  for (let index = 0; index < 8; index += 1) {
    await act(async () => {
      vi.runOnlyPendingTimers();
    });
  }
};

describe('AnimatedModal opening lifecycle', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    frameTimers = new Map();
    nextFrameId = 0;
    const requestFrame = callback => {
      const id = ++nextFrameId;
      const timer = setTimeout(() => {
        frameTimers.delete(id);
        callback();
      }, 16);
      frameTimers.set(id, timer);
      return id;
    };
    const cancelFrame = id => {
      const timer = frameTimers.get(id);
      if (timer !== undefined) clearTimeout(timer);
      frameTimers.delete(id);
    };
    vi.stubGlobal('requestAnimationFrame', requestFrame);
    vi.stubGlobal('cancelAnimationFrame', cancelFrame);
    window.requestAnimationFrame = requestFrame;
    window.cancelAnimationFrame = cancelFrame;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('renders a stable independent backdrop during the opening phase', () => {
    const { container } = render(
      <AnimatedModal triggerRect={triggerRect}>
        <div>内容</div>
      </AnimatedModal>,
    );

    const backdrop = container.querySelector('[data-modal-backdrop]');
    expect(backdrop).toBeInTheDocument();
    expect(backdrop.style.backgroundColor).toBe('rgba(0, 0, 0, 0.4)');
    expect(backdrop.style.backdropFilter).toBe('blur(4px)');
    expect(backdrop.style.opacity).toBe('0');
    expect(backdrop.style.transition).toContain('opacity');
  });

  it('notifies the owner once after the FLIP transition completes', async () => {
    const onOpenComplete = vi.fn();
    render(
      <AnimatedModal triggerRect={triggerRect} onOpenComplete={onOpenComplete}>
        <div>内容</div>
      </AnimatedModal>,
    );

    expect(onOpenComplete).not.toHaveBeenCalled();
    await settleAnimation();
    expect(onOpenComplete).toHaveBeenCalledTimes(1);
  });
});
