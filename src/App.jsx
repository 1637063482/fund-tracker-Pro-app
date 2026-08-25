// 应用主组件：管理全局状态（用户认证、基金数据、行情、设置、主题），编排所有子组件与业务逻辑
import React, { useState, useEffect, useMemo, useRef, Fragment, useCallback, useContext } from 'react';
import {
  Activity, Download, CloudOff, RefreshCw, Sun, Moon, LogOut, Settings, Pause, Play,
  AlertCircle, PieChart, ArrowUpDown, ArrowUp, ArrowDown,
  Plus, Edit3, Award, Target, CheckCircle2, Sparkles, X, Cloud, Eye, EyeOff, Database
} from 'lucide-react';
import { onAuthStateChanged, signOut } from 'firebase/auth';
// 注意检查 firebase/firestore 导入中是否有 addDoc (如果没有请补上)
import { collection, doc, setDoc, deleteDoc, onSnapshot, query, addDoc } from 'firebase/firestore';

// --- 引入拆分出来的功能 ---
import { auth, db, appId } from './config/firebase';
import { PROXY_NODES } from './config/constants';
import { evaluateExpression, formatMoney, formatPercent, checkIsTradingTime } from './utils/helpers';
import { fetchFundNavService } from './services/navFetcher';
import { TREND_DATASET_OPTIONS } from './services/archiveTrend';
import { AnimatedNumber } from './components/UI/AnimatedNumber';
import { DonutChart } from './components/UI/DonutChart';
import { MarketTimeIndicator } from './components/Dashboard/MarketTimeIndicator';
import { LoginScreen } from './components/Auth/LoginScreen';
import { ProxySettingsModal } from './components/Settings/ProxySettingsModal';
import { FundProfileModal } from './components/Fund/FundProfileModal';
import { FundEditor } from './components/Fund/FundEditor';
import { PortfolioAnalysisModal } from './components/Portfolio/PortfolioAnalysisModal';
import { TodoListCard } from './components/Dashboard/TodoListCard';
import { DataArchiveModal } from './components/DataArchive/DataArchiveModal';
import { ArchiveTrendModal } from './components/DataArchive/ArchiveTrendModal';

import { FundTable } from './components/Dashboard/FundTable';
import { useFundMetrics } from './hooks/useFundMetrics';
import { useModalAnimation } from './hooks/useModalAnimation';
import { useThemeSettings } from './hooks/useThemeSettings';
import { useAutoLogout } from './hooks/useAutoLogout';
import { useMarketPolling } from './hooks/useMarketPolling';
import { useFirestoreFunds } from './hooks/useFirestoreFunds';
import { useAnalysisReports } from './hooks/useAnalysisReports';
import { useTodoManager } from './hooks/useTodoManager';
import { useAutoDismissNotice } from './hooks/useAutoDismissNotice';
import { debugLog } from './utils/debugLog';
import { AnimatedModal } from './components/UI/AnimatedModal';
import { SmartInput } from './components/UI/SmartInput';
import { Tooltip } from './components/UI/Tooltip';
import { toast, ToastContainer } from './components/UI/Toast';
import { PrivacyModeContext } from './contexts/PrivacyModeContext';
import {
  buildArchiveManifest,
  getArchiveDayKey,
  getArchiveDisplayRecordCount,
  listenArchiveDays,
  listenArchiveRecords,
  listenArchiveVersions,
  mapArchiveSnapshotToRecords,
  mergeArchiveDaysState,
  normalizeArchiveRecord,
} from './services/dataArchive';
import { ARCHIVE_MARKET_ASSETS } from './services/archiveMarketConfig';
import { fetchArchiveSnapshot } from './services/archiveDataFetcher';
import { loadArchiveTrendEntries } from './services/archiveTrend';
import { isHolidayToday } from './utils/holidayCalendar';
import { evaluateArchiveRecords } from './services/dataArchiveV2/quality';
import { saveOfficialArchive, voidOfficialVersion } from './services/dataArchiveV2/repository';
import { createFirestoreArchiveStore, getUserArchiveBasePath } from './services/dataArchiveV2/firestoreStore';
import { createIndexedDbDraftStore, deleteArchiveDraft, loadArchiveDraft, saveArchiveDraft } from './services/dataArchiveV2/draftRepository';
import { buildJsonEvidencePack, buildMarkdownSummary, buildRawPayloadFiles, writeEvidenceWorkbook } from './services/dataArchiveV2/exporters';
import { buildPromotionContract } from './services/dataArchiveV2/promotionContract';
import { mergeCaptureRetry } from './services/dataArchiveV2/captureSession';

const ARCHIVE_SNAPSHOT_FETCH_MISSING_REASON = 'ARCHIVE_SNAPSHOT_FETCH_FAILED';
const ARCHIVE_CURRENT_RECORD_KINDS = Object.freeze([
  'archive-market',
  'archive-breadth',
  'archive-turnover',
  'archive-main-fund-flow',
  'archive-sectorflow',
  'archive-macro',
]);

// 金额隐私开关按钮
const PrivacyEyeButton = () => {
  const { showAmounts, togglePrivacy } = useContext(PrivacyModeContext);
  return (
    <Tooltip content={showAmounts ? '隐藏金额' : '显示金额'}>
      <button type="button" onClick={togglePrivacy} className="p-2 rounded-full hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors active:scale-90" aria-label={showAmounts ? '隐藏金额' : '显示金额'}>
        {showAmounts ? <Eye size={20} className="text-slate-500" /> : <EyeOff size={20} className="text-amber-500" />}
      </button>
    </Tooltip>
  );
};

// ── React.memo 包裹的渲染子组件，阻断 App 重渲染向子树传播 ──

const PortfolioSummaryCards = React.memo(({ stats }) => {
  const items = [
    { label: '投资总净本金', val: stats.totalInvested, color: '' },
    { label: '全盘持仓总值', val: stats.totalCurrentValue, color: 'text-blue-600 dark:text-blue-400' },
    { label: '全盘累计盈亏', val: stats.totalProfit, color: stats.totalProfit>=0?'text-red-500':'text-green-500' },
    { label: '综合年化(XIRR)', val: stats.overallXirr, color: stats.overallXirr>=0?'text-red-500':'text-green-500', isPercent: true },
    { label: '简单收益率', val: stats.overallSimpleReturn, color: stats.overallSimpleReturn>=0?'text-red-500':'text-green-500', isPercent: true }
  ];
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3 sm:gap-4 relative pt-2">
      {items.map((item, idx) => (
        <div key={idx} className="apple-card-hover p-3 sm:p-4 xl:p-5 relative overflow-hidden z-10 transition-colors duration-500">
          <div className="text-fluid-stat-sm font-bold text-slate-500 mb-1 sm:mb-1.5 relative z-10">{item.label}</div>
          <div className={`text-fluid-stat font-bold font-mono relative z-10 ${item.color} transition-colors duration-500`}>
              <AnimatedNumber value={item.val} formatter={item.isPercent ? formatPercent : formatMoney} />
          </div>
          {idx === 3 && <div className="absolute -right-2 -bottom-2 text-slate-100 dark:text-slate-700/50 transform-gpu"><Award size={90} className="w-[60px] h-[60px] sm:w-[80px] sm:h-[80px] xl:w-[100px] xl:h-[100px] transform rotate-12"/></div>}
        </div>
      ))}
    </div>
  );
});

const RankingPanels = React.memo(({ stats, fmt }) => {
  const panels = [
    { key: 'xirr', title: '按年化(XIRR)排序榜单', data: stats.rankedByXirr, valKey: 'xirr', isPercent: true },
    { key: 'profit', title: '按累计收益排序榜单', data: stats.rankedByProfit, valKey: 'profit', isPercent: false },
    { key: 'simple', title: '按简单收益率排序榜单', data: stats.rankedBySimpleReturn, valKey: 'simpleReturn', isPercent: true },
  ];
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 mt-6">
      {panels.map(p => (
        <div key={p.key} className="apple-card overflow-hidden transition-colors duration-500">
          <h3 className="text-base sm:text-lg font-bold p-4 sm:p-5 border-b dark:border-slate-700 flex items-center bg-slate-50 dark:bg-slate-900/50">
            <Award className="mr-2 text-yellow-500"/> {p.title}
          </h3>
          <div className="divide-y dark:divide-slate-700 max-h-[400px] overflow-y-auto custom-scrollbar p-1">
            {p.data.length === 0 ? <div className="p-6 text-center text-slate-400 text-sm">暂无数据</div> : null}
            {p.data.map((f, i) => (
              <div key={p.key + f.id} className="flex justify-between items-center p-3 sm:p-4 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors rounded-[0.875rem] mx-1">
                <span className="font-medium truncate flex items-center pr-2 text-sm sm:text-base">
                  <span className={`w-6 h-6 sm:w-7 sm:h-7 shrink-0 rounded-full text-white text-xs sm:text-sm flex items-center justify-center mr-3 sm:mr-4 transition-transform hover:scale-110 ${i===0?'bg-gradient-to-br from-yellow-400 to-yellow-600 shadow-md':i===1?'bg-gradient-to-br from-slate-300 to-slate-500 shadow-sm':i===2?'bg-gradient-to-br from-amber-600 to-amber-800 shadow-sm':'bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-300'}`}>{i+1}</span>
                  <span className="truncate" title={f.name}>{f.name}</span>
                </span>
                <span className={`font-mono font-bold shrink-0 text-base sm:text-lg tabular-nums ${f[p.valKey]>=0?'text-red-500':'text-green-500'}`}>{p.isPercent ? fmt.percent(f[p.valKey]) : fmt.money(f[p.valKey])}</span>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
});

// 提取移除函数（核打击版：绝对防止移动端放大镜图层穿透）
const removeGlobalSplash = () => {
  const splash = document.getElementById('global-splash');
  if (splash) {
    // 1. 瞬间将其踢出 Z 轴的最底层，并剥夺触摸权限
    splash.style.zIndex = '-99999';
    splash.style.pointerEvents = 'none';
    
    // 2. 瞬间破坏它的物理几何尺寸，让系统放大镜彻底失去抓取目标
    splash.style.width = '1px';
    splash.style.height = '1px';
    splash.style.overflow = 'hidden';
    
    // 3. 将其移出屏幕可视区域外
    splash.style.transform = 'translate(-9999px, -9999px)';
    splash.style.opacity = '0';
    
    // 4. 毫不留情地从 DOM 树拔除（缩短到 50ms）
    setTimeout(() => {
      if (splash.parentNode) {
        splash.parentNode.removeChild(splash);
      }
    }, 50);
  }
};

// 【新增】引入对话副驾驶组件
import { PortfolioChat } from './components/Chat/PortfolioChat';
// 静态复利推演卡片（React.memo 隔离，防止行情刷新触发烟花重渲染）
import { CompoundInterestCard } from './components/Dashboard/CompoundInterestCard';
// 行情卡片网格（tickDirs 状态内部隔离，防止行情涨跌动画触发 App 级重渲染）
import { MarketCardsGrid } from './components/Dashboard/MarketCardsGrid';
import { OvernightUSMarkets } from './components/Dashboard/OvernightUSMarkets';

// 刷新按钮：自管理 loading 状态（用内部 useState 替代全局 isFetchingMarket），
// 确保刷新请求不触发 App 级重渲染，仅按钮自身显示 spinner
const RefreshButton = React.memo(({ onClick }) => {
  const [loading, setLoading] = useState(false);
  const handleClick = async () => {
    if (loading) return;
    setLoading(true);
    try { await onClick(); } finally { setLoading(false); }
  };
  return (
    <button type="button" onClick={handleClick} disabled={loading} className="bg-blue-500 hover:bg-blue-600 text-white px-4 py-1.5 rounded-full flex items-center transition-all shadow-apple-sm font-medium active:scale-[0.97] disabled:opacity-50 group">
      <RefreshCw size={14} className={`mr-1.5 transition-transform duration-500 group-hover:rotate-180 ${loading ? 'animate-spin' : ''}`} /> 刷新
    </button>
  );
});
RefreshButton.displayName = 'RefreshButton';

export default function App() {
  const[user, setUser] = useState(null); 
  const[authLoading, setAuthLoading] = useState(true);
  const [dbError, setDbError] = useState('');
  const[isDbConnected, setIsDbConnected] = useState(false);

  // ── Hooks: extracted state management ──
  const { settings, setSettings, settingsReady, theme, setTheme, toggleTheme, showAmounts, togglePrivacy, handleSaveSettings, fmt } = useThemeSettings(user);
  const { getReport, saveReport } = useAnalysisReports(user);
  const archivePreviewBundleRef = useRef(null);
  const { marketData, marketError, isAutoRefresh, setIsAutoRefresh, manualFetch, manualFetchCount, activeProxyIndex } = useMarketPolling(user, settings, settingsReady);
  const { funds, fundNavs, setFundNavs, fetchingNavCodes, setFetchingNavCodes, handleDeleteFund, deleteConfirm, setDeleteConfirm, confirmDeleteFund } = useFirestoreFunds(user);
  const { todos, handleAddTodo, handleUpdateTodo, handleDeleteTodo, handleToggleTodo } = useTodoManager(user);

  // [funds state now managed by useFirestoreFunds hook]
  // [todos state now managed by useTodoManager hook]
  // [todos Firestore listener now managed by useTodoManager hook]

  // [handleAddTodo/handleToggleTodo/handleDeleteTodo/handleUpdateTodo now provided by useTodoManager hook]
  // [settings state now managed by useThemeSettings hook]
  // [theme state now managed by useThemeSettings hook]

  // ==========================================
  // 🌟 新增：全局法定节假日初始化引擎
  // ==========================================
  useEffect(() => {
    const initHolidayData = async () => {
      const targetYear = new Date().getFullYear();
      const cacheKey = `HOLIDAY_CN_${targetYear}`;
      const cached = localStorage.getItem(cacheKey);

      if (!cached) {
        try {
          const res = await fetch(`https://cdn.jsdelivr.net/gh/NateScarlet/holiday-cn@master/${targetYear}.json`);
          if (res.ok) {
            const data = await res.json();
            localStorage.setItem(cacheKey, JSON.stringify(data.days || []));
          }
        } catch (e) {
          console.warn("前端日历同步失败", e);
        }
      }
    };
    initHolidayData();
  }, []);
  
  // [marketData now managed by useMarketPolling hook]
  // [marketError now managed by useMarketPolling hook]
  // [activeProxyIndex now managed by useMarketPolling hook]

  // marketError 兜底：fetchMarketService 内部通过 setMarketError 更新，
  // 此处仅保留手动 catch 块中的 setMarketError 调用

  const isFetchingRef = useRef(false);
  // [settingsReady now managed by useThemeSettings hook]
  // [isAutoRefresh now managed by useMarketPolling hook]
  // [isFetchingRef kept once above]

  const[editingFundId, setEditingFundId] = useState(null);
  const [editingFundOpenRequest, setEditingFundOpenRequest] = useState(0);
  const[isProxyModalOpen, setProxyModalOpen] = useState(false);
  const [proxyModalOpenRequest, setProxyModalOpenRequest] = useState(0);
  const [modalTriggerRect, setModalTriggerRect] = useState(null);
  // [deleteConfirm now managed by useFirestoreFunds hook]
  const[isPortfolioModalOpen, setPortfolioModalOpen] = useState(false);
  const [portfolioModalOpenRequest, setPortfolioModalOpenRequest] = useState(0);
  const [isArchiveModalOpen, setArchiveModalOpen] = useState(false);
  const [archiveModalOpenRequest, setArchiveModalOpenRequest] = useState(0);
  const [archiveTriggerRect, setArchiveTriggerRect] = useState(null);
  const [archiveAnimationReady, setArchiveAnimationReady] = useState(false);
  const [archiveState, setArchiveState] = useState(() => ({
    dayKey: getArchiveDayKey(),
    selectedDayKey: getArchiveDayKey(),
    days: [],
    records: [],
    versions: [],
    previewRecords: [],
    archiveViewMode: 'history',
    archiveLoadRequest: 0,
    manifest: null,
    previewManifest: null,
    loading: false,
    refreshing: false,
    fetching: false,
    saving: false,
    exporting: false,
    error: '',
    notice: '',
    captureAllowed: !isHolidayToday(new Date()),
  }));
  const dismissArchiveNotice = useCallback((expectedNotice) => {
    setArchiveState(prev => prev.notice === expectedNotice ? { ...prev, notice: '' } : prev);
  }, []);
  useAutoDismissNotice(archiveState.notice, dismissArchiveNotice);
  const [isArchiveTrendOpen, setArchiveTrendOpen] = useState(false);
  const [archiveTrendOpenRequest, setArchiveTrendOpenRequest] = useState(0);
  const [archiveTrendTriggerRect, setArchiveTrendTriggerRect] = useState(null);
  const [archiveTrendState, setArchiveTrendState] = useState(() => ({
    entries: [],
    days: [],
    dataset: TREND_DATASET_OPTIONS[0].key,
    selectedCode: '',
    loading: false,
    error: '',
  }));
  const archiveTrendLoadIdRef = useRef(0);
  const archiveDraftStoreRef = useRef(null);
  if (!archiveDraftStoreRef.current) archiveDraftStoreRef.current = createIndexedDbDraftStore();
  // [dbError/isDbConnected now declared above via hook block]
  const [sortConfig, setSortConfig] = useState({ key: null, direction: 'asc' }); 
  const[fundTab, setFundTab] = useState('active'); 
  
  // [fundNavs now managed by useFirestoreFunds hook]
  // [fetchingNavCodes now managed by useFirestoreFunds hook]
  
  const[fundProfiles, setFundProfiles] = useState({});
  const[viewingProfileCode, setViewingProfileCode] = useState(null);
  const [profileOpenRequest, setProfileOpenRequest] = useState(0);
  const [deleteModalOpenRequest, setDeleteModalOpenRequest] = useState(0);

  // [showAmounts/togglePrivacy/fmt now managed by useThemeSettings hook]
  // [togglePrivacy now in useThemeSettings]
  // [fmt now managed by useThemeSettings hook]

  const targetAmountTimeoutRef = useRef(null);
  const targetDateTimeoutRef = useRef(null);
  const targetRateTimeoutRef = useRef(null);


  // [theme useEffect now managed by useThemeSettings hook]
  // ==========================================
  // 【核心修复区 3】处理前端 DOM 开屏动画 (跟随 authLoading)
  // ==========================================
  useEffect(() => {
    const ultimateFallbackTimer = setTimeout(() => {
      removeGlobalSplash();
    }, 5000);

    if (!authLoading) {
      const MIN_SPLASH_TIME = 600; 
      const timeElapsed = window.__splashStartTime ? (Date.now() - window.__splashStartTime) : 0;
      const delay = Math.max(0, MIN_SPLASH_TIME - timeElapsed);

      setTimeout(() => {
        removeGlobalSplash();
        clearTimeout(ultimateFallbackTimer);
      }, delay);
    }

    return () => clearTimeout(ultimateFallbackTimer);
  }, [authLoading]);

  const handleSyncToWorker = async () => {
    if (!settings.cfWorkerUrl || !settings.cfWorkerSecret) {
      toast('请先在设置中配置 Worker URL 和同步密码', 'error');
      return;
    }
    try {
      const res = await fetch(`${settings.cfWorkerUrl}/api/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          syncSecret: settings.cfWorkerSecret,
          userId: user.uid,
          appId,
          funds: funds,
          settings: settings,
          // 🌟 核心升级：把前端算好的绝对精确的统计数据和真实 XIRR 一起发给云大脑！
          portfolioStats: portfolioStats 
        })
      });
        
      if (res.ok) {
        toast('成功同步到云端大脑！\n您的私人 AI 基金经理已拿到最新账本，将在每个交易日晚上 22:00 准时为您发送巡检报告。', 'success');
      } else {
        toast('同步失败: 密钥错误或网络异常 (' + await res.text() + ')', 'error');
      }
    } catch (e) {
      toast('同步异常: ' + e.message, 'error');
    }
  };

  const handleSignOut = useCallback(() => {
    if (auth) {
      signOut(auth).then(() => {
        setFunds([]); setMarketData([]); setFundNavs({});
      });
    }
  },[]);

  const handleAutoLogout = useCallback(() => {
    debugLog('长时间未操作，自动登出。');
    handleSignOut();
  }, [handleSignOut]);

  useAutoLogout({
    user,
    settingsReady,
    timeoutMinutes: settings.autoLogoutMinutes,
    onLogout: handleAutoLogout,
  });

  useEffect(() => {
    const fallbackTimer = setTimeout(() => {
      console.warn("Firebase 认证状态检测超时，强制解除开屏状态");
      setAuthLoading(false); 
    }, 5000);

    if (!auth) {
      clearTimeout(fallbackTimer);
      setAuthLoading(false);
      return;
    }
    
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      clearTimeout(fallbackTimer);
      setUser(currentUser);
      if (!currentUser) setDbError('');
      setAuthLoading(false); 
    }, (error) => {
      console.error("Auth State 监听错误:", error);
      clearTimeout(fallbackTimer);
      setAuthLoading(false);
    });
    
    return () => {
      clearTimeout(fallbackTimer);
      if (unsubscribe) unsubscribe();
    };
  },[]); 

  // [funds/settings Firestore listeners now managed by hooks]

  // 当用户认证成功时标记数据库已连接（Firestore onSnapshot 监听器已随 hooks 启动）
  useEffect(() => {
    if (user && db) {
      setIsDbConnected(true);
    } else {
      setIsDbConnected(false);
    }
  }, [user]);

  const fetchDanjuanProfile = async (code) => {
      if (!code) return null;
      const targetUrl = `https://danjuanfunds.com/djapi/fund/${code}`;
      let fetchUrl = '';
      if (settings.proxyMode === 'custom' && settings.customProxyUrl) {
          fetchUrl = settings.customProxyUrl.includes('{{url}}') 
              ? settings.customProxyUrl.replace('{{url}}', encodeURIComponent(targetUrl)) 
              : settings.customProxyUrl + targetUrl;
      } else {
          fetchUrl = `https://api.allorigins.win/get?url=${encodeURIComponent(targetUrl)}`;
      }

      try {
          const res = await fetch(fetchUrl);
          if (settings.proxyMode === 'custom') {
              const data = await res.json();
              return data?.data || null;
          } else {
              const data = await res.json();
              const parsed = JSON.parse(data.contents);
              return parsed?.data || null;
          }
      } catch (e) {
          console.warn(`拉取基金深度配置失败 (${code}):`, e);
          return null;
      }
  };

  useEffect(() => {
     const fetchAllProfiles = async () => {
         const codes =[...new Set(funds.filter(f => f.fundCode && f.mode === 'auto' && !f.isArchived).map(f => f.fundCode))];
         const newProfiles = { ...fundProfiles };
         let changed = false;
         for (const code of codes) {
             if (!newProfiles[code]) {
                 const profile = await fetchDanjuanProfile(code);
                 if (profile) { 
                    newProfiles[code] = profile; 
                    changed = true; 
                 }
             }
         }
         if (changed) setFundProfiles(newProfiles);
     };
     if (funds.length > 0) fetchAllProfiles();
  },[funds, settings.proxyMode, settings.customProxyUrl]); 

  const handleViewProfile = async (code) => {
      if (!code) return;
      setProfileOpenRequest(request => request + 1);
      setViewingProfileCode(code);
      if (!fundProfiles[code]) {
          const data = await fetchDanjuanProfile(code);
          if (data) setFundProfiles(prev => ({ ...prev,[code]: data }));
      }
  };

  const fetchFundNavManually = async (codeToFetch = null) => {
    return fetchFundNavService({
      codeToFetch, funds, fundNavs, settings,
      setFundNavs, setFetchingNavCodes,
    });
  };

  useEffect(() => {
     if (!user || funds.length === 0) return;
     fetchFundNavManually();
  },[user, funds, settings.proxyMode, settings.customProxyUrl, settings.navDataSource]);

  // [fetchMarketAPI now provided by useMarketPolling hook]

  // [manualFetch/manualFetchCount/auto-refresh useEffect now provided by useMarketPolling hook]

  const handleCloseEditor = () => {
    setEditingFundId(null);
  };

  const handleOpenEditor = (fundId) => {
    setEditingFundOpenRequest(request => request + 1);
    setEditingFundId(fundId);
  };

  const handleRequestDeleteFund = (fundId) => {
    setDeleteModalOpenRequest(request => request + 1);
    handleDeleteFund(fundId);
  };

  const handleSaveFund = async (fund) => {
    if (!user || !db) { toast('数据库未连接', 'error'); return; }
    const fundId = fund.id || Date.now().toString(); 
    const fundRef = doc(db, 'artifacts', appId, 'users', user.uid, 'funds', fundId);
    
    // 归档前的市值：auto 用净值×份额，manual 用录入值
    const preArchiveValue = fund.mode === 'auto'
      ? (Number(fund.shares) || 0) * (fundNavs[fund.fundCode]?.nav || fund.lastNav || 0)
      : evaluateExpression(fund.currentValueRaw) || 0;

    let finalCurrentValue = 0;
    if (fund.isArchived) {
       finalCurrentValue = 0;
    } else {
       finalCurrentValue = preArchiveValue;
    }

    const payload = {
      name: fund.name || '未命名基金',
      transactions: fund.transactions ||[],
      currentValueRaw: fund.currentValueRaw || '0',
      currentValue: finalCurrentValue,
      exitValue: fund.isArchived ? (fund.exitValue || preArchiveValue) : (fund.exitValue || 0),
      mode: fund.mode === 'auto' ? 'auto' : 'manual',
      fundCode: fund.fundCode || '',
      shares: fund.shares ? Number(fund.shares) : 0,
      isArchived: !!fund.isArchived,
      lastNav: fundNavs[fund.fundCode]?.nav || fund.lastNav || 0,
      lastNavDate: fundNavs[fund.fundCode]?.date || fund.lastNavDate || '',
      redemptionFees: fund.redemptionFees || {},
      assetAllocation: fund.assetAllocation || { stock: '', bond: '', cash: '', fund: '', other: '' },
      updatedAt: new Date().toISOString()
    };

    try {
       await setDoc(fundRef, payload, { merge: true });
    } catch (err) {
       console.error("保存失败", err);
       toast('保存失败，请检查Firebase数据库安全规则: ' + err.message, 'error');
    }
  };

  // [handleDeleteFund/confirmDeleteFund now provided by useFirestoreFunds hook]

  // [handleSaveSettings now provided by useThemeSettings hook with rollback]

  const handleTargetAmountChange = (e) => {
    const val = e.target.value;
    const numVal = val === '' ? '' : Number(val);
    setSettings(prev => ({...prev, targetAmount: numVal}));

    if (targetAmountTimeoutRef.current) clearTimeout(targetAmountTimeoutRef.current);
    targetAmountTimeoutRef.current = setTimeout(() => { handleSaveSettings({ targetAmount: numVal }); }, 800); 
  };

  const handleTargetAmountBlur = (e) => {
    const val = e.target.value;
    const numVal = val === '' ? '' : Number(val);
    if (targetAmountTimeoutRef.current) clearTimeout(targetAmountTimeoutRef.current);
    handleSaveSettings({ targetAmount: numVal }); 
  };

  const handleTargetDateChange = (val) => {
    setSettings(prev => ({...prev, targetDate: val}));
    if (targetDateTimeoutRef.current) clearTimeout(targetDateTimeoutRef.current);
    targetDateTimeoutRef.current = setTimeout(() => { handleSaveSettings({ targetDate: val }); }, 800);
  };

  const handleTargetDateBlur = (val) => {
    if (targetDateTimeoutRef.current) clearTimeout(targetDateTimeoutRef.current);
    handleSaveSettings({ targetDate: val });
  };

  const handleTargetRateChange = (e) => {
    const val = e.target.value;
    const numVal = val === '' ? '' : Number(val);
    setSettings(prev => ({...prev, targetAnnualRate: numVal}));

    if (targetRateTimeoutRef.current) clearTimeout(targetRateTimeoutRef.current);
    targetRateTimeoutRef.current = setTimeout(() => { handleSaveSettings({ targetAnnualRate: numVal }); }, 800); 
  };

  const idleFundsTimeoutRef = useRef(null);
  const handleIdleFundsChange = (e) => {
    const val = e.target.value;
    const numVal = val === '' ? '' : Number(val);
    setSettings(prev => ({...prev, idleFunds: numVal}));

    if (idleFundsTimeoutRef.current) clearTimeout(idleFundsTimeoutRef.current);
    idleFundsTimeoutRef.current = setTimeout(() => { handleSaveSettings({ idleFunds: numVal }); }, 800); 
  };
  const handleIdleFundsBlur = (e) => {
    const val = e.target.value;
    const numVal = val === '' ? '' : Number(val);
    if (idleFundsTimeoutRef.current) clearTimeout(idleFundsTimeoutRef.current);
    handleSaveSettings({ idleFunds: numVal }); 
  };

  const exportData = () => {
    const dataStr = JSON.stringify({ funds, settings }, null, 2);
    const dataUri = 'data:application/json;charset=utf-8,'+ encodeURIComponent(dataStr);
    const exportFileDefaultName = `fund-tracker-backup-${new Date().toISOString().split('T')[0]}.json`;
    const linkElement = document.createElement('a');
    linkElement.setAttribute('href', dataUri);
    linkElement.setAttribute('download', exportFileDefaultName);
    linkElement.click();
  };

  const { baseFundsData, portfolioStats } = useFundMetrics(funds, fundNavs, settings, fundProfiles);

  useEffect(() => {
    if (!isArchiveModalOpen || !archiveAnimationReady || !user || !db) return undefined;
    let active = true;
    setArchiveState(prev => ({ ...prev, loading: true, error: '' }));
    const unsubscribe = listenArchiveDays({
      db,
      appId,
      userId: user.uid,
      onData: (days) => {
        if (!active) return;
        const retrievalObservedDays = days.map(day => day.id || day.dayKey).filter(Boolean);
        const certificationProfiles = [
          ['market', '市场收盘行情', true], ['intraday', '1 分钟分时', true], ['breadth', '市场宽度', true],
          ['turnover', '成交额与 VR', true], ['mainFundFlow', '上证指数主力资金流（东方财富口径）', false], ['sectorFlow', '行业资金流', true], ['macro', '宏观数据', false],
        ].map(([profileId, label, critical]) => {
          const validObservedDays = days.filter(day => day.schemaVersion === 'data_archive.v2'
            && ['OFFICIAL_READY', 'OFFICIAL_DEGRADED'].includes(day.activeLifecycleStatus)
            && day.summary?.hasRawEvidence === true
            && (day.summary?.profileStatuses?.[profileId] || day.summary?.domainStatuses?.[profileId]) === 'READY')
            .map(day => day.id || day.dayKey);
          return {
            profileId,
            label,
            critical,
            status: validObservedDays.length > 0 || retrievalObservedDays.length > 0 ? 'OBSERVING' : 'CANDIDATE',
            validObservedDays,
            retrievalObservedDays,
            failureExerciseDays: [],
            versionKey: 'archive-adapter.v2:profile.v2:schema.v2:browser-proxy',
            adapterVersion: 'archive-adapter.v2',
            profileVersion: 'profile.v2',
            schemaVersion: 'data_archive.v2',
            runtimeRoute: 'browser-cors-proxy',
            requestParameters: { pipeline: 'archive-only', trigger: 'manual-after-close' },
            qualityGates: ['字段语义校验', '原始响应哈希', '正式版本回读校验'],
            failureSemantics: ['明确缺失', '明确降级', '禁止静默替代'],
            archiveSampling: profileId === 'intraday' ? '1分钟完整分时' : '完整归档维度',
            suggestedLlmSampling: profileId === 'intraday' ? '15分钟降采样' : '由 LLM 注入模块独立决定',
          };
        });
        setArchiveState(prev => ({ ...mergeArchiveDaysState(prev, days), certificationProfiles }));
      },
      onError: (error) => {
        if (!active) return;
        setArchiveState(prev => ({ ...prev, loading: false, refreshing: false, error: `实时读取归档失败：${error.message}` }));
      },
    });
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [archiveAnimationReady, isArchiveModalOpen, user]);

  const loadArchiveDayList = useCallback((selectedDayKey = getArchiveDayKey()) => {
    setArchiveState(prev => ({
      ...prev,
      selectedDayKey,
      records: [],
      versions: [],
      previewRecords: [],
      previewManifest: null,
      archiveViewMode: 'history',
      archiveLoadRequest: prev.archiveLoadRequest + 1,
      manifest: prev.days.find(day => (day.id || day.dayKey) === selectedDayKey) || null,
      loading: true,
      refreshing: false,
      error: '',
    }));
  }, []);

  useEffect(() => {
    if (!isArchiveModalOpen || !archiveAnimationReady || !user || !db || !archiveState.selectedDayKey) return undefined;
    let active = true;
    const selectedDayKey = archiveState.selectedDayKey;
    const unsubscribe = listenArchiveRecords({
      db,
      appId,
      userId: user.uid,
      dayKey: selectedDayKey,
      onData: (records) => {
        if (!active) return;
        const displayRecordCount = getArchiveDisplayRecordCount(records);
        setArchiveState(prev => ({
          ...prev,
          days: prev.days.map(day => (day.id || day.dayKey) === selectedDayKey
            ? { ...day, recordCount: displayRecordCount, displayRecordCount }
            : day),
          records,
          manifest: prev.days.find(day => (day.id || day.dayKey) === selectedDayKey)
            ? { ...prev.days.find(day => (day.id || day.dayKey) === selectedDayKey), recordCount: displayRecordCount, displayRecordCount }
            : prev.manifest,
          loading: false,
          refreshing: false,
          error: '',
        }));
      },
      onError: (error) => {
        if (!active) return;
        setArchiveState(prev => ({ ...prev, loading: false, refreshing: false, error: `实时读取归档记录失败：${error.message}` }));
      },
    });
    const unsubscribeVersions = listenArchiveVersions({
      db,
      appId,
      userId: user.uid,
      dayKey: selectedDayKey,
      onData: versions => active && setArchiveState(prev => ({ ...prev, versions })),
      onError: error => active && setArchiveState(prev => ({ ...prev, versionError: `版本轨迹读取失败：${error.message}` })),
    });
    return () => {
      active = false;
      unsubscribe?.();
      unsubscribeVersions?.();
    };
  }, [archiveAnimationReady, isArchiveModalOpen, user, archiveState.selectedDayKey, archiveState.archiveLoadRequest]);

  const buildCurrentArchiveRecords = useCallback(async () => {
    const capturedAt = new Date().toISOString();
    const dayKey = getArchiveDayKey(capturedAt);
    // 归档中心只有人工触发的当日市场时效数据，不接收行情轮询、净值刷新或组合状态。
    const currentRecords = [];

    let archiveSnapshot = null;
    try {
      archiveSnapshot = await fetchArchiveSnapshot(settings, { assets: ARCHIVE_MARKET_ASSETS, db, appId, userId: user?.uid });
      const archiveRecords = mapArchiveSnapshotToRecords({ dayKey, capturedAt, snapshot: archiveSnapshot });
      currentRecords.push(...archiveRecords);
    } catch {
      debugLog('归档量化快照获取失败', { code: ARCHIVE_SNAPSHOT_FETCH_MISSING_REASON });
      ARCHIVE_CURRENT_RECORD_KINDS.forEach(kind => {
        currentRecords.push(normalizeArchiveRecord({
          dayKey,
          kind,
          source: 'Fund Tracker Pro 手动市场数据采集',
          capturedAt,
          status: 'ERROR',
          data: null,
          missingReason: ARCHIVE_SNAPSHOT_FETCH_MISSING_REASON,
        }));
      });
    }

    const qualitySummary = evaluateArchiveRecords({ dayKey, records: currentRecords });
    const records = currentRecords.map((record) => {
      const domainId = record.domainId || record.meta?.domain;
      return {
        ...record,
        domainId,
        quality: {
          ...(record.quality || {}),
          status: qualitySummary.domainStatuses?.[domainId] || 'FAILED',
          fields: qualitySummary.fields.filter(item => item.domainId === domainId),
          issues: qualitySummary.issues.filter(item => item.domainId === domainId),
        },
      };
    });
    return {
      dayKey,
      capturedAt,
      archiveSnapshot,
      records: Array.from(new Map(records.map(record => [record.recordId, record])).values()),
      qualitySummary,
    };
  }, [settings, user]);

  const handleFetchArchive = useCallback(async () => {
    if (!user) {
      setArchiveState(prev => ({ ...prev, error: '用户尚未登录，无法获取当前归档上下文。' }));
      return;
    }
    if (isHolidayToday(new Date())) {
      setArchiveState(prev => ({ ...prev, error: '今天是非交易日，不生成正式收盘归档。历史缺失不会用周末数据补写。' }));
      toast('非交易日不执行收盘归档采集', 'info');
      return;
    }
    setArchiveState(prev => ({ ...prev, fetching: true, error: '', notice: '' }));
    try {
      let bundle = await buildCurrentArchiveRecords();
      const previousBundle = archivePreviewBundleRef.current?.dayKey === bundle.dayKey ? archivePreviewBundleRef.current : null;
      if (previousBundle?.records?.length) {
        const { records: mergedRecords, preservedCount } = mergeCaptureRetry({ previousRecords: previousBundle.records, nextRecords: bundle.records, retriedAt: bundle.capturedAt });
        bundle = { ...bundle, records: mergedRecords, qualitySummary: evaluateArchiveRecords({ dayKey: bundle.dayKey, records: mergedRecords }), preservedCount };
      }
      archivePreviewBundleRef.current = bundle;
      try {
        await saveArchiveDraft({ store: archiveDraftStoreRef.current, dayKey: bundle.dayKey, bundle });
      } catch (draftError) {
        debugLog('数据归档草稿保存不可用', draftError);
      }
      setArchiveState(prev => ({
        ...prev,
        dayKey: bundle.dayKey,
        selectedDayKey: bundle.dayKey,
        previewRecords: bundle.records,
        previewManifest: buildArchiveManifest(bundle),
        qualitySummary: bundle.qualitySummary,
        archiveViewMode: 'preview',
        fetching: false,
        error: '',
        notice: bundle.preservedCount
          ? `本轮重试完成；${bundle.preservedCount} 个此前成功的数据域因本次来源失败而保留，其余证据已更新。`
          : '已获取本轮预览数据；尚未写入云端数据库，请逐条查看后确认保存。',
      }));
      toast('本轮数据已获取，可人工复核', 'success');
    } catch (error) {
      archivePreviewBundleRef.current = null;
      setArchiveState(prev => ({ ...prev, fetching: false, error: `获取数据失败：${error.message}` }));
      toast('数据获取失败，请检查网络或数据源', 'error');
    }
  }, [buildCurrentArchiveRecords, user]);

  const handleSaveArchive = useCallback(async (options = {}) => {
    const bundle = archivePreviewBundleRef.current;
    if (!bundle || bundle.records.length === 0) {
      setArchiveState(prev => ({ ...prev, error: '请先点击“获取数据”，确认预览后再保存。' }));
      return;
    }
    if (!user || !db) {
      setArchiveState(prev => ({ ...prev, error: '云端数据库尚未连接，当前预览数据没有保存。' }));
      return;
    }
    setArchiveState(prev => ({ ...prev, saving: true, error: '', notice: '' }));
    try {
      const result = await saveOfficialArchive({
        store: createFirestoreArchiveStore(db),
        basePath: getUserArchiveBasePath(appId, user.uid),
        ...bundle,
        qualitySummary: bundle.qualitySummary,
        allowDegraded: options.allowDegraded === true,
        degradedReason: options.degradedReason || null,
      });
      try {
        await deleteArchiveDraft({ store: archiveDraftStoreRef.current, dayKey: bundle.dayKey });
      } catch (draftError) {
        debugLog('正式版本已发布，但本地草稿清理不可用', draftError);
      }
      archivePreviewBundleRef.current = null;
      setArchiveState(prev => ({
        ...prev,
        dayKey: bundle.dayKey,
        selectedDayKey: bundle.dayKey,
        records: bundle.records,
        previewRecords: [],
        manifest: { ...result.manifest, lifecycleStatus: result.lifecycleStatus },
        previewManifest: null,
        archiveViewMode: 'history',
        saving: false,
        error: '',
        notice: '已确认保存本轮归档数据；缺失和降级状态已按原样保留。',
      }));
      toast('本轮数据已归档到云端数据库', 'success');
    } catch (error) {
      setArchiveState(prev => ({ ...prev, saving: false, error: `保存归档失败：${error.message}` }));
      toast('数据归档失败，请检查云端数据库权限或网络', 'error');
    }
  }, [user]);

  const handleSaveDegradedArchive = useCallback((degradedReason) => handleSaveArchive({
    allowDegraded: true,
    degradedReason,
  }), [handleSaveArchive]);

  const handleDiscardArchiveDraft = useCallback(async () => {
    const dayKey = archivePreviewBundleRef.current?.dayKey || archiveState.dayKey || getArchiveDayKey();
    try {
      await deleteArchiveDraft({ store: archiveDraftStoreRef.current, dayKey });
      archivePreviewBundleRef.current = null;
      setArchiveState(prev => ({ ...prev, previewRecords: [], previewManifest: null, qualitySummary: null, archiveViewMode: 'history', notice: '本地采集草稿已删除；云端正式版本未受影响。', error: '' }));
    } catch (error) {
      setArchiveState(prev => ({ ...prev, error: `本地草稿删除失败：${error.message}` }));
    }
  }, [archiveState.dayKey]);

  const handleVoidArchiveVersion = useCallback(async ({ dayKey, versionId, reason }) => {
    if (!user || !db) return;
    setArchiveState(prev => ({ ...prev, voiding: true, error: '', notice: '' }));
    try {
      await voidOfficialVersion({ store: createFirestoreArchiveStore(db), basePath: getUserArchiveBasePath(appId, user.uid), dayKey, versionId, reason });
      setArchiveState(prev => ({ ...prev, voiding: false, notice: `版本 ${versionId} 已作废，原始证据仍完整保留。` }));
      toast('正式版本已作废，未删除任何证据', 'success');
    } catch (error) {
      setArchiveState(prev => ({ ...prev, voiding: false, error: `版本作废失败：${error.message}` }));
    }
  }, [user]);

  const handleCreatePromotionContract = useCallback((profile) => {
    const contract = buildPromotionContract(profile, {
      suggestedLlmSampling: profile.suggestedLlmSampling,
      differencesFromArchive: profile.profileId === 'intraday'
        ? ['归档保存 1 分钟完整分时；LLM 建议使用 15 分钟降采样', '两套系统分别实现接口调用、错误处理和缓存']
        : ['LLM 注入模块必须独立实现并重新验证请求参数', '不得直接读取或搬运归档正式数据'],
    });
    const url = URL.createObjectURL(new Blob([`\uFEFF${JSON.stringify(contract, null, 2)}`], { type: 'application/json;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `llm-acquisition-candidate-${profile.profileId}.json`;
    link.click();
    URL.revokeObjectURL(url);
    setArchiveState(prev => ({ ...prev, notice: `已生成“${profile.label}”独立技术合同；未修改 LLM 注入代码。` }));
  }, []);

  const handleArchiveAnimationComplete = useCallback(() => {
    setArchiveAnimationReady(true);
  }, []);

  const handleArchiveCloseStart = useCallback(() => {
    setArchiveAnimationReady(false);
  }, []);

  const handleCloseArchive = useCallback(() => {
    setArchiveAnimationReady(false);
    setArchiveModalOpen(false);
  }, []);

  const handleOpenArchive = useCallback((event) => {
    setArchiveTriggerRect(event.currentTarget.getBoundingClientRect());
    setArchiveAnimationReady(false);
    setArchiveModalOpenRequest(request => request + 1);
    setArchiveModalOpen(true);
    setArchiveState(prev => ({ ...prev, captureAllowed: !isHolidayToday(new Date()) }));
    void loadArchiveDayList(getArchiveDayKey());
    void loadArchiveDraft({ store: archiveDraftStoreRef.current, dayKey: getArchiveDayKey() }).then((draft) => {
      if (!draft?.bundle || archivePreviewBundleRef.current) return;
      archivePreviewBundleRef.current = draft.bundle;
      setArchiveState(prev => ({
        ...prev,
        dayKey: draft.bundle.dayKey,
        selectedDayKey: draft.bundle.dayKey,
        previewRecords: draft.bundle.records || [],
        previewManifest: buildArchiveManifest(draft.bundle),
        qualitySummary: draft.bundle.qualitySummary,
        archiveViewMode: 'preview',
        notice: '已恢复 24 小时内的本地采集草稿，请复核后保存。',
      }));
    }).catch(error => debugLog('数据归档草稿恢复不可用', error));
  }, [loadArchiveDayList]);

  const loadArchiveTrend = useCallback(async (dataset = TREND_DATASET_OPTIONS[0].key) => {
    const loadId = archiveTrendLoadIdRef.current + 1;
    archiveTrendLoadIdRef.current = loadId;
    if (!user || !db) {
      setArchiveTrendState(prev => ({ ...prev, dataset, loading: false, error: '用户尚未登录或云端数据库尚未连接，无法读取历史研究数据。' }));
      return;
    }
    setArchiveTrendState(prev => ({ ...prev, dataset, loading: true, error: '' }));
    try {
      const result = await loadArchiveTrendEntries({ db, appId, userId: user.uid, limitCount: 60 });
      if (archiveTrendLoadIdRef.current !== loadId) return;
      setArchiveTrendState(prev => ({ ...prev, dataset, days: result.days || [], entries: result.entries || [], loading: false, error: '' }));
    } catch (error) {
      if (archiveTrendLoadIdRef.current !== loadId) return;
      setArchiveTrendState(prev => ({ ...prev, dataset, loading: false, error: `历史研究数据读取失败：${error.message}` }));
    }
  }, [user]);

  const handleOpenArchiveTrend = useCallback((event, dataset = TREND_DATASET_OPTIONS[0].key) => {
    const rect = event?.currentTarget?.getBoundingClientRect?.();
    if (rect) setArchiveTrendTriggerRect(rect);
    setArchiveTrendOpenRequest(request => request + 1);
    setArchiveTrendOpen(true);
    void loadArchiveTrend(dataset);
  }, [loadArchiveTrend]);

  const handleCloseArchiveTrend = useCallback(() => {
    setArchiveTrendOpen(false);
  }, []);

  const handleExportArchive = useCallback(async () => {
    const dayKey = archiveState.selectedDayKey || archiveState.dayKey || getArchiveDayKey();
    const records = archiveState.archiveViewMode === 'preview'
      ? (archiveState.previewRecords || [])
      : (archiveState.records || []);
    if (records.length === 0) {
      toast('当前归档日没有可导出的记录', 'info');
      return;
    }
    setArchiveState(prev => ({ ...prev, exporting: true }));
    try {
      const manifest = archiveState.archiveViewMode === 'preview' ? archiveState.previewManifest : archiveState.manifest;
      const bundle = { dayKey, records, manifest: manifest || {}, storageMetrics: manifest?.storageMetrics || {} };
      const downloadText = (content, filename, type) => {
        const url = URL.createObjectURL(new Blob([content], { type }));
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        link.click();
        URL.revokeObjectURL(url);
      };
      await writeEvidenceWorkbook(bundle, `fund-tracker-data-archive-${dayKey}.xlsx`);
      downloadText(`\uFEFF${JSON.stringify(buildJsonEvidencePack(bundle), null, 2)}`, `fund-tracker-data-archive-${dayKey}.json`, 'application/json;charset=utf-8');
      downloadText(`\uFEFF${buildMarkdownSummary(bundle)}`, `fund-tracker-data-archive-${dayKey}.md`, 'text/markdown;charset=utf-8');
      buildRawPayloadFiles(bundle).forEach(file => downloadText(file.content, file.filename, 'application/json;charset=utf-8'));
      setArchiveState(prev => ({ ...prev, exporting: false, notice: `已导出 JSON 证据包、XLSX 工作簿和 Markdown 摘要，共 ${records.length} 条记录。` }));
    } catch (error) {
      setArchiveState(prev => ({ ...prev, exporting: false, error: `文件导出失败：${error.message}` }));
    }
  }, [archiveState.archiveViewMode, archiveState.dayKey, archiveState.manifest, archiveState.previewManifest, archiveState.previewRecords, archiveState.records, archiveState.selectedDayKey]);

  const sortedFunds = useMemo(() => {
    if (!portfolioStats.computedFundsWithMetrics) return[];
    let list = portfolioStats.computedFundsWithMetrics.filter(f => fundTab === 'active' ? !f.isArchived : f.isArchived);
    
    if (sortConfig.key !== null) {
      list.sort((a, b) => {
        if (a[sortConfig.key] < b[sortConfig.key]) {
          return sortConfig.direction === 'asc' ? -1 : 1;
        }
        if (a[sortConfig.key] > b[sortConfig.key]) {
          return sortConfig.direction === 'asc' ? 1 : -1;
        }
        return 0;
      });
    }
    return list;
  },[portfolioStats.computedFundsWithMetrics, sortConfig, fundTab]);

  const requestSort = (key) => {
    let direction = 'desc';
    if (sortConfig.key === key && sortConfig.direction === 'desc') {
      direction = 'asc';
    } else if (sortConfig.key === key && sortConfig.direction === 'asc') {
      setSortConfig({ key: null, direction: 'asc' });
      return;
    }
    setSortConfig({ key, direction });
  };

  const getSortIcon = (columnName) => {
    if (sortConfig.key !== columnName) {
      return <ArrowUpDown size={14} className="ml-1 opacity-20 group-hover:opacity-60 transition-opacity inline-block" />;
    }
    if (sortConfig.direction === 'asc') {
      return <ArrowUp size={14} className="ml-1 text-blue-500 inline-block transition-transform duration-300" />;
    }
    return <ArrowDown size={14} className="ml-1 text-blue-500 inline-block transition-transform duration-300" />;
  };

  const editingFundData = useMemo(() => {
    if (editingFundId === 'new') {
      return { name: '', transactions:[{ id: Date.now().toString(), date: new Date().toISOString().split('T')[0], amountRaw: '', type: 'buy' }], currentValueRaw: '', mode: 'manual', fundCode: '', shares: '', isArchived: false };
    }
    if (editingFundId) {
      return funds.find(f => f.id === editingFundId) || null;
    }
    return null;
  },[editingFundId, funds]);

  return (
    <PrivacyModeContext.Provider value={{ showAmounts, togglePrivacy }}>
    <>
      <ToastContainer />
      {viewingProfileCode && (
        <FundProfileModal 
           fund={portfolioStats.computedFundsWithMetrics.find(f => f.fundCode === viewingProfileCode)} 
           profile={fundProfiles[viewingProfileCode]}
           marketData={marketData}
           settings={settings}
           cachedReport={getReport('fund', viewingProfileCode)}
           onSaveReport={saveReport}
           onClose={() => setViewingProfileCode(null)}
           triggerRect={modalTriggerRect}
           openRequest={profileOpenRequest}
        />
      )}

      {isPortfolioModalOpen && (
        <PortfolioAnalysisModal
           portfolioStats={portfolioStats}
           settings={settings}
           marketData={marketData}
           cachedReport={getReport('portfolio', 'portfolio')}
           onSaveReport={saveReport}
           fundProfiles={fundProfiles}
           onClose={() => setPortfolioModalOpen(false)}
           triggerRect={modalTriggerRect}
           openRequest={portfolioModalOpenRequest}
        />
      )}

      {!authLoading && !user && (
         <LoginScreen theme={theme} toggleTheme={toggleTheme} dbError={dbError} />
      )}

      {!authLoading && user && (
        <div className="min-h-screen text-slate-800 dark:text-slate-200 pb-10 relative animate-in fade-in duration-700 bg-slate-50 dark:bg-slate-900">
          
          <header className="apple-glass sticky top-0 z-30 transition-colors duration-500 safe-top">
            <div className="max-w-[1600px] mx-auto px-4 h-16 flex items-center justify-between">
              <div className="flex items-center space-x-2 group cursor-pointer">
                <Activity className="text-blue-500 dark:text-blue-400 transform transition-transform duration-500 group-hover:rotate-180" size={24} />
                <h1 className="text-2xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-blue-600 to-blue-500 hidden sm:block">
                  Fund Tracker Pro
                </h1>
              </div>

              <div className="flex items-center space-x-3 sm:space-x-4">
                <Tooltip content="将最新账本同步至云端 AI 巡检大脑">
                  <button type="button" onClick={handleSyncToWorker} className="flex items-center text-xs bg-blue-50 text-blue-600 hover:bg-blue-100 dark:bg-blue-900/30 dark:text-blue-400 dark:hover:bg-blue-800/50 px-3 py-1.5 rounded-full font-bold shadow-sm border border-blue-200/60 dark:border-blue-800/40 transition-all active:scale-[0.97]">
                    <Cloud className="w-4 h-4 mr-1.5" /> <span className="hidden sm:inline">上传至云大脑</span>
                  </button>
                </Tooltip>

                <Tooltip content="导出数据至本地 JSON">
                  <button type="button" onClick={exportData} className="p-2 rounded-full hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-500 transition-colors hidden sm:block active:scale-90">
                    <Download size={18} />
                  </button>
                </Tooltip>

                {dbError ? (
                  <div className="flex items-center space-x-1.5 text-xs bg-red-50 dark:bg-red-900/20 text-red-500 dark:text-red-400 px-3 py-1.5 rounded-full border border-red-200/60 dark:border-red-800/40 transition-all duration-300">
                    <CloudOff size={14} />
                    <span className="hidden sm:inline font-medium">数据库异常</span>
                  </div>
                ) : (
                  <div className="flex items-center space-x-1.5 text-xs bg-green-50 dark:bg-green-900/20 text-green-600 dark:text-green-400 px-3 py-1.5 rounded-full border border-green-200/60 dark:border-green-800/40 transition-all duration-500">
                    {isDbConnected ? (
                      <Fragment>
                        <div className="w-2 h-2 rounded-full bg-green-500 shadow-[0_0_8px_rgba(34,197,94,0.6)]"></div>
                        <span className="hidden sm:inline font-medium">云端已同步</span>
                      </Fragment>
                    ) : (
                      <Fragment>
                        <RefreshCw size={12} />
                        <span className="hidden sm:inline font-medium">连接中</span>
                      </Fragment>
                    )}
                  </div>
                )}

                <button type="button" onClick={toggleTheme} className="p-2 rounded-full hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors active:scale-90">
                  {theme === 'dark' ? <Sun size={20} className="text-yellow-400"/> : <Moon size={20}/>}
                </button>
                <PrivacyEyeButton />
                <div className="flex items-center bg-slate-100 dark:bg-slate-700 rounded-full pr-1 pl-3 py-1 transition-colors shadow-sm">
                  <span className="text-xs text-slate-600 dark:text-slate-300 mr-2 sm:mr-3 truncate max-w-[80px] sm:max-w-xs">{user.email || 'Admin'}</span>
                  <button type="button" onClick={handleSignOut} className="flex items-center text-xs bg-white dark:bg-slate-600 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-900/50 dark:hover:text-red-400 transition-colors rounded-full px-2 py-1 font-medium shadow-sm border border-slate-200 dark:border-slate-600 active:scale-[0.97]">
                    <LogOut size={12} className="sm:mr-1" /> <span className="hidden sm:inline">退出</span>
                  </button>
                </div>
              </div>
            </div>
          </header>

          <main className="max-w-[1600px] mx-auto px-4 py-6 sm:py-8 space-y-6">
            
            <section className="apple-card p-4 sm:p-5 relative overflow-hidden transition-colors duration-500">
              <div className="flex flex-col xl:flex-row justify-between items-start xl:items-center mb-5 gap-3">
                <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                  <h2 className="font-extrabold flex items-center text-xl sm:text-3xl xl:text-4xl tracking-wide text-slate-800 dark:text-white">
                    <Activity className="mr-2 text-blue-500 w-[24px] h-[24px] sm:w-[32px] sm:h-[32px] xl:w-[40px] xl:h-[40px]" /> 实时行情监控
                  </h2>
                  <div className="hidden sm:block w-px h-6 bg-slate-300 dark:bg-slate-600 mx-2"></div>
                  <MarketTimeIndicator />
                </div>
                
                <div className="flex flex-wrap items-center gap-2.5 text-sm w-full xl:w-auto">
                  <Tooltip content="保存行情、量化快照和数据可达性" className="h-[33.47px] items-center">
                    <button type="button" onClick={handleOpenArchive} aria-label="打开数据归档中心" className="inline-flex h-[33.47px] min-h-[33.47px] items-center gap-1.5 rounded-full border border-blue-200/70 bg-blue-50 px-3 py-1.5 font-semibold text-blue-700 shadow-sm transition-all hover:bg-blue-100 active:scale-[0.97] dark:border-blue-800/50 dark:bg-blue-900/20 dark:text-blue-300 dark:hover:bg-blue-900/40">
                      <Database size={15} /> <span className="hidden sm:inline">数据归档</span>
                    </button>
                  </Tooltip>
                  <div className="flex flex-wrap items-center gap-2.5 text-sm">
                  <button type="button" onClick={(e) => { setModalTriggerRect(e.currentTarget.getBoundingClientRect()); setProxyModalOpenRequest(request => request + 1); setProxyModalOpen(true); }} className="text-slate-500 hover:text-blue-600 dark:text-slate-400 dark:hover:text-blue-400 flex items-center transition-colors bg-slate-50 hover:bg-slate-100 dark:bg-slate-900/50 dark:hover:bg-slate-800 px-3 py-1.5 rounded-full border border-slate-200 dark:border-slate-700 font-medium active:scale-[0.97]">
                    <Settings size={14} className="mr-1" /> 系统设置中心
                  </button>

                  <div className="hidden sm:block w-px h-4 bg-slate-300 dark:bg-slate-600 mx-1"></div>
                  
                  <button type="button" onClick={() => setIsAutoRefresh(!isAutoRefresh)} className={`px-3 py-1.5 rounded-full flex items-center transition-all duration-300 shadow-sm border font-medium active:scale-[0.97] ${isAutoRefresh ? 'bg-green-50 text-green-700 border-green-200 dark:bg-green-900/30 dark:text-green-400 dark:border-green-800 hover:bg-green-100 dark:hover:bg-green-900/50' : 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-700'}`}>
                    {isAutoRefresh ? <Pause size={14} className="mr-1.5" /> : <Play size={14} className="mr-1.5" />}
                    {isAutoRefresh ? '自动刷新: 开' : '自动刷新: 关'}
                  </button>

                  <RefreshButton onClick={manualFetch} />
                  </div>
                </div>
              </div>
              
              {marketError && <div className="text-amber-500 text-sm mb-4 flex items-center animate-in fade-in slide-in-from-top-2 duration-300"><AlertCircle size={14} className="mr-1"/>{marketError}</div>}
              
              <MarketCardsGrid marketData={marketData} />
              <div className="mt-3"><OvernightUSMarkets isAutoRefresh={isAutoRefresh} manualFetch={manualFetchCount} /></div>
            </section>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              
              <section className="lg:col-span-8 xl:col-span-9 space-y-6">
                
                <FundTable
                  sortedFunds={sortedFunds}
                  fundTab={fundTab}
                  setFundTab={setFundTab}
                  setEditingFundId={handleOpenEditor}
                  requestSort={requestSort}
                  getSortIcon={getSortIcon}
                  handleViewProfile={handleViewProfile}
                  handleDeleteFund={handleRequestDeleteFund}
                  fundProfiles={fundProfiles}
                  fundNavs={fundNavs}
                  fetchingNavCodes={fetchingNavCodes}
                  fetchFundNavManually={fetchFundNavManually}
                  onCaptureRect={setModalTriggerRect}
                />

                <PortfolioSummaryCards stats={portfolioStats} />

                <RankingPanels stats={portfolioStats} fmt={fmt} />

                {/* 🌟 新增：待办事项卡片 (它依然属于左侧大的 section 内部) */}
                <TodoListCard
                  todos={todos}
                  onAddTodo={handleAddTodo}
                  onToggleTodo={handleToggleTodo}
                  onDeleteTodo={handleDeleteTodo}
                  settings={settings}
                />

              </section> {/* 结束：左侧占宽度的 section */}

              {/* 开始：右侧占宽度的 section */}
              <section className="lg:col-span-4 xl:col-span-3 space-y-6">
                
                {/* 【新增入口】一键开启全盘资产体检 */}
                <button onClick={(e) => { setModalTriggerRect(e.currentTarget.getBoundingClientRect()); setPortfolioModalOpenRequest(request => request + 1); setPortfolioModalOpen(true); }} className="w-full py-4 bg-blue-500 hover:bg-blue-600 text-white rounded-full shadow-apple-md flex justify-center items-center font-bold text-base transition-all active:scale-[0.97] group">
                   <Sparkles className="mr-2 group-hover:rotate-12 transition-transform" size={20}/>
                   一键开启全盘资产 AI 深度体检
                </button>

                <div className="apple-card-hover p-5 sm:p-6 transition-colors duration-500">
                  <h3 className="text-base sm:text-lg font-bold mb-4 sm:mb-5 flex items-center"><PieChart className="mr-2 text-indigo-500"/> 大类资产配置图</h3>
                  <DonutChart data={portfolioStats.assetAllocationData} centerLabel="类别比重" />
                </div>

                <div className="apple-card-hover p-5 sm:p-6 transition-colors duration-500">
                  <h3 className="text-base sm:text-lg font-bold mb-4 sm:mb-5 flex items-center"><PieChart className="mr-2 text-blue-500"/> 单一持仓比重分布</h3>
                  <DonutChart data={portfolioStats.pieData} />
                </div>

                <div className="apple-card-hover p-5 sm:p-6 transition-colors duration-500">
                  <h3 className="text-base sm:text-lg font-bold mb-4 sm:mb-5 flex items-center"><PieChart className="mr-2 text-blue-500"/> 正向盈利贡献分布</h3>
                  <DonutChart 
                    data={portfolioStats.contributionPieData} 
                    valueFormatter={formatPercent} 
                    centerLabel="总正向贡献比" 
                  />
                </div>

                <div className="apple-card apple-section p-5 sm:p-6 relative overflow-hidden transition-colors duration-500">
                  <div className="absolute -right-10 -top-10 text-blue-50 dark:text-blue-900/10 transition-transform duration-1000 hover:scale-110 hover:rotate-12 transform-gpu"><Target size={160}/></div>
                  
                  <h3 className="text-base sm:text-lg font-bold mb-4 sm:mb-5 flex items-center relative z-10"><Target className="mr-2 text-blue-500"/> 财富目标与年化复盘</h3>
                  <div className="space-y-4 relative z-10">
                   <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {/* 【新增】空闲资金输入框 */}
                      <div className="sm:col-span-2 mb-1">
                        <label className="text-sm font-bold text-indigo-600 dark:text-indigo-400 mb-1 block flex items-center"><Sparkles size={14} className="mr-1"/> 当前子弹 (可用空闲资金)</label>
                        <input
                          type={showAmounts ? 'number' : 'password'}
                          value={settings.idleFunds === '' ? '' : settings.idleFunds}
                          onChange={handleIdleFundsChange}
                          onBlur={handleIdleFundsBlur}
                          placeholder={showAmounts ? '例如: 10000' : '****'}
                          readOnly={!showAmounts}
                          className="w-full px-3 py-2.5 text-sm border border-slate-200 dark:border-slate-700 rounded-[0.75rem] dark:bg-slate-900 focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500 focus:outline-none transition-all duration-300 shadow-sm font-mono text-indigo-700 dark:text-indigo-300 font-bold bg-indigo-50 dark:bg-indigo-900/20"
                        />
                      </div>
                      <div>
                        <label className="text-sm font-medium text-slate-700 dark:text-slate-300 mb-1 block">累计收益目标（元）</label>
                        <input
                          type={showAmounts ? 'number' : 'password'}
                          value={settings.targetAmount === '' ? '' : settings.targetAmount}
                          onChange={handleTargetAmountChange}
                          onBlur={handleTargetAmountBlur}
                          readOnly={!showAmounts}
                          className="w-full px-3 py-2.5 text-sm border border-slate-200 rounded-[0.75rem] dark:bg-slate-900 dark:border-slate-700 focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500 focus:outline-none transition-all duration-300"
                        />
                      </div>
                      <div>
                        <label className="text-sm font-medium text-slate-700 dark:text-slate-300 mb-1 block">预计达成日期</label>
                        <SmartInput
                          isDate={true}
                          value={settings.targetDate}
                          onChange={handleTargetDateChange}
                          className="w-full"
                        />
                      </div>
                      <div className="sm:col-span-2 mt-1">
                        <label className="text-sm font-medium text-slate-700 dark:text-slate-300 mb-1 block">基准年化收益率 (%)</label>
                        <input 
                           type="number" 
                           value={settings.targetAnnualRate} 
                           onChange={handleTargetRateChange} 
                           placeholder="例如: 5"
                           step="0.01"
                           className="w-full px-3 py-3.5 text-sm font-bold text-blue-600 dark:text-blue-400 bg-slate-50 border border-slate-200 rounded-[0.75rem] dark:bg-slate-900 dark:border-slate-700 focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500 focus:outline-none transition-all duration-300"
                        />
                      </div>
                    </div>

                    <div className="pt-5 sm:pt-6 border-t border-slate-100 dark:border-slate-700 space-y-3">
                      <div className="flex justify-between items-center text-sm">
                        <span className="text-slate-600 dark:text-slate-400">对比设定基准的超额收益 (Alpha):</span>
                        <span className={`font-mono font-bold tabular-nums text-base bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded shadow-inner ${portfolioStats.alpha >= 0 ? 'text-red-500' : 'text-green-500'}`}>
                          {portfolioStats.alpha >= 0 ? '+' : ''}{fmt.percent(portfolioStats.alpha)}
                        </span>
                      </div>
                      
                      <div className="w-full h-px bg-slate-100 dark:bg-slate-700 my-2"></div>
                      
                      <div className="flex justify-between text-sm">
                        <span className="text-slate-600 dark:text-slate-400">当前资产偏离基准轨迹:</span>
                        <span className={`font-mono font-bold tabular-nums ${portfolioStats.deviationAmount >= 0 ? 'text-red-500' : 'text-green-500'}`}>
                          {portfolioStats.deviationAmount >= 0 ? '+' : ''}{fmt.money(portfolioStats.deviationAmount)}
                        </span>
                      </div>
                      
                      <div className="flex justify-between text-sm"><span className="text-slate-500">距累计收益目标还差</span><span className="font-bold font-mono text-base"><AnimatedNumber value={portfolioStats.gap} /></span></div>
                      <div className="flex justify-between text-sm"><span className="text-slate-500">剩余倒数时间</span><span className="font-bold text-base">{portfolioStats.wealthGoal?.remainingDays != null ? (portfolioStats.wealthGoal.remainingDays > 0 ? `${portfolioStats.wealthGoal.remainingDays} 天 (${portfolioStats.wealthGoal.remainingMonthEquivalent.toFixed(1)} 个月)` : '已到期') : `${portfolioStats.monthsLeft} 个月`}</span></div>
                      <div className="w-full bg-slate-100 dark:bg-slate-700 h-2.5 rounded-full overflow-hidden mt-3 mb-1 shadow-inner">
                        <div className="bg-gradient-to-r from-blue-500 to-indigo-500 h-full rounded-full transition-all duration-1000 ease-out" style={{width: `${Math.max(0, Math.min(100, (portfolioStats.totalProfit / (portfolioStats.safeTargetAmount || 1)) * 100))}%`}}></div>
                      </div>

                      <div className="flex flex-col text-sm bg-blue-50 dark:bg-blue-900/20 p-4 sm:p-5 rounded-[0.875rem] mt-4 border border-blue-200/60 dark:border-blue-800/40 shadow-apple-sm hover:shadow-apple-md hover:-translate-y-0.5 transition-all duration-300">
                        <div className="flex justify-between items-center mb-1">
                          <span className="text-blue-700 dark:text-blue-300 font-medium">月均新增收益目标</span>
                          {portfolioStats.wealthGoal?.status === 'CURRENTLY_ACHIEVED' && (
                            <span className="text-[10px] bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400 font-bold px-2 py-0.5 rounded-full">提前达成</span>
                          )}
                          {portfolioStats.wealthGoal?.status === 'ACHIEVED' && (
                            <span className="text-[10px] bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400 font-bold px-2 py-0.5 rounded-full">已达成结算</span>
                          )}
                          {portfolioStats.wealthGoal?.status === 'OVERDUE' && (
                            <span className="text-[10px] bg-rose-100 text-rose-700 dark:bg-rose-950/40 dark:text-rose-400 font-bold px-2 py-0.5 rounded-full">已到期未达</span>
                          )}
                        </div>
                        {portfolioStats.requiredMonthly !== null ? (
                          <span className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-blue-600 dark:text-blue-400 break-all"><AnimatedNumber value={portfolioStats.requiredMonthly} /></span>
                        ) : (
                          <span className="text-sm font-bold font-mono text-slate-500 dark:text-slate-400">已到期（无月均目标）</span>
                        )}
                      </div>
                      
                      {portfolioStats.totalProfit < 0 && portfolioStats.daysToBreakEven !== null && (
                         <div className="bg-amber-50 dark:bg-amber-900/20 p-3 rounded-[0.875rem] border border-amber-200/60 dark:border-amber-800/40 mt-2 text-sm flex items-start animate-in fade-in zoom-in hover:shadow-md hover:-translate-y-0.5 transition-all duration-300">
                            <AlertCircle size={16} className="text-amber-500 mr-2 shrink-0 mt-0.5" />
                            <div>
                              按照 <span className="font-bold">{settings.targetAnnualRate}%</span> 的设定基准年化复利推演，要填平当前的亏损缺口，预计还需要 <span className="font-bold tabular-nums text-amber-600 dark:text-amber-400 text-base">{portfolioStats.daysToBreakEven}</span> 天。
                            </div>
                         </div>
                      )}
                      {portfolioStats.totalProfit >= 0 && (
                         <div className="bg-green-50 dark:bg-green-900/20 p-3 rounded-[0.875rem] border border-green-200/60 dark:border-green-800/40 mt-2 text-sm flex items-center animate-in fade-in zoom-in text-green-700 dark:text-green-400 hover:shadow-md hover:-translate-y-0.5 transition-all duration-300">
                            <CheckCircle2 size={16} className="mr-2 shrink-0" />
                            当前资产已处于整体盈利状态，无需推演回本周期。
                         </div>
                      )}
                    </div>
                  </div>
                </div>

                <CompoundInterestCard
                  projectedAssets={portfolioStats.projectedAssets}
                  overallXirr={portfolioStats.overallXirr}
                  fmt={fmt}
                />

              </section>
            </div>
          </main>

          {isArchiveModalOpen && (
            <DataArchiveModal
              archiveState={archiveState}
              onFetch={handleFetchArchive}
              onDiscardDraft={handleDiscardArchiveDraft}
              onSave={handleSaveArchive}
              onSaveDegraded={handleSaveDegradedArchive}
              onLoadDay={loadArchiveDayList}
              onExport={handleExportArchive}
              onOpenTrend={handleOpenArchiveTrend}
              onVoidVersion={handleVoidArchiveVersion}
              onCreatePromotionContract={handleCreatePromotionContract}
              onClose={handleCloseArchive}
              onCloseStart={handleArchiveCloseStart}
              onOpenComplete={handleArchiveAnimationComplete}
              triggerRect={archiveTriggerRect}
              speed={settings.animationSpeed || 1.0}
              openRequest={archiveModalOpenRequest}
            />
          )}

          {isArchiveTrendOpen && (
            <ArchiveTrendModal
              trendState={archiveTrendState}
              onDatasetChange={(dataset) => setArchiveTrendState(prev => ({ ...prev, dataset }))}
              onRefresh={() => loadArchiveTrend(archiveTrendState.dataset)}
              onClose={handleCloseArchiveTrend}
              triggerRect={archiveTrendTriggerRect}
              speed={settings.animationSpeed || 1.0}
              openRequest={archiveTrendOpenRequest}
            />
          )}

          {isProxyModalOpen && (
            <ProxySettingsModal
              settings={settings}
              onSave={(newSet) => handleSaveSettings(newSet)}
              onClose={() => setProxyModalOpen(false)}
              triggerRect={modalTriggerRect}
              openRequest={proxyModalOpenRequest}
            />
          )}

          {editingFundId && editingFundData && (
            <AnimatedModal
              onClose={() => setEditingFundId(null)}
              triggerRect={modalTriggerRect}
              speed={settings.animationSpeed || 1.0}
              openRequest={editingFundOpenRequest}
              className="bg-white dark:bg-slate-900 rounded-[1.25rem] shadow-apple-2xl w-full max-w-3xl overflow-hidden flex flex-col max-h-[90vh] sm:max-h-[85vh] border border-slate-200/60 dark:border-slate-700/40"
            >
              {(close) => (
                <>
                  <div className="flex justify-between items-center p-4 sm:p-6 border-b border-slate-200/60 dark:border-slate-700/40 bg-white/80 dark:bg-slate-900/80 backdrop-blur-glass shrink-0">
                    <h3 className="text-lg font-bold flex items-center text-slate-800 dark:text-white tracking-tight">
                      {editingFundId === 'new' ? <Plus className="mr-2 text-blue-500" size={20} /> : <Edit3 className="mr-2 text-blue-500" size={20} />}
                      <span className="truncate max-w-[200px] sm:max-w-md">{editingFundId === 'new' ? '新增基金记录' : '修改资产参数'}</span>
                    </h3>
                    <button type="button" onClick={close} className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 transition-colors hover:bg-slate-100 dark:hover:bg-slate-800 rounded-full p-1.5 active:scale-[0.92]"><X size={20} /></button>
                  </div>
                  <div className="p-0 sm:p-5 overflow-y-auto custom-scrollbar flex-grow bg-white dark:bg-slate-900">
                    <FundEditor fund={editingFundData} onSave={async (fund) => { await handleSaveFund(fund); close(); }} onCancel={close} fundNavs={fundNavs} fetchNavManually={fetchFundNavManually} />
                  </div>
                </>
              )}
            </AnimatedModal>
          )}
                     {/* 删除确认弹窗 */}
          {deleteConfirm && (
            <AnimatedModal onClose={() => setDeleteConfirm(null)} triggerRect={modalTriggerRect} speed={settings.animationSpeed || 1.0} openRequest={deleteModalOpenRequest}>
              {(close) => (
                <div className="bg-white dark:bg-slate-900 rounded-[1.25rem] shadow-apple-2xl p-6 mx-4 max-w-sm w-full border border-slate-200/60 dark:border-slate-700/40" onClick={e => e.stopPropagation()}>
                  <p className="text-sm text-slate-700 dark:text-slate-300 mb-4">确认删除该记录吗？此操作无法恢复。<br/>建议使用"归档"功能保留历史收益。</p>
                  <div className="flex justify-end space-x-2">
                    <button onClick={close} className="px-4 py-2 rounded-full text-sm text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors">取消</button>
                    <button onClick={async () => { const deleted = await confirmDeleteFund(); if (deleted) close(); else toast('删除失败，请检查网络或数据库权限', 'error'); }} className="px-4 py-2 rounded-full text-sm font-medium text-white bg-red-500 hover:bg-red-600 active:scale-[0.97] transition-all">确认删除</button>
                  </div>
                </div>
              )}
            </AnimatedModal>
          )}

          {/* 👇 加上这一块：将悬浮聊天框挂载到全局 */}
          <PortfolioChat
             portfolioStats={portfolioStats}
             settings={settings}
             marketData={marketData}
             user={user}
             onAddTodo={handleAddTodo}
             onUpdateTodo={handleUpdateTodo}
             onDeleteTodo={handleDeleteTodo}
             onSaveSettings={handleSaveSettings}
             todos={todos} 
          />

        </div>
      )}
    </>
    </PrivacyModeContext.Provider>
  );
}
