// 自动登出计时器生命周期测试
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { getAutoLogoutDelay, useAutoLogout } from '../hooks/useAutoLogout';

describe('auto logout', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('treats the persisted zero value as disabled', () => {
    expect(getAutoLogoutDelay(0)).toBe(0);
    expect(getAutoLogoutDelay('0')).toBe(0);
  });

  it('clears an existing timer when the setting changes to never', () => {
    vi.useFakeTimers();
    const onLogout = vi.fn();
    const { rerender } = renderHook(
      ({ timeoutMinutes }) => useAutoLogout({
        user: { uid: 'user-1' },
        settingsReady: true,
        timeoutMinutes,
        onLogout,
      }),
      { initialProps: { timeoutMinutes: 15 } }
    );

    rerender({ timeoutMinutes: '0' });
    vi.advanceTimersByTime(16 * 60 * 1000);

    expect(onLogout).not.toHaveBeenCalled();
  });

  it('does not start the default timer before settings are ready', () => {
    vi.useFakeTimers();
    const onLogout = vi.fn();
    const { rerender } = renderHook(
      ({ settingsReady, timeoutMinutes }) => useAutoLogout({
        user: { uid: 'user-1' },
        settingsReady,
        timeoutMinutes,
        onLogout,
      }),
      { initialProps: { settingsReady: false, timeoutMinutes: undefined } }
    );

    vi.advanceTimersByTime(16 * 60 * 1000);
    expect(onLogout).not.toHaveBeenCalled();

    rerender({ settingsReady: true, timeoutMinutes: 1 });
    vi.advanceTimersByTime(60 * 1000);
    expect(onLogout).toHaveBeenCalledTimes(1);
  });
});
