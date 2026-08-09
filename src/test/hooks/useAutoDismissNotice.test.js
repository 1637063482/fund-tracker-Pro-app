// 数据归档短暂通知的自动消失与计时器替换测试。
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { NOTICE_AUTO_DISMISS_MS, useAutoDismissNotice } from '../../hooks/useAutoDismissNotice';

describe('useAutoDismissNotice', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('在五秒后清除当前通知，即使承载通知的弹窗已经关闭', () => {
    vi.useFakeTimers();
    const onDismiss = vi.fn();
    renderHook(() => useAutoDismissNotice('导出成功', onDismiss));

    act(() => vi.advanceTimersByTime(NOTICE_AUTO_DISMISS_MS - 1));
    expect(onDismiss).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(1));
    expect(onDismiss).toHaveBeenCalledWith('导出成功');
  });

  it('新通知会替换旧计时器，旧通知不会提前清除新通知', () => {
    vi.useFakeTimers();
    const onDismiss = vi.fn();
    const { rerender } = renderHook(
      ({ notice }) => useAutoDismissNotice(notice, onDismiss),
      { initialProps: { notice: '第一条通知' } },
    );

    act(() => vi.advanceTimersByTime(3000));
    rerender({ notice: '第二条通知' });
    act(() => vi.advanceTimersByTime(2000));
    expect(onDismiss).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(3000));
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledWith('第二条通知');
  });
});
