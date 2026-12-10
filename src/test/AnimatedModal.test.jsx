// 通用弹层首帧与遮罩过渡回归测试
import React from 'react';
import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AnimatedModal } from '../components/UI/AnimatedModal';

const triggerRect = { left: 24, top: 48, width: 44, height: 44 };
let frameTimers;
let nextFrameId;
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
  for (let index = 0; index < 12; index += 1) {
    await act(async () => {
      animationRecords?.forEach(({ animation }) => animation.finish());
      vi.runOnlyPendingTimers();
      await Promise.resolve();
    });
  }
};

describe('AnimatedModal opening lifecycle', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    installAnimationMock();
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
    Element.prototype.animate = originalAnimate;
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('renders a stable independent backdrop during the opening phase', () => {
    render(
      <AnimatedModal triggerRect={triggerRect}>
        <div>内容</div>
      </AnimatedModal>,
    );

    const backdrop = document.body.querySelector('[data-modal-backdrop]');
    expect(backdrop).toBeInTheDocument();
    expect(backdrop.style.backgroundColor).toBe('rgba(0, 0, 0, 0.4)');
    expect(backdrop.style.backdropFilter).toBe('blur(4px)');
    expect(backdrop.style.opacity).toBe('1');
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

  it('mounts a body-level grid dialog and restores focus after Escape close', async () => {
    const trigger = document.createElement('button');
    document.body.appendChild(trigger);
    trigger.focus();

    render(
      <AnimatedModal triggerRect={triggerRect}>
        <button type="button">内容</button>
      </AnimatedModal>,
    );
    await settleAnimation();

    const root = document.body.querySelector('[data-modal-root]');
    expect(root).toBeInTheDocument();
    expect(root.style.display).toBe('grid');
    expect(root).toHaveAttribute('aria-hidden', 'false');
    expect(root.querySelector('[role="dialog"]')).toBeInTheDocument();
    expect(document.activeElement).toBe(root.querySelector('button'));

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(root).toHaveAttribute('aria-hidden', 'true');
    expect(document.activeElement).toBe(trigger);
    await settleAnimation();

    expect(document.body.querySelector('[data-modal-root]')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });
});
