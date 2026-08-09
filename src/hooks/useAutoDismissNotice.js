// 自动清除短暂通知，并防止旧计时器误删后续的新通知。
import { useEffect } from 'react';

export const NOTICE_AUTO_DISMISS_MS = 5000;

export function useAutoDismissNotice(notice, onDismiss, delay = NOTICE_AUTO_DISMISS_MS) {
  useEffect(() => {
    if (!notice) return undefined;

    const timer = window.setTimeout(() => onDismiss(notice), delay);
    return () => window.clearTimeout(timer);
  }, [delay, notice, onDismiss]);
}
