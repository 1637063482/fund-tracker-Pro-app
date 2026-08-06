// Hook: Market polling extracted from App.jsx
import { useState, useRef, useCallback, useEffect } from 'react';
import { PROXY_NODES } from '../config/constants';
import { checkIsTradingTime } from '../utils/helpers';
import { fetchMarketService } from '../services/marketFetcher';

export function useMarketPolling(user, settings, settingsReady) {
  const [marketData, setMarketData] = useState([]);
  const [marketError, setMarketError] = useState('');
  const [activeProxyIndex, setActiveProxyIndex] = useState(0);
  const [isAutoRefresh, setIsAutoRefresh] = useState(true);
  const [manualFetchCount, setManualFetchCount] = useState(0);
  const isFetchingRef = useRef(false);
  const dataSource = settings?.dataSource || 'tencent';
  const proxyMode = settings?.proxyMode || 'default';
  const customProxyUrl = settings?.customProxyUrl || '';
  const marketRefreshInterval = settings?.marketRefreshInterval || 5000;

  const fetchMarketAPI = useCallback(async () => {
    if (!user) return;
    return fetchMarketService({
      settings: { dataSource, proxyMode, customProxyUrl },
      activeProxyIndex,
      setMarketData,
      setMarketError,
    });
  }, [activeProxyIndex, customProxyUrl, dataSource, proxyMode, user]);

  const manualFetch = useCallback(async () => {
    setManualFetchCount(c => c + 1);
    if (isFetchingRef.current) return;
    isFetchingRef.current = true;
    try {
      await fetchMarketAPI();
    } catch {
      setMarketError(proxyMode === 'custom' ? '代理/数据源请求失败' : '节点不可用，正在切换...');
      if (proxyMode !== 'custom') {
        setActiveProxyIndex(prev => (prev + 1) % PROXY_NODES.length);
      }
    } finally {
      isFetchingRef.current = false;
    }
  }, [fetchMarketAPI, proxyMode]);

  // Initial fetch + auto refresh interval
  useEffect(() => {
    if (!user || !settingsReady) return;
    manualFetch();
    if (!isAutoRefresh) return;
    let intervalId = null;
    const startRefreshInterval = () => {
      if (intervalId) clearInterval(intervalId);
      intervalId = setInterval(() => {
        if (checkIsTradingTime()) {
          manualFetch();
        }
      }, marketRefreshInterval);
    };
    const stopRefreshInterval = () => {
      if (intervalId) { clearInterval(intervalId); intervalId = null; }
    };
    const handleVisibility = () => {
      if (document.hidden) stopRefreshInterval();
      else startRefreshInterval();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    if (!document.hidden) startRefreshInterval();
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      stopRefreshInterval();
    };
  }, [isAutoRefresh, manualFetch, marketRefreshInterval, user, settingsReady]);

  return { marketData, marketError, isAutoRefresh, setIsAutoRefresh, manualFetch, manualFetchCount, activeProxyIndex };
}
