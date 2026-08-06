// 设置 Hook 的失败回滚测试
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../services/firestoreDao', () => ({
  settingsDao: {
    getAll: vi.fn((_userId, onData) => {
      onData({ autoLogoutMinutes: 15 });
      return vi.fn();
    }),
    set: vi.fn(),
  },
}));

vi.mock('../../config/firebase', () => ({ db: {} }));

import { settingsDao } from '../../services/firestoreDao';
import { THEME_TRANSITION_DURATION_MS, useThemeSettings } from '../../hooks/useThemeSettings';

describe('useThemeSettings', () => {
  afterEach(() => {
    vi.useRealTimers();
    document.documentElement.classList.remove('dark', 'theme-transitioning', 'theme-transition-ready', 'theme-transition-from-light', 'theme-transition-from-dark', 'theme-native-transitioning');
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  it('restores the previous settings when persistence fails', async () => {
    settingsDao.set.mockRejectedValueOnce(new Error('offline'));
    const user = { uid: 'user-1' };
    const { result } = renderHook(() => useThemeSettings(user));

    await act(async () => {
      await result.current.handleSaveSettings({ autoLogoutMinutes: 0 });
    });

    expect(result.current.settings.autoLogoutMinutes).toBe(15);
  });

  it('keeps the theme transition class until the color transition completes', () => {
    vi.useFakeTimers();
    let frameCallback;
    const requestAnimationFrame = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => {
      frameCallback = callback;
      return 1;
    });
    const { result } = renderHook(() => useThemeSettings(null));

    act(() => result.current.toggleTheme());

    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.classList.contains('theme-transitioning')).toBe(true);
    expect(document.documentElement.classList.contains('theme-transition-from-light')).toBe(true);
    expect(document.documentElement.classList.contains('theme-transition-ready')).toBe(false);

    act(() => frameCallback());
    expect(document.documentElement.classList.contains('theme-transition-ready')).toBe(true);

    act(() => vi.advanceTimersByTime(THEME_TRANSITION_DURATION_MS - 1));
    expect(document.documentElement.classList.contains('theme-transitioning')).toBe(true);

    act(() => vi.advanceTimersByTime(1));
    expect(document.documentElement.classList.contains('theme-transitioning')).toBe(false);
    expect(requestAnimationFrame).toHaveBeenCalledTimes(1);
  });

  it('disables local color animations while the native page transition is running', async () => {
    const transitionFinished = Promise.resolve();
    const nativeTransition = vi.fn(update => {
      update();
      return { finished: transitionFinished };
    });
    const originalStartViewTransition = document.startViewTransition;
    Object.defineProperty(document, 'startViewTransition', {
      configurable: true,
      value: nativeTransition,
    });

    try {
      const { result } = renderHook(() => useThemeSettings(null));

      act(() => result.current.toggleTheme());

      expect(nativeTransition).toHaveBeenCalledTimes(1);
      expect(document.documentElement.classList.contains('theme-native-transitioning')).toBe(true);
      expect(document.documentElement.style.getPropertyValue('--theme-transition-x')).toBe('');

      await act(async () => {
        await transitionFinished;
      });

      expect(document.documentElement.classList.contains('theme-native-transitioning')).toBe(false);
    } finally {
      Object.defineProperty(document, 'startViewTransition', {
        configurable: true,
        value: originalStartViewTransition,
      });
    }
  });
});
