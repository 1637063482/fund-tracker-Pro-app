// Hook: Theme and settings management extracted from App.jsx
import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { flushSync } from 'react-dom';
import { settingsDao } from '../services/firestoreDao';
import { db } from '../config/firebase';

const DEFAULT_SETTINGS = {
  targetAmount: 100000, targetDate: '2030-12-31', targetAnnualRate: 5,
  proxyMode: 'custom', customProxyUrl: '', dataSource: 'tencent', navDataSource: 'tiantian',
  aiProvider: 'gemini', aiApiKey: '', openaiApiKey: '', openaiModel: 'gpt-4o', ntfyTopic: '', idleFunds: 0,
  tavilyApiKey: '', exaApiKey: '', serperApiKey: '',
  cfWorkerUrl: '', cfWorkerSecret: '',
  reasoningEffort: 'max', temperature: 0.1, topP: 0.1, maxOutputTokens: 8192,
  maxHistoryMessages: 20, maxToolLoops: 12, marketRefreshInterval: 5000,
  autoLogoutMinutes: 15, searchResultCount: 6
};

export const THEME_TRANSITION_DURATION_MS = 320;

export function useThemeSettings(user) {
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [theme, setTheme] = useState('light');
  const [showAmounts, setShowAmounts] = useState(true);
  const [settingsReady, setSettingsReady] = useState(false);
  const themeTransitionFrameRef = useRef(null);
  const themeTransitionTimerRef = useRef(null);

  const togglePrivacy = useCallback(() => setShowAmounts(prev => !prev), []);
  const clearThemeTransition = useCallback(() => {
    const root = document.documentElement;
    if (themeTransitionFrameRef.current !== null) {
      window.cancelAnimationFrame(themeTransitionFrameRef.current);
      themeTransitionFrameRef.current = null;
    }
    if (themeTransitionTimerRef.current !== null) {
      window.clearTimeout(themeTransitionTimerRef.current);
      themeTransitionTimerRef.current = null;
    }
    root.classList.remove('theme-transitioning', 'theme-transition-ready', 'theme-transition-from-light', 'theme-transition-from-dark', 'theme-native-transitioning');
  }, []);

  const startThemeTransition = useCallback((fromTheme) => {
    const root = document.documentElement;
    clearThemeTransition();
    root.classList.add('theme-transitioning');
    root.classList.add(`theme-transition-from-${fromTheme}`);

    themeTransitionFrameRef.current = window.requestAnimationFrame(() => {
      root.classList.add('theme-transition-ready');
      themeTransitionFrameRef.current = null;
      themeTransitionTimerRef.current = window.setTimeout(() => {
        root.classList.remove('theme-transitioning', 'theme-transition-ready', 'theme-transition-from-light', 'theme-transition-from-dark');
        themeTransitionTimerRef.current = null;
      }, THEME_TRANSITION_DURATION_MS);
    });
  }, [clearThemeTransition]);

  const toggleTheme = useCallback(() => {
    const newTheme = theme === 'dark' ? 'light' : 'dark';
    const root = document.documentElement;
    const prefersReducedMotion = typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (typeof document.startViewTransition === 'function' && !prefersReducedMotion) {
      try {
        root.classList.add('theme-native-transitioning');
        const viewTransition = document.startViewTransition(() => {
          flushSync(() => setTheme(newTheme));
        });
        viewTransition.finished.then(clearThemeTransition, clearThemeTransition);
      } catch (error) {
        console.warn('原生主题过渡不可用，使用兼容过渡:', error);
        startThemeTransition(theme);
        setTheme(newTheme);
      }
    } else {
      startThemeTransition(theme);
      setTheme(newTheme);
    }
    // 持久化主题偏好到 Firestore，确保 F5 刷新不丢失
    if (user && db) {
      settingsDao.set(user.uid, { theme: newTheme }).catch(err =>
        console.error('主题设置保存失败:', err)
      );
    }
  }, [user, theme, clearThemeTransition, startThemeTransition]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }, [theme]);

  useEffect(() => () => {
    clearThemeTransition();
  }, [clearThemeTransition]);

  // Load settings via realtime DAO listener
  useEffect(() => {
    if (!user || !db) return;
    const unsub = settingsDao.getAll(user.uid, (data) => {
      if (data) {
        setSettings(prev => ({ ...prev, ...data }));
        if (data.theme) setTheme(data.theme);
      }
      setSettingsReady(true);
    });
    return () => unsub();
  }, [user]);

  const handleSaveSettings = async (newSettings) => {
    if (!user || !db) return false;
    const previousSettings = Object.fromEntries(
      Object.keys(newSettings).map(key => [key, settings[key]])
    );
    setSettings(prev => ({ ...prev, ...newSettings }));
    try {
      await settingsDao.set(user.uid, newSettings);
      return true;
    } catch (error) {
      console.error('保存云端设置失败:', error);
      // Rollback local state on failure
      setSettings(prev => ({ ...prev, ...previousSettings }));
      return false;
    }
  };

  const fmt = useMemo(() => {
    const formatMoney = (val) => {
      if (val == null) return '0.00';
      const prefix = val < 0 ? '-' : '';
      const abs = Math.abs(val);
      if (abs >= 100000000) return prefix + (abs / 100000000).toFixed(2) + '亿';
      if (abs >= 10000) return prefix + (abs / 10000).toFixed(2) + '万';
      return prefix + abs.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    };
    const formatPercent = (val) => {
      if (val == null) return '0.00%';
      return (val >= 0 ? '+' : '') + (val * 100).toFixed(2) + '%';
    };
    return {
      money: (val) => showAmounts ? formatMoney(val) : '****',
      percent: (val) => showAmounts ? formatPercent(val) : '**.**%',
      raw: (val, suffix = '') => showAmounts ? ('' + val + suffix) : ('***' + suffix),
    };
  }, [showAmounts]);

  return { settings, setSettings, settingsReady, theme, setTheme, toggleTheme, showAmounts, togglePrivacy, handleSaveSettings, fmt };
}
