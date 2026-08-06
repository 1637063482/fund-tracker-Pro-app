// 自动登出 Hook：设置未加载完成时不启动计时器，设置变化时重建计时器
import { useCallback, useEffect, useRef } from 'react';

const DEFAULT_AUTO_LOGOUT_MINUTES = 15;

export function getAutoLogoutDelay(timeoutMinutes) {
  if (timeoutMinutes === null || timeoutMinutes === undefined || timeoutMinutes === '') {
    return DEFAULT_AUTO_LOGOUT_MINUTES * 60 * 1000;
  }

  const minutes = Number(timeoutMinutes);
  if (!Number.isFinite(minutes)) return DEFAULT_AUTO_LOGOUT_MINUTES * 60 * 1000;
  return minutes > 0 ? minutes * 60 * 1000 : 0;
}

export function useAutoLogout({ user, settingsReady, timeoutMinutes, onLogout }) {
  const logoutTimerRef = useRef(null);
  const resetLogoutTimer = useCallback(() => {
    if (logoutTimerRef.current !== null) {
      clearTimeout(logoutTimerRef.current);
      logoutTimerRef.current = null;
    }

    const delay = getAutoLogoutDelay(timeoutMinutes);
    if (user && settingsReady && delay > 0) {
      logoutTimerRef.current = setTimeout(() => {
        logoutTimerRef.current = null;
        onLogout();
      }, delay);
    }
  }, [onLogout, settingsReady, timeoutMinutes, user]);

  useEffect(() => {
    const events = ['mousedown', 'mousemove', 'keydown', 'scroll', 'touchstart'];
    if (user && settingsReady) {
      events.forEach(eventName => window.addEventListener(eventName, resetLogoutTimer));
      resetLogoutTimer();
    }

    return () => {
      events.forEach(eventName => window.removeEventListener(eventName, resetLogoutTimer));
      if (logoutTimerRef.current !== null) {
        clearTimeout(logoutTimerRef.current);
        logoutTimerRef.current = null;
      }
    };
  }, [resetLogoutTimer, settingsReady, user]);
}
