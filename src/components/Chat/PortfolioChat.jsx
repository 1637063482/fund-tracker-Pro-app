// AI 投资对话组件：资产 Copilot 聊天面板，支持联网搜索、大盘雷达、文件上传解析、AI 参数调节与战略记忆库
import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { MessageSquare, X, Send, RefreshCw, Trash2, Bot, User, Sparkles, Globe, Target, Brain, Activity, Paperclip, Edit, Check, SlidersHorizontal, Plus, ChevronDown, Share2, MessageCircle, Radar } from 'lucide-react';
import { chatWithPortfolioAI } from '../../utils/ai';
import { extractDataFromImage, resolveOcrPageOrImageIndex } from '../../services/fileParser';
import { debugLog } from '../../utils/debugLog';
import { renderMarkdown, renderMarkdownForPrint } from '../../utils/renderMarkdown';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { useModalAnimation } from '../../hooks/useModalAnimation';
import { useFileUpload } from '../../hooks/useFileUpload';
import { ActionCard } from './ActionCard';
import { MarketOpportunityPool, getActiveMarketOpportunities } from './MarketOpportunityPool';
import {
  buildAutomaticRecordFailureNotice,
  dispatchAction,
  handleMarketOpportunityRecord,
  handleScoreRecord,
  migrateLegacySnapshots,
} from './actionHandlers';
import { isRequestCancelled, releaseRequestController } from './requestController';
import { ImageModal } from '../UI/ImageModal';
import { AppleSelect } from '../UI/AppleSelect';
import { Tooltip } from '../UI/Tooltip';
import { AnimatedModal } from '../UI/AnimatedModal';
import { doc, setDoc, getDoc, getDocs, onSnapshot, collection, query, orderBy, limit, updateDoc, deleteDoc } from 'firebase/firestore';
import { db, appId } from '../../config/firebase';
import { buildConversationPatch, formatNewConversationTitle, getConversationTitle, isConversationTitleLocked, selectLastActiveConversation, sortConversationEntries, splitLegacyThinking } from '../../utils/conversationMeta';
import { buildMarketReviewDigest, selectLatestMarketReviews } from '../../utils/ai/market-policy';
import { selectPriorChatHistory } from '../../utils/ai/context/history';
import { marketOpportunitiesDao } from '../../services/firestoreDao';
import { buildInspectionPrompt } from '../../utils/ai/prompts/inspection';

// 渲染AI备忘录核心逻辑：复用对话框的 Markdown 解析器，AI 可自由选择颜色/格式
const renderMemoText = (text) => {
  if (!text) return text;
  return renderMarkdown(text);
};

const formatAnswerContractEvidenceStatus = status => (
  status === 'UNASSESSED'
    ? '未完成逐条主张审计（UNASSESSED，不代表证据否定）'
    : status
);

// 回答合同状态条：正文始终正常流式渲染，证据审计只作为独立的可见状态信息。
export const AnswerContractStatus = ({ answerContract }) => {
  if (!answerContract || typeof answerContract !== 'object') return null;
  const claims = Array.isArray(answerContract.claims) ? answerContract.claims : [];
  const unsupportedClaims = claims.filter(claim => claim?.supportStatus !== 'SUPPORTED').length;
  const answerMode = answerContract.answerMode || 'GENERIC';
  const evidenceStatus = answerContract.evidenceStatus || (claims.length > 0 ? 'UNSUPPORTED' : 'UNKNOWN');

  return (
    <div
      role="status"
      aria-label="回答模式与证据状态"
      data-testid="answer-contract-status"
      className="mb-3 flex min-h-[44px] flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-indigo-100 bg-indigo-50/70 px-3 py-2 text-xs text-indigo-900 dark:border-indigo-900/50 dark:bg-indigo-950/30 dark:text-indigo-100"
    >
      <span>回答模式：{answerMode}</span>
      <span>证据状态：{formatAnswerContractEvidenceStatus(evidenceStatus)}</span>
      {claims.length > 0 && <span>未支持主张：{unsupportedClaims}/{claims.length}</span>}
    </div>
  );
};

const getReplyText = (reply) => (
  typeof reply === 'string' ? reply : (reply?.content || reply?.text || '')
);

const getReplyAnswerContract = (reply) => (
  typeof reply === 'object' && reply !== null ? (reply.answerContract || null) : null
);

const getReplyReasoning = (reply) => (
  typeof reply === 'object' && reply !== null && typeof reply.reasoning === 'string'
    ? (reply.reasoning.trim() || null)
    : null
);

const getReplyPendingActions = (reply) => (
  typeof reply === 'object' && reply !== null
    ? (Array.isArray(reply.pendingActions) ? reply.pendingActions : (reply.payload || []))
    : []
);

// 消息时间格式化：今天显示"今天 HH:mm"，昨天显示"昨天 HH:mm"，更早显示"M月D日 HH:mm"
const formatMessageTime = (timestamp) => {
  if (!timestamp) return '';
  const date = new Date(timestamp);
  if (isNaN(date.getTime())) return '';
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const yesterday = new Date(today.getTime() - 86400000);
  const msgDate = new Date(date.getFullYear(), date.getMonth(), date.getDate());

  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  const timeStr = `${hours}:${minutes}`;

  if (msgDate.getTime() === today.getTime()) {
    return `今天 ${timeStr}`;
  } else if (msgDate.getTime() === yesterday.getTime()) {
    return `昨天 ${timeStr}`;
  } else {
    return `${date.getMonth() + 1}月${date.getDate()}日 ${timeStr}`;
  }
};

const persistAutomaticMarketRecords = async (actions, user) => {
  const scoreRecords = actions.filter(action => action.toolType === 'score_record');
  const opportunityRecords = actions.filter(action => action.toolType === 'market_opportunity_record');

  for (const action of scoreRecords) await handleScoreRecord({ action, user });
  for (const action of opportunityRecords) await handleMarketOpportunityRecord({ action, user });
};

const ModalFrame = ({ motion, focusRef, onClose, children, panelClassName = '', rootClassName = '', portal = false }) => {
  const { overlayRef, backdropRef, panelRef, overlayStyle, backdropStyle, panelStyle, ariaHidden } = motion;
  const setPanelRef = useCallback(node => {
    panelRef.current = node;
    if (focusRef) focusRef.current = node;
  }, [focusRef, panelRef]);

  if (!motion.isOpen) return null;

  const content = (
    <div
      ref={overlayRef}
      data-modal-root
      style={overlayStyle}
      className={rootClassName}
      aria-hidden={ariaHidden}
      onClick={onClose}
    >
      <div ref={backdropRef} data-modal-backdrop aria-hidden="true" style={backdropStyle} />
      <div
        ref={setPanelRef}
        role="dialog"
        aria-modal="true"
        style={panelStyle}
        className={panelClassName}
        onClick={event => event.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );

  return portal ? createPortal(content, document.body) : content;
};

export const PortfolioChat = ({ portfolioStats, settings, user, onAddTodo, onUpdateTodo, onDeleteTodo, onSaveSettings, todos }) => {
  // 🌟 核心修复：状态声明正确移入组件内部
  const [memos, setMemos] = useState([]);
  const [marketOpportunities, setMarketOpportunities] = useState([]);
  const sendBtnRef = useRef(null); 

  // 🌟 核心修复：Effect 监听器正确移入组件内部
  useEffect(() => {
    if (!user || !db) return;
    const memosRef = collection(db, 'artifacts', appId, 'users', user.uid, 'ai_memos');
    const unsubMemos = onSnapshot(query(memosRef), (snapshot) => {
      const data = [];
      snapshot.forEach(doc => data.push({ id: doc.id, ...doc.data() }));
      setMemos(data);
    });
    return () => unsubMemos();
  }, [user]);

  const [chatTriggerRect, setChatTriggerRect] = useState(null);
  const [memoTriggerRect, setMemoTriggerRect] = useState(null);
  const [showButton, setShowButton] = useState(true);
  const {
    isOpen,
    phase,
    open,
    close: animClose,
    overlayStyle,
    backdropStyle,
    panelStyle,
    overlayRef,
    backdropRef,
    panelRef,
    ariaHidden,
  } = useModalAnimation(
    null,
    chatTriggerRect,
    settings.animationSpeed || 1.0,
    undefined,
    undefined,
    false,
    0,
    null,
    {
      onCloseStart: () => {
        setShowButton(true);
        setShowAiParams(false);
        setIsChatClosing(true);
      },
    },
  );

  const handleOpen = useCallback((e) => {
    const triggerRect = e.currentTarget.getBoundingClientRect();
    setChatTriggerRect(triggerRect);
    setShowButton(false);
    setIsChatClosing(false);
    // 将本次点击捕获的按钮位置直接交给 Hook，避免父子状态批处理时先以居中初始值提交一帧。
    open(triggerRect);
  }, [open]);

  const handleClose = useCallback(() => {
    animClose();
  }, [animClose]);
  const focusRef = useFocusTrap(isOpen);
  const [useWebSearch, setUseWebSearch] = useState(true);
  const [enableMacroRadar, setEnableMacroRadar] = useState(false);
  const [, setIsMemoModalOpen] = useState(false);
  const memoMotion = useModalAnimation(
    () => setIsMemoModalOpen(false),
    memoTriggerRect,
    settings.animationSpeed || 1.0,
    undefined,
    60,
    false,
    0,
    null,
    { position: 'absolute' },
  );
  const { open: openMemoMotion, close: closeMemoMotion } = memoMotion;
  const memoFocusRef = useFocusTrap(memoMotion.isOpen);
  const [isMarketOpportunityPoolOpen, setIsMarketOpportunityPoolOpen] = useState(false);
  const [marketOpportunityTriggerRect, setMarketOpportunityTriggerRect] = useState(null);
  const [marketOpportunityOpenRequest, setMarketOpportunityOpenRequest] = useState(0);
  const [zoomedImage, setZoomedImage] = useState(null);
  // [attachment/previewUrl/fileInputRef/ocrEngine now provided by useFileUpload hook]
  const { attachment, previewUrl, ocrEngine, setOcrEngine, fileInputRef, handleFileChange, removeAttachment: removeAttachmentHook } = useFileUpload();
  const [showAiParams, setShowAiParams] = useState(false);
  const [aiParamsTriggerRect, setAiParamsTriggerRect] = useState(null);
  const [isChatClosing, setIsChatClosing] = useState(false);
  const [confirmAction, setConfirmAction] = useState(null);
  const [confirmTriggerRect, setConfirmTriggerRect] = useState(null);
  const [confirmOpenRequest, setConfirmOpenRequest] = useState(0);
  const [scoringHistory, setScoringHistory] = useState(null); // 当前展示的市场复核历史（null=面板关闭）
  const [, setIsScoringModalOpen] = useState(false);
  const [scoringTriggerRect, setScoringTriggerRect] = useState(null);
  const scoringMotion = useModalAnimation(
    () => {
      setIsScoringModalOpen(false);
      setScoringHistory(null);
    },
    scoringTriggerRect,
    settings.animationSpeed || 1.0,
    undefined,
    65,
    false,
  );
  const { open: openScoringMotion, close: closeScoringMotion } = scoringMotion;
  const scoringFocusRef = useFocusTrap(scoringMotion.isOpen);
  const [isScoringLoading, setIsScoringLoading] = useState(false);   // 硬加载（无缓存时显示 spinner）
  const [isScoringRefreshing, setIsScoringRefreshing] = useState(false); // 后台刷新中（有缓存时显示小指示器）
  const scoringCacheRef = useRef({ data: null, fetchedAt: 0 });     // 内存缓存

  const requestConfirmAction = useCallback((action) => {
    setConfirmOpenRequest(request => request + 1);
    setConfirmAction(action);
  }, []);

  useEffect(() => {
    if (!user || !db) return;
    migrateLegacySnapshots({ user }).catch(err => console.error('迁移旧版打分快照失败:', err));
  }, [user]);

  useEffect(() => {
    if (!user || !db) return;
    return marketOpportunitiesDao.getAll(user.uid, setMarketOpportunities);
  }, [user]);

  // 带缓存的市场复核快照拉取（stale-while-revalidate）
  const loadScoringHistory = useCallback(async ({ forceRefresh = false } = {}) => {
    if (!user || !db) return;
    const CACHE_TTL = 5 * 60 * 1000;       // 5分钟内视为新鲜
    const STALE_TTL = 30 * 60 * 1000;      // 30分钟内可复用但后台刷新
    const now = Date.now();
    const cache = scoringCacheRef.current;
    const cacheAge = now - cache.fetchedAt;
    const hasCache = cache.data !== null;

    // 有缓存且新鲜 → 直接展示，不发请求
    if (hasCache && cacheAge < CACHE_TTL && !forceRefresh) {
      setScoringHistory(cache.data);
      setIsScoringLoading(false);
      setIsScoringRefreshing(false);
      return;
    }

    // 有缓存但过期 → 先展示缓存，后台静默刷新
    if (hasCache && cacheAge < STALE_TTL && !forceRefresh) {
      setScoringHistory(cache.data);
      setIsScoringLoading(false);
      setIsScoringRefreshing(true);
      try {
        const snapRef = collection(db, 'artifacts', appId, 'users', user.uid, 'market_assessments');
        const q = query(snapRef, orderBy('createdAt', 'desc'), limit(30));
        const snapshot = await getDocs(q);
        const records = [];
        snapshot.forEach(doc => records.push({ id: doc.id, ...doc.data() }));
        const data = selectLatestMarketReviews(records).map(review => ({
          ...review,
          decisionSummary: buildMarketReviewDigest(review),
        }));
        scoringCacheRef.current = { data, fetchedAt: Date.now() };
        setScoringHistory(data);
      } catch (err) {
        console.error('后台刷新市场复核快照失败:', err);
      } finally {
        setIsScoringRefreshing(false);
      }
      return;
    }

    // 无缓存或缓存太旧 → 硬加载
    setIsScoringLoading(true);
    setIsScoringRefreshing(false);
    try {
      const snapRef = collection(db, 'artifacts', appId, 'users', user.uid, 'market_assessments');
      const q = query(snapRef, orderBy('createdAt', 'desc'), limit(30));
      const snapshot = await getDocs(q);
      const records = [];
      snapshot.forEach(doc => records.push({ id: doc.id, ...doc.data() }));
      const data = selectLatestMarketReviews(records).map(review => ({
        ...review,
        decisionSummary: buildMarketReviewDigest(review),
      }));
      scoringCacheRef.current = { data, fetchedAt: Date.now() };
      setScoringHistory(data);
    } catch (err) {
      console.error('拉取市场复核快照失败:', err);
      setScoringHistory([]);
    } finally {
      setIsScoringLoading(false);
    }
  }, [user]);

  // [handleFileChange/removeAttachment now provided by useFileUpload hook]
  const removeAttachment = removeAttachmentHook;

  // 🌟 新增：周五例行巡检黄条的显示状态
  const [showInspectionBanner, setShowInspectionBanner] = useState(false);

  // 🌟 周五例行巡检黄条：从 Firestore 读取状态，跨设备同步
  useEffect(() => {
      const today = new Date();
      const isFriday = today.getDay() === 5;
      const todayStr = today.toISOString().split('T')[0];
      const lastInspection = settings.lastInspectionDate;

      if (isFriday && lastInspection !== todayStr) {
          setShowInspectionBanner(true);
      } else {
          setShowInspectionBanner(false);
      }
  }, [settings.lastInspectionDate]);

  // 🌟 新增：物理抹除 AI 记忆的函数
  const handleDeleteMemo = async (memoId) => {
      requestConfirmAction({
        message: '确定要抹除 AI 的这条战略记忆吗？',
        onConfirm: async () => {
          try {
            await deleteDoc(doc(db, 'artifacts', appId, 'users', user.uid, 'ai_memos', memoId));
          } catch (error) {
            // 删除失败，错误已在控制台输出；关闭由 close() 处理
          }
        }
      });
  };

  // 🌟 新增：备忘录编辑状态
  const [editingMemoId, setEditingMemoId] = useState(null);
  const [editMemoForm, setEditMemoForm] = useState({ decisionType: '', coreLogic: '' });

  // 🌟 新增：保存人工修改的备忘录
  const handleSaveMemoEdit = async (memoId) => {
      if (!editMemoForm.coreLogic.trim()) return;
      try {
          const memoRef = doc(db, 'artifacts', appId, 'users', user.uid, 'ai_memos', memoId);
          await updateDoc(memoRef, {
              decisionType: editMemoForm.decisionType,
              coreLogic: editMemoForm.coreLogic.trim(),
              updatedAt: new Date().toISOString()
          });
          setEditingMemoId(null); // 退出编辑模式
      } catch (error) {
          alert(`保存修改失败: ${error.message}`);
      }
  };

// 🌟 新增：统一的巡检触发函数 (黄条和弹窗按钮共用)
  const handleTriggerInspection = useCallback(async () => {
      // 1. 关闭所有提示和弹窗
      setShowInspectionBanner(false);
      closeMemoMotion();
      
      // 2. 记录今天已巡检到 Firestore（跨设备同步），本周五不再弹黄条
      const todayStr = new Date().toISOString().split('T')[0];
      try {
        const settingsRef = doc(db, 'artifacts', appId, 'users', user.uid, 'settings', 'general');
        await setDoc(settingsRef, { lastInspectionDate: todayStr }, { merge: true });
      } catch (e) {
        console.error('写入巡检日期失败:', e);
      }
      
      // 3. 填入最高级系统指令
      const inspectionPrompt = buildInspectionPrompt();
      setInput(inspectionPrompt);
      
      // 4. 延迟 200ms 等待 React 状态更新后触发发送
      setTimeout(() => {
          sendBtnRef.current?.click();
      }, 200);
  }, [closeMemoMotion, user]);

  // 多对话状态
  const [conversations, setConversations] = useState({}); // { convId: { title, createdAt, lastMessage } }
  const [activeConvId, setActiveConvId] = useState('default');
  const [conversationListReady, setConversationListReady] = useState(false);
  const [, setShowConvList] = useState(false);
  const [convListTriggerRect, setConvListTriggerRect] = useState(null);
  const convMotion = useModalAnimation(
    () => setShowConvList(false),
    convListTriggerRect,
    settings.animationSpeed || 1.0,
    undefined,
    60,
    false,
    0,
    null,
    { position: 'absolute' },
  );
  const { open: openConvMotion, close: closeConvMotion } = convMotion;
  const convFocusRef = useFocusTrap(convMotion.isOpen);
  const [editingConvId, setEditingConvId] = useState(null);
  const [editTitleValue, setEditTitleValue] = useState('');

  const openMemoModal = useCallback((e) => {
    const triggerRect = e.currentTarget.getBoundingClientRect();
    setMemoTriggerRect(triggerRect);
    setIsMemoModalOpen(true);
    openMemoMotion(triggerRect);
  }, [openMemoMotion]);

  const closeMemoModal = useCallback(() => {
    closeMemoMotion();
  }, [closeMemoMotion]);

  const openMarketOpportunityPool = useCallback((e) => {
    setMarketOpportunityTriggerRect(e.currentTarget.getBoundingClientRect());
    setIsMarketOpportunityPoolOpen(true);
    setMarketOpportunityOpenRequest(request => request + 1);
  }, []);

  const closeMarketOpportunityPool = useCallback(() => {
    setIsMarketOpportunityPoolOpen(false);
  }, []);

  const openConvList = useCallback((e) => {
    const triggerRect = e.currentTarget.getBoundingClientRect();
    setConvListTriggerRect(triggerRect);
    setShowConvList(true);
    openConvMotion(triggerRect);
  }, [openConvMotion]);

  const closeConvList = useCallback(() => {
    closeConvMotion();
  }, [closeConvMotion]);

  const openScoringHistory = useCallback((e) => {
    const triggerRect = e.currentTarget.getBoundingClientRect();
    setScoringTriggerRect(triggerRect);
    setIsScoringModalOpen(true);
    setScoringHistory(history => history || []);
    openScoringMotion(triggerRect);
  }, [openScoringMotion]);

  const closeScoringHistory = useCallback(() => {
    closeScoringMotion();
  }, [closeScoringMotion]);

  const [messages, setMessages] = useState([
    { role: 'assistant', content: '您好！我是您的私人基金copilot。我已经读取了您当前的全部持仓和流水，以及您手握的空闲资金。请问有什么可以帮您？', timestamp: new Date().toISOString() }
  ]);
  const[input, setInput] = useState('');
  const [loadingConvs, setLoadingConvs] = useState({}); // 🌟 按对话追踪加载状态，支持多对话并发
  const [aiStatus, setAiStatus] = useState(null);
  const messagesEndRef = useRef(null);
  const activeConvIdRef = useRef(activeConvId); // 🌟 追踪当前对话ID，防止AI回复串线
  const pendingConvIdRef = useRef(null); // 🌟 追踪哪个对话有正在进行的AI请求，用于恢复loading状态
  const requestControllersRef = useRef(new Map());
  // 性能优化：用 ref 持有高频变化的值，避免 useCallback 依赖数组爆炸导致 renderedMessages 频繁重算
  const portfolioStatsRef = useRef(portfolioStats);
  portfolioStatsRef.current = portfolioStats;
  const todosRef = useRef(todos);
  todosRef.current = todos;
  const memosRef = useRef(memos);
  memosRef.current = memos;
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const conversationsRef = useRef(conversations);
  conversationsRef.current = conversations;
  const conversationsHydratedRef = useRef(false);

  const persistConversation = useCallback(async (convId, msgs) => {
    if (!user || !db) return;

    const metadata = conversationsRef.current[convId] || {};
    const payload = buildConversationPatch(msgs, metadata);
    const nextMetadata = {
      ...metadata,
      title: payload.title,
      titleLocked: payload.titleLocked,
      createdAt: payload.createdAt,
      lastActiveAt: payload.lastActiveAt,
      lastMessage: payload.title,
    };

    conversationsRef.current = { ...conversationsRef.current, [convId]: nextMetadata };
    setConversations(prev => ({ ...prev, [convId]: { ...(prev[convId] || {}), ...nextMetadata } }));

    const ref = doc(db, 'artifacts', appId, 'users', user.uid, 'chat_convs', convId);
    return setDoc(ref, payload, { merge: true });
  }, [user]);

  const markConversationActive = useCallback((convId, timestamp = new Date().toISOString()) => {
    const metadata = conversationsRef.current[convId] || {};
    const nextMetadata = { ...metadata, lastActiveAt: timestamp };
    conversationsRef.current = { ...conversationsRef.current, [convId]: nextMetadata };
    setConversations(prev => ({ ...prev, [convId]: { ...(prev[convId] || {}), ...nextMetadata } }));

    if (!user || !db) return Promise.resolve();
    return setDoc(doc(db, 'artifacts', appId, 'users', user.uid, 'chat_convs', convId), {
      lastActiveAt: timestamp
    }, { merge: true });
  }, [user]);

  const handleStartEditTitle = useCallback((convId, currentTitle) => {
    setEditingConvId(convId);
    setEditTitleValue(currentTitle || '');
  }, []);

  const handleSaveTitle = useCallback(async (convId) => {
    const newTitle = editTitleValue.trim();
    if (newTitle && user && db) {
      const timestamp = new Date().toISOString();
      const metadata = conversationsRef.current[convId] || {};
      const nextMetadata = {
        ...metadata,
        title: newTitle,
        titleLocked: true,
        lastActiveAt: timestamp,
        lastMessage: newTitle,
      };
      conversationsRef.current = { ...conversationsRef.current, [convId]: nextMetadata };
      setConversations(prev => ({ ...prev, [convId]: { ...(prev[convId] || {}), ...nextMetadata } }));
      await setDoc(doc(db, 'artifacts', appId, 'users', user.uid, 'chat_convs', convId), {
        title: newTitle,
        titleLocked: true,
        lastActiveAt: timestamp
      }, { merge: true }).catch(err => console.warn('更新对话标题失败:', err));
    }
    setEditingConvId(null);
  }, [editTitleValue, user]);

  // 🌟 按对话设置加载状态
  const setConvLoading = useCallback((convId, loading) => {
    setLoadingConvs(prev => {
      if (loading) return { ...prev, [convId]: true };
      const next = { ...prev };
      delete next[convId];
      return next;
    });
  }, []);

  // 🌟 当前对话是否在加载中（派生值，用于 scroll effect 等）
  const isLoading = !!loadingConvs[activeConvId];

  const prevIsLoadingRef = useRef(isLoading);
  const prevMsgLengthRef = useRef(messages.length);
  const prevScrollMsgLenRef = useRef(messages.length);
  const prevPhaseRef = useRef(phase);
  const phaseRef = useRef(phase);
  const scrollTimerRef = useRef(null);
  const scrollGenerationRef = useRef(0);
  const flipScrollPendingRef = useRef(false);
  phaseRef.current = phase;

  const scrollToBottom = useCallback((behavior = 'smooth') => {
    messagesEndRef.current?.scrollIntoView({ behavior });
  }, []);

  const clearScrollTimer = useCallback(() => {
    scrollGenerationRef.current += 1;
    if (scrollTimerRef.current !== null) {
      clearTimeout(scrollTimerRef.current);
      scrollTimerRef.current = null;
    }
  }, []);

  const scheduleScroll = useCallback((behavior, delay) => {
    clearScrollTimer();
    const generation = scrollGenerationRef.current;
    scrollTimerRef.current = setTimeout(() => {
      scrollTimerRef.current = null;
      if (generation !== scrollGenerationRef.current || phaseRef.current !== 'open') return;
      flipScrollPendingRef.current = false;
      scrollToBottom(behavior);
    }, delay);
  }, [clearScrollTimer, scrollToBottom]);

  useEffect(() => {
    const previousPhase = prevPhaseRef.current;
    const justOpened = phase === 'open' && previousPhase !== 'open';
    const hasNewMessages = messages.length > prevMsgLengthRef.current;
    const replyFinished = phase === 'open'
      && !isLoading
      && prevIsLoadingRef.current
      && messages.length > prevScrollMsgLenRef.current;

    // phase==='opening' 时只允许 FLIP 自己推进，禁止滚动副作用抢占布局时序。
    if (phase !== 'open') {
      flipScrollPendingRef.current = false;
      clearScrollTimer();
    } else if (justOpened) {
      // phase 进入 open 只代表已提交最终样式，CSS transition 仍需完整跑完。
      flipScrollPendingRef.current = true;
      const openDelay = Math.round(800 * (settings.animationSpeed || 1));
      scheduleScroll('smooth', openDelay);
    } else if (!flipScrollPendingRef.current && hasNewMessages) {
      // 新消息到达 → 立即滚 + 延迟补滚（等 Markdown/卡片渲染完）
      scrollToBottom('auto');
      scheduleScroll('smooth', 200);
    } else if (!flipScrollPendingRef.current && replyFinished) {
      // AI 回复完成 → 补一次滚底
      scheduleScroll('smooth', 250);
    }

    prevMsgLengthRef.current = messages.length;
    prevPhaseRef.current = phase;
    prevIsLoadingRef.current = isLoading;
    prevScrollMsgLenRef.current = messages.length;
  }, [phase, isLoading, messages.length, settings.animationSpeed, scrollToBottom, clearScrollTimer, scheduleScroll]);

  useEffect(() => () => clearScrollTimer(), [clearScrollTimer]);

  // 从 chat_convs 集合直接加载对话列表（每个文档自带 title+createdAt）
  useEffect(() => {
    if (!user || !db) return;
    conversationsHydratedRef.current = false;
    setConversationListReady(false);
    const convsRef = collection(db, 'artifacts', appId, 'users', user.uid, 'chat_convs');
    const unsub = onSnapshot(query(convsRef), (snapshot) => {
      const list = {};
      snapshot.forEach(docSnap => {
        const d = docSnap.data();
        if (d.messages?.length > 0 || d.title || d.createdAt) {
          const messages = d.messages || [];
          const lastUserMsg = [...messages].reverse().find(m => m.role === 'user');
          list[docSnap.id] = {
            title: docSnap.id === 'default' ? '默认对话' : getConversationTitle(messages, d),
            titleLocked: isConversationTitleLocked(d),
            createdAt: d.createdAt || '',
            lastActiveAt: d.lastActiveAt || [...messages].reverse().find(message => message?.timestamp)?.timestamp || d.updatedAt || d.createdAt || '',
            lastMessage: lastUserMsg?.content || ''
          };
        }
      });
      // 确保 default 始终存在
      if (!list.default) {
        list.default = { title: '默认对话', titleLocked: true, createdAt: '', lastActiveAt: '', lastMessage: '' };
      }
      if (!conversationsHydratedRef.current) {
        const restoredConvId = selectLastActiveConversation(list);
        activeConvIdRef.current = restoredConvId;
        setActiveConvId(restoredConvId);
        conversationsHydratedRef.current = true;
      }
      setConversations(list);
      setConversationListReady(true);
    }, (err) => {
      console.error('❌ 加载对话列表失败，请检查 Firestore 规则是否包含 chat_convs:', err);
      // 即使云端加载失败，也确保 default 对话在本地可用
      setConversations(prev => {
        if (Object.keys(prev).length === 0) {
          return { default: { title: '默认对话', titleLocked: true, createdAt: '', lastActiveAt: '', lastMessage: '' } };
        }
        return prev;
      });
      if (!conversationsHydratedRef.current) {
        activeConvIdRef.current = 'default';
        setActiveConvId('default');
        conversationsHydratedRef.current = true;
      }
      setConversationListReady(true);
    });
    return () => unsub();
  }, [user]);

  // 加载当前对话的消息 + 旧版迁移
  useEffect(() => {
    if (!user || !db || !conversationListReady) return;
    let cancelled = false;
    const msgRef = doc(db, 'artifacts', appId, 'users', user.uid, 'chat_convs', activeConvId);
    getDoc(msgRef).then(snap => {
      if (cancelled) return;
      if (snap.exists() && snap.data().messages?.length > 0) {
        setMessages(snap.data().messages);
      } else {
        setMessages([{
            role: 'assistant',
            content: activeConvId === 'default'
                ? '您好！我是您的私人基金copilot。我已经读取了您当前的全部持仓和流水，以及您手握的空闲资金。请问有什么可以帮您？'
                : '新对话已开启。我已加载您的最新持仓数据，请问有什么可以帮您？',
            timestamp: new Date().toISOString()
        }]);
      }
    }).catch(err => {
      console.error(`❌ 加载对话 [${activeConvId}] 失败:`, err);
    });

    // 🌟 一次性迁移：旧版 chat/history → chat_convs/default，完成后删除旧文档防止重复覆盖
    if (activeConvId === 'default') {
      const legacyRef = doc(db, 'artifacts', appId, 'users', user.uid, 'chat', 'history');
      getDoc(legacyRef).then(legacySnap => {
        if (legacySnap.exists() && legacySnap.data().messages?.length > 0) {
          const legacyMsgs = legacySnap.data().messages;
          // 检查 chat_convs/default 是否已有 >= 旧数据的消息数，有则跳过迁移
          getDoc(msgRef).then(currentSnap => {
            const currentLen = currentSnap.exists() ? (currentSnap.data().messages?.length || 0) : 0;
            if (legacyMsgs.length > currentLen) {
              // 旧数据更长 → 执行迁移
              const migrationPayload = buildConversationPatch(legacyMsgs, {
                title: formatNewConversationTitle(),
                titleLocked: false,
              });
              setDoc(msgRef, migrationPayload, { merge: true }).then(() => {
                debugLog('✅ 旧版 chat/history 已迁移到 chat_convs/default');
                deleteDoc(legacyRef).catch(err => console.warn('清理旧版chat/history失败:', err));
              }).catch(err => console.warn('迁移写入chat_convs失败:', err));
            } else {
              debugLog('🧹 chat_convs/default 数据已更新，清理旧版 chat/history');
              deleteDoc(legacyRef).catch(err => console.warn('清理旧版chat/history失败:', err));
            }
          }).catch(err => console.warn('读取chat_convs失败:', err));
        }
      }).catch(() => {});
    }

    return () => { cancelled = true; };
  }, [user, activeConvId, conversationListReady]);

  // 保存消息 + 同步更新 title 到消息文档自身
  const saveMessages = useCallback(async (msgs) => {
    persistConversation(activeConvId, msgs).catch(err => console.error('❌ 保存对话失败:', err));
  }, [activeConvId, persistConversation]);

  const handleNewConversation = useCallback(() => {
    const newId = `conv_${Date.now()}`;
    const createdAt = new Date().toISOString();
    // 🌟 用时间生成可区分的默认标题，如 "新对话 14:30"
    const defaultTitle = formatNewConversationTitle(new Date(createdAt));
    const newMetadata = {
      title: defaultTitle,
      titleLocked: false,
      createdAt,
      lastActiveAt: createdAt,
      lastMessage: ''
    };
    conversationsRef.current = { ...conversationsRef.current, [newId]: newMetadata };
    setConversations(prev => ({ ...prev, [newId]: newMetadata }));
    activeConvIdRef.current = newId;
    setActiveConvId(newId);
    const welcomeMsg = [{ role: 'assistant', content: '新对话已开启。我已加载您的最新持仓数据，请问有什么可以帮您？', timestamp: createdAt }];
    setMessages(welcomeMsg);
    // 立即写入 Firestore 确保对话出现在列表中
    if (user && db) {
      setDoc(doc(db, 'artifacts', appId, 'users', user.uid, 'chat_convs', newId), {
        messages: welcomeMsg,
        title: defaultTitle,
        titleLocked: false,
        createdAt,
        lastActiveAt: createdAt
      }, { merge: true }).catch(err => console.error('❌ 新建对话写入失败:', err));
    }
    closeConvMotion();
  }, [closeConvMotion, user]);

  const handleSwitchConversation = useCallback((convId) => {
    if (convId === activeConvId) { closeConvMotion(); return; }
    // 🌟 同步更新 ref（不用 useEffect，避免微任务时序问题）
    activeConvIdRef.current = convId;
    // 🌟 不再无条件清除 loading：如果切回有在途请求的对话，loading 指示器会恢复
    // loading 的显示由 pendingConvIdRef === activeConvId 控制
    setActiveConvId(convId);
    markConversationActive(convId).catch(err => console.warn('更新对话活跃时间失败:', err));
    closeConvMotion();
  }, [activeConvId, closeConvMotion, markConversationActive]);

  // 🌟 删除历史对话（含确认弹窗，复用全局 AnimatedModal 动效）
  const handleDeleteConversation = useCallback((convId, e) => {
    e.stopPropagation(); // 阻止冒泡触发切换对话
    setConfirmTriggerRect(e.currentTarget.getBoundingClientRect());
    requestConfirmAction({
      message: '确定要删除这条对话记录吗？此操作无法恢复。',
      onConfirm: async () => {
        try {
          await deleteDoc(doc(db, 'artifacts', appId, 'users', user.uid, 'chat_convs', convId));
          // 如果删除的是当前活跃对话，自动切回 default
          if (convId === activeConvId) {
            setActiveConvId('default');
          }
        } catch (err) {
          console.error('❌ 删除对话失败:', err);
        }
      }
    });
  }, [user, activeConvId, requestConfirmAction]);

  // 🌟 将 AI 回复转换为可直接打印/保存为 PDF 的 HTML，使用 renderMarkdownForPrint 生成内联样式 HTML
  const handleShareAsPDF = useCallback((msg) => {
    const content = msg.content || '';
    let renderedHTML = '';

    try {
        renderedHTML = renderMarkdownForPrint(content);
    } catch (e) {
        // Fallback: 极少数情况报错时做简单降级
        const printableContent = splitLegacyThinking(content).content;
        renderedHTML = printableContent.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br/>');
    }

    const html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"><title>AI 投资分析报告</title>
<style>*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei","Helvetica Neue",Arial,sans-serif;max-width:760px;margin:0 auto;padding:28px 20px;color:#1e293b;line-height:1.6;font-size:11px;background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}img{max-width:100%;height:auto}@media print{body{margin:0;padding:24px}@page{margin:20mm}}</style></head>
<body>${renderedHTML}</body></html>`;
    const w = window.open('', '_blank');
    if (w) {
      w.document.write(html);
      w.document.close();
      setTimeout(() => w.print(), 500);
    }
  }, []);

  const handleSend = async () => {
    // 🌟 修改：允许不打字只发图片
    if ((!input.trim() && !attachment) || isLoading) return;
    const userMessage = input.trim();
    setInput('');

    // 🌟 核心防串线：记录发起请求时的对话ID，AI回复回来时做比对
    const requestConvId = activeConvId;
    pendingConvIdRef.current = requestConvId; // 🌟 标记在途请求，切回时恢复loading状态
    const requestController = new AbortController();
    requestControllersRef.current.set(requestConvId, requestController);

    // 生成用户消息
    const newMessages = [...messages, { role: 'user', content: userMessage || '请帮我分析这张图片中的数据。', timestamp: new Date().toISOString() }];
    setMessages(newMessages);
    setConvLoading(requestConvId, true);

    // 保存用户消息
    persistConversation(requestConvId, newMessages).catch(err => console.error('❌ 保存用户消息失败:', err));

    // 🌟 核心拦截层：如果有附件，先走 OCR/解析，不调用 AI
    if (attachment) {
        try {
            // 🌟 新增：将当前选择的引擎传给底层解析器
            const extractedText = await extractDataFromImage(attachment, settings, ocrEngine);

            if (requestController.signal.aborted) return;

            // 🌟 防串线检查
            if (activeConvIdRef.current !== requestConvId) {
              return;
            }

            const actionCard = {
                cardId: `act_${Date.now()}_ocr`,
                type: 'ACTION_REQUIRED',
                toolType: 'data_confirmation',
                status: 'pending',
                extractedText: extractedText,
                originalMessage: userMessage,
                fileName: attachment.name,
                pageOrImageIndex: resolveOcrPageOrImageIndex(extractedText, attachment.type),
                extractedAt: new Date().toISOString(),
                conversationId: requestConvId,
                // previewUrl: previewUrl
            };

            const finalMessages = [...newMessages, {
                role: 'assistant',
                content: `我已经为您解析了上传文件。请核对 OCR 文本；确认仅表示“用户确认了转录内容”，不会把它升级为实时行情、官方公告或绝对事实：`,
                isAction: true,
                actions: [actionCard],
                timestamp: new Date().toISOString()
            }];

            setMessages(finalMessages);
            removeAttachment(); // 发送后清空附件

            persistConversation(requestConvId, finalMessages).catch(err => console.warn('保存OCR回复失败:', err));
        } catch (e) {
            const wasCancelled = isRequestCancelled(e, requestController.signal);
            if (!wasCancelled) {
              console.error(`❌ 文件解析失败 [${requestConvId}]:`, e);
              if (activeConvIdRef.current === requestConvId) {
                setMessages([...newMessages, { role: 'assistant', content: `❌ 文件解析失败: ${e.message}`, timestamp: new Date().toISOString() }]);
              }
            }
        } finally {
            releaseRequestController({
              controllers: requestControllersRef.current,
              conversationId: requestConvId,
              controller: requestController,
              pendingConversationRef: pendingConvIdRef,
              setLoading: setConvLoading,
            });
        }
        return; // 🚨 阻断！在这里停止执行，等待用户确认卡片
    }

    try {
      const chatHistory = selectPriorChatHistory(newMessages);

      // 当前架构：所有非问候消息全量注入（system prompt 缓存命中 10× 折扣，路由省不了多少 token，不如直接全量保质量）
      const activeMarketData = enableMacroRadar
          ? "FETCH_NOW"
          : "【MARKET_DATA_ON_DEMAND】用户已关闭预取大盘雷达，本轮不注入预取行情；若用户询问市场行情，必须主动调用可用的行情/估值/风险工具并仅依据 READY 证据分析，未取得工具证据不得给出市场结论或精确交易建议。】";
      debugLog('%c[大盘雷达] enableMacroRadar=' + enableMacroRadar + ' | activeMarketData=' + (activeMarketData === 'FETCH_NOW' ? 'FETCH_NOW' : 'PURE_MODE'), 'color: #f59e0b; font-weight: bold;');
      const firestoreContext = user && db ? { db, userId: user.uid, appId } : null;
      const reply = await chatWithPortfolioAI(settings, portfolioStats, chatHistory, userMessage, activeMarketData, useWebSearch, todos, memos, setAiStatus, firestoreContext, { signal: requestController.signal });
      setAiStatus(null);
      const replyReasoning = getReplyReasoning(reply);
      const replyCreatedAt = new Date().toISOString();
      if (requestController.signal.aborted) return;

      // 🌟 核心防串线：AI 回复到达时，检查用户是否已切到其他对话
      if (activeConvIdRef.current !== requestConvId) {
        // 用户已切换对话！将 AI 回复静默写入原始对话的 Firestore，不更新当前 UI
        debugLog(`⏭️ AI 回复属于对话 [${requestConvId}]，但用户已切到 [${activeConvIdRef.current}]，静默归档`);
        try {
          let replyMessages;
          if (typeof reply === 'object' && reply !== null && reply.type === 'ACTION_REQUIRED') {
            // 自动处理 score_record（市场复核快照无需用户确认，即使已切走也要存储）
            const pendingActions = getReplyPendingActions(reply);
            const automaticActs = pendingActions.filter(act => ['score_record', 'market_opportunity_record'].includes(act.toolType));
            const otherActs = pendingActions.filter(act => !['score_record', 'market_opportunity_record'].includes(act.toolType));
            let automaticRecordFailureNotice = '';
            try {
              await persistAutomaticMarketRecords(automaticActs, user);
              if (automaticActs.some(action => action.toolType === 'score_record')) {
                scoringCacheRef.current = { data: null, fetchedAt: 0 };
              }
            } catch (err) {
              console.error('市场复核自动记录存储失败:', err);
              automaticRecordFailureNotice = buildAutomaticRecordFailureNotice(err);
            }
            const archiveActions = otherActs.map((act, idx) => ({ ...act, cardId: `act_${Date.now()}_${idx}`, status: 'pending' }));
          replyMessages = [...newMessages, {
            role: 'assistant',
            content: [
              getReplyText(reply) || (otherActs.length > 0 ? '已为您生成操作卡片' : ''),
              automaticRecordFailureNotice,
            ].filter(Boolean).join('\n\n'),
            reasoning: replyReasoning,
            pendingActions: otherActs,
            ...(getReplyAnswerContract(reply) ? { answerContract: getReplyAnswerContract(reply) } : {}),
            isAction: otherActs.length > 0,
            ...(otherActs.length > 0 ? { actions: archiveActions } : {}),
            createdAt: replyCreatedAt,
            timestamp: replyCreatedAt
          }];
          } else {
            replyMessages = [...newMessages, {
              role: 'assistant',
              content: getReplyText(reply),
              reasoning: replyReasoning,
              pendingActions: [],
              ...(getReplyAnswerContract(reply) ? { answerContract: getReplyAnswerContract(reply) } : {}),
              createdAt: replyCreatedAt,
              timestamp: replyCreatedAt
            }];
          }
          persistConversation(requestConvId, replyMessages).catch(err => console.error('❌ 归档AI回复失败:', err));
        } catch (archiveErr) {
          console.error('❌ 归档AI回复时异常:', archiveErr);
        }
        releaseRequestController({
          controllers: requestControllersRef.current,
          conversationId: requestConvId,
          controller: requestController,
          pendingConversationRef: pendingConvIdRef,
          setLoading: setConvLoading,
        });
        return;
      }

      // 🔒 到此说明用户仍在原对话中，正常渲染 AI 回复
      let finalMessages;
      if (typeof reply === 'object' && reply !== null && reply.type === 'ACTION_REQUIRED') {
          // 自动处理 score_record 类型（市场复核快照无需用户确认）
          const pendingActions = getReplyPendingActions(reply);
          const automaticActions = pendingActions.filter(act => ['score_record', 'market_opportunity_record'].includes(act.toolType));
          const otherActions = pendingActions.filter(act => !['score_record', 'market_opportunity_record'].includes(act.toolType));
          let automaticRecordFailureNotice = '';
          try {
            await persistAutomaticMarketRecords(automaticActions, user);
            if (automaticActions.some(action => action.toolType === 'score_record')) {
              scoringCacheRef.current = { data: null, fetchedAt: 0 };
            }
          } catch (err) {
            console.error('市场复核自动记录存储失败:', err);
            automaticRecordFailureNotice = buildAutomaticRecordFailureNotice(err);
          }
          const actionsWithStatus = otherActions.map((act, idx) => ({
              ...act,
              cardId: `act_${Date.now()}_${idx}`,
              status: 'pending'
          }));
          finalMessages = [...newMessages, {
              role: 'assistant',
              content: [
                getReplyText(reply) || (otherActions.length > 0 ? `已为您生成以下操作卡片，请逐一核对：` : ''),
                automaticRecordFailureNotice,
              ].filter(Boolean).join('\n\n'),
              reasoning: replyReasoning,
              pendingActions: otherActions,
              ...(getReplyAnswerContract(reply) ? { answerContract: getReplyAnswerContract(reply) } : {}),
              isAction: otherActions.length > 0,
              ...(otherActions.length > 0 ? { actions: actionsWithStatus } : {}),
              createdAt: replyCreatedAt,
              timestamp: replyCreatedAt
          }];
      } else {
          finalMessages = [...newMessages, {
            role: 'assistant',
            content: getReplyText(reply),
            reasoning: replyReasoning,
            pendingActions: [],
            ...(getReplyAnswerContract(reply) ? { answerContract: getReplyAnswerContract(reply) } : {}),
            createdAt: replyCreatedAt,
            timestamp: replyCreatedAt
          }];
      }
      setMessages(finalMessages);

      // 保存 AI 回复到 Firestore
      persistConversation(requestConvId, finalMessages).catch(err => console.error('❌ 保存AI回复失败:', err));
    } catch (e) {
      const wasCancelled = isRequestCancelled(e, requestController.signal);
      if (!wasCancelled) console.error(`❌ AI 对话异常 [${requestConvId}]:`, e);
      // 🌟 始终在当前对话显示错误（仅当用户未切走时）
      if (!wasCancelled && activeConvIdRef.current === requestConvId) {
        const errorMessages = [...newMessages, { role: 'assistant', content: `❌ 抱歉，连接大脑失败：${e.message}`, timestamp: new Date().toISOString() }];
        setMessages(errorMessages);
        persistConversation(requestConvId, errorMessages).catch(err => console.warn('保存错误消息失败:', err));
      }
    } finally {
      // 🌟 无论成功、失败、归档，始终清除该对话的 loading 状态
      releaseRequestController({
        controllers: requestControllersRef.current,
        conversationId: requestConvId,
        controller: requestController,
        pendingConversationRef: pendingConvIdRef,
        setLoading: setConvLoading,
      });
    }
  };

  const handleCancelAiRequest = useCallback(() => {
    const controller = requestControllersRef.current.get(activeConvIdRef.current);
    if (controller && !controller.signal.aborted) controller.abort(new DOMException('用户取消请求', 'AbortError'));
  }, []);

  const handleConfirmAction = useCallback(async (action, formData = {}) => {
    if (!user || !db || !action) return;
    if (typeof onAddTodo !== 'function') throw new Error("前端传参丢失：onAddTodo 未定义");
    const confirmConvId = activeConvIdRef.current;
    const requestController = new AbortController();
    requestControllersRef.current.set(confirmConvId, requestController);
    pendingConvIdRef.current = confirmConvId;
    setConvLoading(confirmConvId, true);
    try {
      await dispatchAction(action, formData, {
        user, settings,
        setMessages, setConvLoading, activeConvId: confirmConvId,
        onAddTodo, onUpdateTodo, onDeleteTodo,
        enableMacroRadar, useWebSearch,
        portfolioStats: portfolioStatsRef.current,
        todos: todosRef.current,
        memos: memosRef.current,
        messages: messagesRef.current,
        signal: requestController.signal,
      });
      if (requestController.signal.aborted) return;
    } catch (e) {
      const wasCancelled = isRequestCancelled(e, requestController.signal);
      if (!wasCancelled) console.error("写入失败:", e);
      setMessages(prev => {
        const newMsgs = prev.map(m => {
          if (m.isAction && m.actions) return { ...m, actions: m.actions.map(a => a.cardId === action.cardId ? { ...a, status: 'cancelled' } : a) };
          return m;
        });
        return wasCancelled
          ? newMsgs
          : [...newMsgs, { role: 'assistant', content: `❌ 操作失败: ${e.message}`, timestamp: new Date().toISOString() }];
      });
    } finally {
      releaseRequestController({
        controllers: requestControllersRef.current,
        conversationId: confirmConvId,
        controller: requestController,
        pendingConversationRef: pendingConvIdRef,
        setLoading: setConvLoading,
      });
    }
  }, [user, settings, onAddTodo, onUpdateTodo, onDeleteTodo, enableMacroRadar, useWebSearch, setConvLoading]); // activeConvId/portfolioStats/todos/memos/messages via ref 避免级联重建

  // 精准取消函数
  const handleCancelAction = useCallback((action) => {
      setMessages(prev => {
          const newMsgs = prev.map(m => {
              if (m.isAction && m.actions) {
                  // 把 a.id === action.id 换成 a.cardId === action.cardId
                  return { ...m, actions: m.actions.map(a => a.cardId === action.cardId ? { ...a, status: 'cancelled' } : a) };
              }
              return m;
          });
          saveMessages(newMsgs);
          return newMsgs;
      });
  }, [saveMessages]);

  // 一键清空记忆，防止幻觉
  const handleClear = () => {
    requestConfirmAction({
      message: '确定要清空记忆吗？这会清空之前的聊天上下文。',
      onConfirm: () => {
        const resetMsg = [{ role: 'assistant', content: '记忆已清空。我已经重新加载了您的最新账本底表，我们重新开始吧！', timestamp: new Date().toISOString() }];
        setMessages(resetMsg);
        if (user && db) {
          saveMessages(resetMsg);
        }
      }
    });
  };

  // 删除单条消息：从数组中移除 → 更新 state → 同步 Firestore → 被删内容不再注入 AI 上下文
  const handleDeleteMessage = useCallback((index, e) => {
    if (e?.currentTarget) {
      setConfirmTriggerRect(e.currentTarget.getBoundingClientRect());
    }
    const targetMsg = messages[index];
    const roleLabel = targetMsg?.role === 'user' ? '你的提问' : 'AI 的回复';
    const preview = (targetMsg?.content || '').substring(0, 40).replace(/\n/g, ' ');
    requestConfirmAction({
      message: `确定要删除这条${roleLabel}吗？\n\n"${preview}${(targetMsg?.content || '').length > 40 ? '…' : ''}"\n\n删除后该内容将不再注入 AI 上下文。`,
      onConfirm: () => {
        setMessages(prev => {
          const updated = prev.filter((_, i) => i !== index);
          if (user && db) {
            persistConversation(activeConvIdRef.current, updated)
              .catch(err => console.error('删除消息同步失败:', err));
          }
          return updated;
        });
      }
    });
  }, [messages, user, requestConfirmAction, persistConversation]);

  // 【核心性能修复】使用 useMemo 阻断打字时触发的无效历史消息渲染
  const renderedMessages = useMemo(() => {
    return messages.map((msg, idx) => (
      <div key={idx} className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'} group`}>
        <div className={`flex max-w-[90%] sm:max-w-[90%] ${msg.role === 'user' ? 'flex-row-reverse' : 'flex-row'}`}>
          <div className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 shadow-sm ring-2 ring-white dark:ring-slate-900 ${msg.role === 'user' ? 'bg-blue-500 text-white ml-2 sm:ml-3' : 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300 mr-2 sm:mr-3'}`}>
            {msg.role === 'user' ? <User size={14} /> : <Bot size={15} />}
          </div>
          <div className={`px-4 py-3 text-[15px] leading-relaxed min-w-0 overflow-x-auto custom-scrollbar ${msg.role === 'user' ? 'bg-blue-500 text-white rounded-[1.25rem] shadow-apple-sm' : 'bg-white dark:bg-slate-800 border border-slate-100 dark:border-slate-700/60 rounded-[1.25rem] shadow-apple-sm'}`}>
            {msg.role === 'user' ? msg.content : (
              <>
                <AnswerContractStatus answerContract={msg.answerContract} />
                {renderMarkdown(msg.content, msg.answerContract, msg.reasoning)}
              </>
            )}

            {/* 🌟 核心：遍历 msg.actions 渲染多个卡片 */}
            {msg.isAction && msg.actions && msg.actions.map(action => (
                <ActionCard
                    key={action.cardId}
                    action={action}
                    onConfirm={handleConfirmAction}
                    onCancel={handleCancelAction}
                    todos={todos}
                />
            ))}
            {/* AI 回复分享按钮 */}
            {msg.role === 'assistant' && msg.content && (
              <div className="flex justify-end mt-2 pt-1 border-t border-slate-100 dark:border-slate-700/30">
                <button
                  onClick={() => handleShareAsPDF(msg)}
                  className="flex items-center gap-1 text-[11px] text-slate-400 hover:text-blue-500 dark:hover:text-blue-400 transition-colors px-2 py-1 rounded-md hover:bg-slate-50 dark:hover:bg-slate-700/50"
                >
                  <Share2 size={12} /> 分享PDF
                </button>
              </div>
            )}
          </div>
        </div>
        {/* 消息时间戳 + 删除按钮 — 默认隐藏，鼠标悬浮显示 */}
        <div className={`text-[10px] text-slate-400 dark:text-slate-500 mt-1 px-1 opacity-0 group-hover:opacity-100 transition-opacity duration-200 select-none inline-flex items-center gap-0.5 ${msg.role === 'user' ? 'mr-1' : 'ml-1'}`}>
          <Tooltip content="删除此消息（不再注入AI上下文）">
            <button
              onClick={(e) => { e.stopPropagation(); handleDeleteMessage(idx, e); }}
              aria-label="删除此消息"
              className="p-0.5 rounded-full text-slate-300 hover:text-red-500 hover:bg-red-50 dark:text-slate-500 dark:hover:text-red-400 dark:hover:bg-red-900/30 transition-colors"
            >
              <Trash2 size={11} />
            </button>
          </Tooltip>
          <span>{formatMessageTime(msg.timestamp)}</span>
        </div>
      </div>
    ));
}, [messages, handleCancelAction, handleConfirmAction, handleShareAsPDF, handleDeleteMessage, todos]);

  return (
    <>
      {/* 右下角悬浮入口按钮 — Apple风格 */}
      <button
        onClick={handleOpen}
        aria-label="打开 AI 对话"
        className={`fixed bottom-6 right-6 p-4 bg-blue-500 hover:bg-blue-600 text-white rounded-full shadow-apple-xl transition-all duration-150 ease-spring hover:scale-110 active:scale-95 z-40 ring-4 ring-white/80 dark:ring-slate-900/80 ${showButton ? 'scale-100 opacity-100' : 'scale-0 opacity-0'}`}
      >
        <MessageSquare size={24} />
        <span className="absolute -top-0.5 -right-0.5 w-3.5 h-3.5 bg-red-500 rounded-full border-2 border-white dark:border-slate-900 shadow-sm" />
      </button>

      {/* 遮罩层 + 面板 — FLIP动画 */}
      {isOpen && createPortal(
      <div ref={overlayRef} data-modal-root style={overlayStyle} aria-hidden={ariaHidden} onClick={handleClose} className={isChatClosing ? "pointer-events-none" : ""}>
        <div ref={backdropRef} data-modal-backdrop aria-hidden="true" style={backdropStyle} />
        <div
          ref={node => {
            panelRef.current = node;
            focusRef.current = node;
          }}
          role="dialog"
          aria-modal="true"
          style={panelStyle}
          className="w-full h-[92dvh] sm:h-[98vh] sm:max-w-5xl bg-white dark:bg-slate-900 sm:rounded-[1.25rem] rounded-[1.75rem] shadow-apple-2xl flex flex-col overflow-hidden border border-slate-200/50 dark:border-slate-700/40 safe-top safe-bottom"
          onClick={e => e.stopPropagation()}
        >
          
          {/* 头部 — Apple毛玻璃风格 */}
          <div className="bg-white/80 dark:bg-slate-900/80 backdrop-blur-glass border-b border-slate-200/50 dark:border-slate-700/30 px-4 sm:px-6 py-3.5 sm:py-4 flex justify-between items-center shrink-0">
            <div className="flex items-center">
              <div className="w-8 h-8 bg-blue-500 rounded-[10px] flex items-center justify-center mr-3 shadow-sm">
                <Sparkles size={18} className="text-white" />
              </div>
              <div>
                <span className="font-semibold text-sm sm:text-base text-slate-900 dark:text-white">资产Copilot</span>
                <span className="block text-[11px] text-slate-400 dark:text-slate-500 leading-tight">AI 投资助手</span>
              </div>
            </div>
            <div className="flex items-center space-x-1">
             <Tooltip content="市场机会池">
                <button onClick={openMarketOpportunityPool} aria-label="市场机会池" className="p-2 text-slate-400 hover:text-rose-500 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-900/30 rounded-[0.625rem] transition-colors relative">
                  <Radar size={18} />
                  {getActiveMarketOpportunities(marketOpportunities).length > 0 && (
                    <span className="absolute -top-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-rose-500 text-[9px] font-bold text-white shadow-sm border border-white dark:border-slate-900">
                      {getActiveMarketOpportunities(marketOpportunities).length}
                    </span>
                  )}
                </button>
              </Tooltip>
             <Tooltip content="管理 AI 长期记忆">
                <button onClick={openMemoModal} aria-label="管理 AI 长期记忆" className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-[0.625rem] transition-colors relative">
                  <Brain size={18} />
                  {memos.length > 0 && (
                      <span className="absolute -top-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-red-500 text-[9px] font-bold text-white shadow-sm border border-white dark:border-slate-900">
                          {memos.length}
                      </span>
                  )}
                </button>
              </Tooltip>
              {/* 市场复核历史按钮（手动拉取，无实时监听） */}
              <Tooltip key={`score-tip-${scoringHistory !== null}`} content="市场复核历史">
                <button onClick={(e) => { openScoringHistory(e); loadScoringHistory(); }} aria-label="市场复核历史" className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-[0.625rem] transition-colors relative">
                  <Activity size={18} />
                  {(isScoringLoading || isScoringRefreshing) && <span className="absolute inset-0 flex items-center justify-center"><RefreshCw size={12} className={`animate-spin ${isScoringRefreshing ? 'text-indigo-300' : 'text-indigo-500'}`} /></span>}
                </button>
              </Tooltip>
              {/* 新建对话按钮 */}
              <Tooltip content="新建对话"><button onClick={handleNewConversation} aria-label="新建对话" className="p-2 text-slate-400 hover:text-blue-500 hover:bg-blue-50 dark:hover:bg-blue-900/30 dark:hover:text-blue-400 rounded-[0.625rem] transition-colors"><Plus size={18} /></button></Tooltip>
              {/* 历史对话按钮 */}
              <Tooltip content="切换对话"><button onClick={openConvList} aria-label="切换对话" className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-[0.625rem] transition-colors"><MessageCircle size={18} /></button></Tooltip>
              {/* 清空当前对话 */}
              <Tooltip content="清空当前对话"><button onClick={(e) => { setConfirmTriggerRect(e.currentTarget.getBoundingClientRect()); handleClear(); }} aria-label="清空当前对话" className="p-2 text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-900/30 rounded-[0.625rem] transition-colors"><Trash2 size={18} /></button></Tooltip>
              <button onClick={handleClose} aria-label="关闭 AI 对话" className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-[0.625rem] transition-colors"><X size={18} /></button>
            </div>
          </div>

{/* 🌟 新增：周五例行巡检醒目黄条 */}
          {showInspectionBanner && (
              <div className="bg-amber-50 dark:bg-amber-900/20 border-b border-amber-200/60 dark:border-amber-800/30 px-4 py-2.5 flex items-center justify-between shrink-0 z-10 animate-in slide-in-from-top-2 duration-200">
                  <div className="flex items-center text-amber-800 dark:text-amber-300 text-[13px] sm:text-sm font-medium">
                      距离上次记忆库维护已过一周，建议立即执行例行巡检。
                  </div>
                  <div className="flex items-center space-x-2 shrink-0 ml-2">
                      <button
                          onClick={handleTriggerInspection}
                          className="px-3 py-1.5 bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold rounded-[0.625rem] shadow-sm transition-colors whitespace-nowrap active:scale-[0.97]"
                      >
                          立即巡检
                      </button>
                      <button
                          onClick={() => setShowInspectionBanner(false)}
                          aria-label="关闭巡检提示"
                          className="p-1.5 text-amber-500 hover:bg-amber-100 dark:hover:bg-amber-900/30 hover:text-amber-700 dark:hover:text-amber-300 rounded-[0.625rem] transition-colors"
                      >
                          <X size={16} />
                      </button>
                  </div>
              </div>
          )}

          {/* 消息列表区 */}
          <div
            className="flex-1 overflow-y-auto p-3 sm:p-6 space-y-4 sm:space-y-5 bg-slate-50 dark:bg-slate-900 custom-scrollbar relative"
            onClick={(e) => {
              if (e.target.tagName === 'IMG' && e.target.dataset.zoomable === 'true') {
                setZoomedImage({ src: e.target.src, alt: e.target.alt });
              }
            }}
          >
            
            {/* 🌟 这里直接使用我们缓存好的渲染列表 */}
            {renderedMessages}

            {/* 🌟 按对话显示 loading：切到其他对话自动隐藏，切回自动恢复 */}
            {isLoading && (
              <div className="flex justify-start animate-fade-in-up">
                <div className="flex flex-row max-w-[85%]">
                  <div className="w-7 h-7 rounded-full flex items-center justify-center shrink-0 shadow-sm ring-2 ring-white dark:ring-slate-900 bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300 mr-2 sm:mr-3">
                    {aiStatus?.type === 'tool'
                      ? <Activity size={15} className="animate-pulse" />
                      : <RefreshCw size={15} className="animate-spin" />
                    }
                  </div>
                  <div className="px-4 py-3 bg-white dark:bg-slate-800 border border-slate-100 dark:border-slate-700/60 rounded-[1.25rem] shadow-apple-sm">
                    {aiStatus ? (
                      <div className="flex items-center gap-2">
                        <span className="text-sm text-slate-500 dark:text-slate-400">{aiStatus.label}</span>
                        {aiStatus.type === 'thinking' && (
                          <span className="flex items-center space-x-1">
                            <span className="w-1.5 h-1.5 bg-slate-400 rounded-full animate-bounce-dot" />
                            <span className="w-1.5 h-1.5 bg-slate-400 rounded-full animate-bounce-dot" style={{ animationDelay: '0.2s' }} />
                            <span className="w-1.5 h-1.5 bg-slate-400 rounded-full animate-bounce-dot" style={{ animationDelay: '0.4s' }} />
                          </span>
                        )}
                        {aiStatus.type === 'tool' && (
                          <span className="text-[10px] text-slate-400 bg-slate-100 dark:bg-slate-700 px-1.5 py-0.5 rounded-full font-mono">{aiStatus.round ? 'R' + aiStatus.round : ''}</span>
                        )}
                      </div>
                    ) : (
                      <div className="flex items-center space-x-1">
                        <span className="w-1.5 h-1.5 bg-slate-400 rounded-full animate-bounce-dot" />
                        <span className="w-1.5 h-1.5 bg-slate-400 rounded-full animate-bounce-dot" style={{ animationDelay: '0.2s' }} />
                        <span className="w-1.5 h-1.5 bg-slate-400 rounded-full animate-bounce-dot" style={{ animationDelay: '0.4s' }} />
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* 输入区 — Apple风格 */}
          <div className="p-3 sm:p-4 bg-white/80 dark:bg-slate-900/80 backdrop-blur-glass border-t border-slate-200/50 dark:border-slate-700/30 shrink-0 relative safe-bottom">
            
            {/* 🌟 新增：OCR 引擎切换开关 (仅在选择了附件时显示，保持界面清爽) */}
            {attachment && (
                <div className="absolute -top-[90px] left-6 flex items-center p-1 bg-white dark:bg-slate-800 rounded-[0.875rem] border border-slate-200/60 dark:border-slate-700/40 shadow-apple-md animate-in fade-in">
                    <button
                        onClick={() => setOcrEngine('gemini')}
                        className={`px-3 py-1 text-xs font-medium rounded-[0.625rem] transition-all ${ocrEngine === 'gemini' ? 'bg-slate-100 dark:bg-slate-700 text-blue-600 dark:text-blue-400 shadow-sm' : 'text-slate-500 hover:text-slate-700 dark:text-slate-400'}`}
                    >
                        <Sparkles size={12} className="inline mr-1 mb-0.5"/> Gemini 视觉
                    </button>
                </div>
            )}

            {/* 附件预览区 */}
            {previewUrl && (
                <div className="absolute -top-16 left-6 p-1.5 bg-white dark:bg-slate-800 border border-slate-200/60 dark:border-slate-700/40 rounded-[0.875rem] shadow-apple-md flex items-center animate-in fade-in slide-in-from-bottom-2">
                    <img src={previewUrl} alt="预览" className="h-12 w-12 object-cover rounded-[0.625rem] mr-2" />
                    <div className="flex flex-col mr-2 text-xs">
                        <span className="font-bold text-slate-700 dark:text-slate-200 truncate max-w-[100px]">{attachment?.name}</span>
                        <span className="text-slate-400">{ocrEngine === 'gemini' ? 'Gemini 待命' : 'Deepseek 待命'}</span>
                    </div>
                    <button onClick={removeAttachment} aria-label="移除附件" className="p-1 bg-slate-100 hover:bg-red-100 text-slate-500 hover:text-red-500 dark:bg-slate-700 dark:hover:bg-red-900/30 rounded-full transition-colors">
                        <X size={14} />
                    </button>
                </div>
            )}

            {/* 输入框容器 — Apple pill风格 */}
            <div className="relative flex flex-col bg-slate-100 dark:bg-slate-800 rounded-[1.25rem] border border-slate-200/60 dark:border-slate-700/40 p-2 focus-within:ring-2 focus-within:ring-blue-500/30 focus-within:border-blue-400 transition-all duration-300 ease-spring">
            
              {/* 隐藏的 File Input */}
              <input 
                  type="file" 
                  ref={fileInputRef} 
                  onChange={handleFileChange} 
                  className="hidden" 
                  accept="image/*,application/pdf" 
              />
              
              {/* 1. 上半部分：文字输入区，独占一行 */}
              <textarea
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSend(); }
                  }}
                  placeholder="询问投资建议..."
                  className="w-full max-h-40 min-h-[44px] bg-transparent border-none focus:ring-0 resize-none px-3 py-2 text-sm sm:text-base dark:text-white outline-none custom-scrollbar"
                  rows={1}
              />

              {/* 2. 下半部分：操作底栏 */}
              <div className="flex items-center justify-between mt-1 px-1">

                {/* 左侧：工具功能组 */}
                <div className="flex items-center space-x-1 sm:space-x-1.5">
                  <Tooltip content="上传走势截图或研报">
                    <button onClick={() => fileInputRef.current?.click()} aria-label="上传文件" className="p-2 rounded-[0.625rem] transition-colors text-slate-400 hover:text-slate-600 hover:bg-slate-200 dark:hover:bg-slate-700 dark:text-slate-500">
                      <Paperclip size={18} />
                    </button>
                  </Tooltip>

                  <Tooltip content={enableMacroRadar ? "大盘雷达：已开启" : "大盘雷达：已关闭"}>
                    <button onClick={() => setEnableMacroRadar(!enableMacroRadar)} aria-label={enableMacroRadar ? '关闭大盘雷达' : '开启大盘雷达'} className={`p-2 rounded-[0.625rem] transition-colors ${enableMacroRadar ? 'text-blue-500 bg-blue-50 hover:bg-blue-100 dark:bg-blue-900/30 dark:text-blue-400' : 'text-slate-400 hover:text-slate-600 hover:bg-slate-200 dark:hover:bg-slate-700 dark:text-slate-500'}`}>
                      <Activity size={18} className={enableMacroRadar ? 'animate-pulse' : ''} />
                    </button>
                  </Tooltip>

                  <Tooltip content={useWebSearch ? "联网搜索：已开启" : "联网搜索：已关闭"}>
                    <button onClick={() => setUseWebSearch(!useWebSearch)} aria-label={useWebSearch ? '关闭联网搜索' : '开启联网搜索'} className={`p-2 rounded-[0.625rem] transition-colors ${useWebSearch ? 'text-blue-500 bg-blue-50 hover:bg-blue-100 dark:bg-blue-900/30 dark:text-blue-400' : 'text-slate-400 hover:text-slate-600 hover:bg-slate-200 dark:hover:bg-slate-700 dark:text-slate-500'}`}>
                      <Globe size={18} />
                    </button>
                  </Tooltip>

                  <Tooltip content="AI 参数设置">
                    <button onClick={(e) => { setAiParamsTriggerRect(e.currentTarget.getBoundingClientRect()); setShowAiParams(!showAiParams); }} aria-label="AI 参数设置" className={`p-2 rounded-[0.625rem] transition-colors ${showAiParams ? 'text-purple-500 bg-purple-50 hover:bg-purple-100 dark:bg-purple-900/30 dark:text-purple-400' : 'text-slate-400 hover:text-slate-600 hover:bg-slate-200 dark:hover:bg-slate-700 dark:text-slate-500'}`}>
                      <SlidersHorizontal size={18} />
                    </button>
                  </Tooltip>
                </div>

                <button
                  ref={sendBtnRef}
                  onClick={isLoading ? handleCancelAiRequest : handleSend}
                  disabled={!isLoading && !input.trim() && !attachment}
                  aria-label={isLoading ? '停止 AI 请求' : '发送消息'}
                  className={`p-2.5 text-white rounded-[0.75rem] transition-all duration-200 ease-spring disabled:opacity-40 disabled:cursor-not-allowed shadow-apple-sm active:scale-[0.94] ${isLoading ? 'bg-rose-500 hover:bg-rose-600' : 'bg-blue-500 hover:bg-blue-600'}`}
                >
                  {isLoading ? <X size={18} /> : <Send size={18} />}
                </button>
              </div>

            </div>

          </div>

          {/* AI 战略记忆库弹窗 — Apple风格 */}
          {memoMotion.isOpen && (
            <ModalFrame
              motion={memoMotion}
              focusRef={memoFocusRef}
              onClose={closeMemoModal}
              rootClassName="z-[60]"
              panelClassName="w-full max-w-xl bg-slate-50 dark:bg-slate-900 rounded-[1.25rem] shadow-apple-2xl flex flex-col overflow-hidden border border-slate-200/60 dark:border-slate-700/40"
            >

                <div className="p-4 border-b border-slate-200/60 dark:border-slate-700/40 flex justify-between items-center bg-white dark:bg-slate-800">
                  <h3 className="font-bold flex items-center text-slate-800 dark:text-slate-200">
                      <Brain className="mr-2 text-purple-500" size={20}/>
                      AI 专属战略记忆库
                  </h3>
                  <div className="flex items-center space-x-2">
                      <button
                          onClick={handleTriggerInspection}
                          className="flex items-center px-3 py-1.5 text-xs font-bold bg-indigo-100 text-indigo-700 hover:bg-indigo-200 dark:bg-indigo-900/40 dark:text-indigo-300 rounded-[0.625rem] transition-colors"
                      >
                          <RefreshCw size={14} className="mr-1.5" />
                          例行巡检
                      </button>
                      <button
                        onClick={closeMemoModal}
                        aria-label="关闭 AI 长期记忆"
                        className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-full transition-colors"
                      ><X size={18}/></button>
                  </div>
                </div>

                <div className="p-4 overflow-y-auto max-h-[75vh] space-y-3 custom-scrollbar">
                  {memos.length === 0 ? (
                      <div className="text-center text-slate-400 py-10 flex flex-col items-center">
                          <Brain size={48} className="text-purple-300 dark:text-purple-700 opacity-30 mb-3" />
                          <span>AI 当前的大脑一片空白，没有长期战略记忆。</span>
                      </div>
                  ) : (
                      memos.map(memo => (
                          <div key={memo.id} className="bg-white dark:bg-slate-800 p-4 rounded-[0.875rem] border border-purple-100 dark:border-purple-800/30 shadow-apple-sm relative group transition-all hover:shadow-apple-md">
                              
                              {/* 🌟 判断是否处于编辑模式 */}
                              {editingMemoId === memo.id ? (
                                  <div className="space-y-3">
                                      <div className="text-sm font-bold text-slate-800 dark:text-slate-200">
                                          {memo.targetName} <span className="text-slate-400 font-mono text-xs font-normal">({memo.target})</span>
                                      </div>
                                      
                                      <AppleSelect
                                          value={editMemoForm.decisionType}
                                          onChange={(val) => setEditMemoForm({...editMemoForm, decisionType: val})}
                                          triggerClassName="p-2.5 text-xs font-bold bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700 rounded-[0.75rem] text-slate-700 dark:text-slate-300 focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500"
                                          options={[
                                            { value: 'BUY_STRATEGY', label: 'BUY_STRATEGY (战略看多/底仓)' },
                                            { value: 'WATCH_GRID', label: 'WATCH_GRID (网格震荡/波段)' },
                                            { value: 'HOLD_STRATEGY', label: 'HOLD_STRATEGY (持有观望)' },
                                            { value: 'BLACK_LIST', label: 'BLACK_LIST (黑名单/不碰)' },
                                            { value: 'GLOBAL_MACRO', label: 'GLOBAL_MACRO (宏观大盘定调)' },
                                          ]}
                                      />

                                      <textarea 
                                          value={editMemoForm.coreLogic}
                                          onChange={(e) => setEditMemoForm({...editMemoForm, coreLogic: e.target.value})}
                                          className="w-full p-2.5 text-sm text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-600 rounded-[0.75rem] outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500 min-h-[200px] custom-scrollbar"
                                      />

                                      <div className="flex justify-end space-x-2 pt-1">
                                          <button 
                                              onClick={() => setEditingMemoId(null)}
                                              className="px-3 py-1.5 text-xs text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-[0.625rem] transition-colors"
                                          >
                                              取消
                                          </button>
                                          <button
                                              onClick={() => handleSaveMemoEdit(memo.id)}
                                              className="flex items-center px-3 py-1.5 text-xs font-bold text-white bg-purple-600 hover:bg-purple-700 rounded-[0.625rem] shadow-sm transition-colors active:scale-[0.97]"
                                          >
                                              <Check size={14} className="mr-1" /> 保存修改
                                          </button>
                                      </div>
                                  </div>
                              ) : (
                                  <>
                                      {/* 默认的只读展示模式 */}
                                      {/* 🌟 核心修复：手机端常显(opacity-100)，PC端悬浮(sm:opacity-0)，提升层级(z-10) */}
                                      <div className="absolute top-3 right-3 flex space-x-1.5 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity z-10">
                                          <button 
                                              onClick={() => {
                                                  setEditingMemoId(memo.id);
                                                  setEditMemoForm({ decisionType: memo.decisionType, coreLogic: memo.coreLogic });
                                              }} 
                                              aria-label="编辑战略备忘录"
                                              className="text-slate-500 hover:text-purple-500 bg-slate-100 hover:bg-purple-50 dark:text-slate-400 dark:bg-slate-700/80 dark:hover:bg-purple-900/30 p-2 rounded-[0.625rem] transition-colors shadow-sm active:scale-90"
                                          >
                                              <Edit size={16}/>
                                          </button>
                                          <button 
                                              onClick={(e) => { setConfirmTriggerRect(e.currentTarget.getBoundingClientRect()); handleDeleteMemo(memo.id); }} 
                                              aria-label="删除战略备忘录"
                                              className="text-slate-500 hover:text-red-500 bg-slate-100 hover:bg-red-50 dark:text-slate-400 dark:bg-slate-700/80 dark:hover:bg-red-900/30 p-2 rounded-[0.625rem] transition-colors shadow-sm active:scale-90"
                                          >
                                              <Trash2 size={16}/>
                                          </button>
                                      </div>

                                      {/* 为了防止文字与放大的常显按钮重叠，把 pr-16 扩大到 pr-20 */}
                                      <div className="text-sm font-bold text-slate-800 dark:text-slate-200 mb-1 pr-20">
                                          {memo.targetName} <span className="text-slate-400 font-mono text-xs font-normal">({memo.target})</span>
                                      </div>
                                      <div className="text-xs text-purple-600 dark:text-purple-400 font-bold mb-2 inline-block bg-purple-50 dark:bg-purple-900/30 px-2 py-0.5 rounded-[0.625rem]">
                                          定调方向: {memo.decisionType}
                                      </div>
                                      <div className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed bg-slate-50 dark:bg-slate-900/50 p-2.5 rounded-[0.875rem] border border-purple-100 dark:border-purple-800/50">
                                          {renderMemoText(memo.coreLogic)}
                                      </div>
                                      <div className="text-[10px] text-slate-400 mt-3 text-right">
                                          最后修改于: {new Date(memo.updatedAt).toLocaleString('zh-CN')}
                                      </div>
                                  </>
                              )}
                          </div>
                      ))
                  )}
                </div>
            </ModalFrame>
          )}

          {/* 历史对话弹窗 */}
          {convMotion.isOpen && (
            <ModalFrame
              motion={convMotion}
              focusRef={convFocusRef}
              onClose={closeConvList}
              rootClassName="z-[60]"
              panelClassName="w-full max-w-md max-h-[80vh] bg-white dark:bg-slate-900 rounded-[1.25rem] shadow-apple-2xl flex flex-col overflow-hidden border border-slate-200/60 dark:border-slate-700/40"
            >
                <div className="p-4 border-b border-slate-200/60 dark:border-slate-700/40 flex justify-between items-center bg-white dark:bg-slate-800">
                  <h3 className="font-bold text-slate-800 dark:text-slate-200 text-sm">历史对话</h3>
                    <button onClick={closeConvList} aria-label="关闭历史对话" className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-full transition-colors"><X size={16} /></button>
                </div>
                <div className="flex-1 overflow-y-auto custom-scrollbar">
                  {Object.keys(conversations).length === 0 ? (
                    <div className="p-8 text-center text-sm text-slate-400">暂无历史对话</div>
                  ) : (
                    sortConversationEntries(conversations)
                      .map(([convId, meta]) => (
                        <div
                          key={convId}
                          className={`flex items-center border-b border-slate-100 dark:border-slate-700/30 hover:bg-slate-50 dark:hover:bg-slate-700/50 transition-colors ${convId === activeConvId ? 'bg-blue-50 dark:bg-blue-900/20' : ''}`}
                        >
                          {/* 点击区域：切换对话（改为 div，避免 button 嵌套 button 导致内层按钮不可见） */}
                          <div
                            onClick={() => handleSwitchConversation(convId)}
                            className="flex-1 text-left px-5 py-4 min-w-0 cursor-pointer"
                          >
                            {editingConvId === convId ? (
                              <div className="flex items-center gap-1" onClick={e => e.stopPropagation()}>
                                <input
                                  value={editTitleValue}
                                  onChange={e => setEditTitleValue(e.target.value)}
                                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); handleSaveTitle(convId); } if (e.key === 'Escape') { e.preventDefault(); setEditingConvId(null); } }}
                                  className="flex-1 text-sm font-medium px-2 py-1 rounded-md border border-blue-300 dark:border-blue-600 bg-white dark:bg-slate-700 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                                  autoFocus
                                  onFocus={e => e.target.select()}
                                />
                                <button onClick={(e) => { e.stopPropagation(); handleSaveTitle(convId); }} className="p-1 text-green-500 hover:bg-green-50 dark:hover:bg-green-900/30 rounded shrink-0"><Check size={14} /></button>
                              </div>
                            ) : (
                              <span className={`font-medium text-sm truncate block ${convId === activeConvId ? 'text-blue-600 dark:text-blue-400' : 'text-slate-700 dark:text-slate-300'}`}>{meta.title || '新对话'}</span>
                            )}
                            <div className="text-[11px] text-slate-400 mt-1">{meta.createdAt ? new Date(meta.createdAt).toLocaleString('zh-CN') : ''}</div>
                          </div>
                          {/* 编辑标题按钮 */}
                          <Tooltip content="编辑标题">
                            <button
                              onClick={(e) => { e.stopPropagation(); handleStartEditTitle(convId, meta.title); }}
                              aria-label="编辑对话标题"
                              className="shrink-0 p-2 text-slate-400 hover:text-blue-500 hover:bg-blue-50 dark:hover:bg-blue-900/30 rounded-[0.625rem] transition-colors active:scale-90"
                            ><Edit size={16} /></button>
                          </Tooltip>
                          {/* 删除按钮 — default 对话不可删除 */}
                          {convId !== 'default' && (
                            <Tooltip content="删除对话">
                              <button
                                onClick={(e) => handleDeleteConversation(convId, e)}
                                aria-label="删除对话"
                                className="shrink-0 p-2 mr-2 text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-900/30 rounded-[0.625rem] transition-colors active:scale-90"
                              >
                                <Trash2 size={16} />
                              </button>
                            </Tooltip>
                          )}
                        </div>
                      ))
                  )}
                </div>
            </ModalFrame>
          )}
        </div> {/* 整个聊天框大界面的 div 闭合处 */}
      </div>,
      document.body,
      )}

      {/* AI 参数设置面板 — 毛玻璃效果，fixed 定位在齿轮按钮上方 */}
      {showAiParams && isOpen && (
        <div
          className="fixed z-[70] w-72 bg-white/30 dark:bg-slate-900/30 backdrop-blur-xl rounded-modal border border-slate-200/60 dark:border-slate-700/40 shadow-apple-2xl p-4 animate-spring-up max-h-[70vh] overflow-y-auto custom-scrollbar"
          style={{
            left: aiParamsTriggerRect
              ? Math.min(Math.max(aiParamsTriggerRect.left + aiParamsTriggerRect.width / 2 - 144, 8), window.innerWidth - 296)
              : '50%',
            bottom: aiParamsTriggerRect
              ? window.innerHeight - aiParamsTriggerRect.top + 8
              : '50%',
            transform: aiParamsTriggerRect ? 'none' : 'translate(-50%, 50%)',
          }}
        >
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center">
              <Sparkles size={14} className="text-slate-500 mr-1.5" />
              <span className="text-xs font-bold text-slate-700 dark:text-slate-300">AI 参数设置</span>
            </div>
            <button onClick={() => setShowAiParams(false)} aria-label="关闭 AI 参数设置" className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 p-0.5 rounded-[0.625rem] hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors">
              <X size={14} />
            </button>
          </div>

          {(settings.aiProvider === 'deepseek' || settings.aiProvider === 'siliconflow') && (
            <div className="mb-3 pb-3 border-b border-slate-100 dark:border-slate-700/50">
              <span className="text-[11px] font-bold text-purple-700 dark:text-purple-300 block mb-2">推理深度</span>
              <div className="grid grid-cols-3 gap-1.5">
                {[
                  { id: 'disabled', label: '⚡ 快速', desc: '禁用推理' },
                  { id: 'high', label: '🔍 深度', desc: '平衡推理' },
                  { id: 'max', label: '🧠 极致', desc: '最强推理' },
                ].map(opt => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onSaveSettings({ reasoningEffort: opt.id })}
                    className={`p-2 border rounded-[0.625rem] flex flex-col items-center transition-all duration-200 active:scale-[0.97] text-[10px] leading-tight ${
                      (settings.reasoningEffort || 'max') === opt.id
                        ? 'bg-purple-100 border-purple-400 text-purple-700 dark:bg-purple-900/40 dark:border-purple-500 dark:text-purple-300 shadow-sm'
                        : 'border-slate-200 text-slate-500 hover:bg-slate-50 dark:border-slate-600 dark:text-slate-400 dark:hover:bg-slate-700'
                    }`}
                  >
                    <span className="font-bold text-[11px]">{opt.label}</span>
                    <span className="text-[9px] opacity-70 mt-0.5">{opt.desc}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-3 pb-3 border-b border-purple-100 dark:border-purple-800/50">
            <div>
              <div className="flex items-center justify-between mb-1">
                <span className="text-[11px] font-medium text-purple-700 dark:text-purple-300">Temperature</span>
                <span className="text-[11px] font-mono font-bold text-purple-600 dark:text-purple-400 bg-purple-50 dark:bg-purple-900/30 px-2 py-0.5 rounded-[0.625rem]">{(settings.temperature ?? 0.1).toFixed(2)}</span>
              </div>
              <input type="range" min="0" max="1" step="0.05" value={settings.temperature ?? 0.1}
                onChange={e => onSaveSettings({ temperature: parseFloat(e.target.value) })}
                className="w-full h-1.5 bg-purple-200 dark:bg-purple-700 rounded-full appearance-none cursor-pointer accent-purple-600 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-purple-600 [&::-webkit-slider-thumb]:shadow" />
              <p className="text-[9px] text-purple-500 dark:text-purple-400 mt-0.5">越低越严谨确定，越高越有创造性</p>
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <span className="text-[11px] font-medium text-purple-700 dark:text-purple-300">Top P</span>
                <span className="text-[11px] font-mono font-bold text-purple-600 dark:text-purple-400 bg-purple-50 dark:bg-purple-900/30 px-2 py-0.5 rounded-[0.625rem]">{(settings.topP ?? 0.85).toFixed(2)}</span>
              </div>
              <input type="range" min="0" max="1" step="0.05" value={settings.topP ?? 0.85}
                onChange={e => onSaveSettings({ topP: parseFloat(e.target.value) })}
                className="w-full h-1.5 bg-purple-200 dark:bg-purple-700 rounded-full appearance-none cursor-pointer accent-purple-600 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-purple-600 [&::-webkit-slider-thumb]:shadow" />
              <p className="text-[9px] text-purple-500 dark:text-purple-400 mt-0.5">控制词汇多样性，配合 Temperature 使用</p>
            </div>
          </div>

          <div className="space-y-3 pt-3">
            <div>
              <label className="text-[11px] font-medium text-slate-600 dark:text-slate-300 block mb-1">最大输出 Token</label>
              <AppleSelect value={String(settings.maxOutputTokens || 8192)} onChange={(val) => onSaveSettings({ maxOutputTokens: parseInt(val) })}
                triggerClassName="px-2.5 py-2 text-[11px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-[0.75rem] text-slate-800 dark:text-slate-200 focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500"
                options={[
                  { value: '2048', label: '2,048' },
                  { value: '4096', label: '4,096' },
                  { value: '8192', label: '8,192 (默认)' },
                  { value: '16384', label: '16,384' },
                ]}
              />
              <p className="text-[9px] text-slate-400 dark:text-slate-500 mt-0.5">限制 AI 单次回复最大输出，防止过量消耗</p>
            </div>
            <div>
              <label className="text-[11px] font-medium text-slate-600 dark:text-slate-300 block mb-1">上下文窗口</label>
              <AppleSelect value={String(settings.maxHistoryMessages || 20)} onChange={(val) => onSaveSettings({ maxHistoryMessages: parseInt(val) })}
                triggerClassName="px-2.5 py-2 text-[11px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-[0.75rem] text-slate-800 dark:text-slate-200 focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500"
                options={[
                  { value: '5', label: '5 条' },
                  { value: '10', label: '10 条' },
                  { value: '20', label: '20 条 (默认)' },
                  { value: '30', label: '30 条' },
                ]}
              />
              <p className="text-[9px] text-slate-400 dark:text-slate-500 mt-0.5">更大的窗口让 AI 记住更多，但消耗更多 Token</p>
            </div>
            <div>
              <label className="text-[11px] font-medium text-slate-600 dark:text-slate-300 block mb-1">工具调用最大轮次</label>
              <AppleSelect value={String(settings.maxToolLoops || 6)} onChange={(val) => onSaveSettings({ maxToolLoops: parseInt(val) })}
                triggerClassName="px-2.5 py-2 text-[11px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-[0.75rem] text-slate-800 dark:text-slate-200 focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500"
                options={[
                  { value: '2', label: '2 轮' },
                  { value: '4', label: '4 轮' },
                  { value: '6', label: '6 轮 (默认)' },
                ]}
              />
              <p className="text-[9px] text-slate-400 dark:text-slate-500 mt-0.5">更多轮次 = 更深研究，更高 API 调用费用</p>
            </div>
          </div>
        </div>
      )}
      {/* 市场复核历史查看面板（手动拉取，按需展示） — Apple FLIP 动画 */}
      {scoringMotion.isOpen && (
        <ModalFrame
          motion={scoringMotion}
          focusRef={scoringFocusRef}
          onClose={closeScoringHistory}
          rootClassName="z-[65]"
          panelClassName="w-full max-w-lg max-h-[80vh] bg-white dark:bg-slate-900 rounded-[1.25rem] shadow-apple-2xl flex flex-col overflow-hidden border border-slate-200/60 dark:border-slate-700/40"
          portal
        >
            <div className="p-4 border-b border-slate-200/60 dark:border-slate-700/40 flex justify-between items-center bg-white dark:bg-slate-800 shrink-0">
              <h3 className="font-bold flex items-center text-slate-800 dark:text-slate-200 text-sm">
                <Activity className="mr-2 text-indigo-500" size={18} />
                市场复核历史
                {isScoringRefreshing && <span className="ml-2 text-[10px] font-normal text-indigo-400 flex items-center gap-1"><RefreshCw size={10} className="animate-spin" />刷新中</span>}
              </h3>
              <button onClick={closeScoringHistory} aria-label="关闭市场复核历史" className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-full transition-colors">
                <X size={18} />
              </button>
            </div>
            <div className="p-4 overflow-y-auto custom-scrollbar space-y-3">
              {isScoringLoading ? (
                <div className="text-center text-slate-400 py-12 text-sm min-h-[200px] flex flex-col items-center justify-center"><RefreshCw size={20} className="animate-spin mx-auto mb-2 text-indigo-500" />加载中...</div>
              ) : (scoringHistory || []).length === 0 ? (
                <div className="text-center text-slate-400 py-8 text-sm">暂无市场复核记录</div>
              ) : (
                (scoringHistory || []).map(s => {
                  const assessment = s.decisionSummary || buildMarketReviewDigest(s);
                  const isDegradedReview = s.reviewType === 'DEGRADED_ATTEMPT';
                  return (
                  <div key={s.id} className="bg-slate-50 dark:bg-slate-800/50 rounded-[0.875rem] p-3.5 border border-slate-100 dark:border-slate-700/30">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-xs font-bold text-slate-500 dark:text-slate-400">{s.date}{s.createdAt ? ` · ${new Date(s.createdAt).toLocaleString("zh-CN", {month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"})}` : ""}</span>
                      <div className="flex items-center gap-1.5">
                        {s.equity && (
                          <span className="text-xs font-mono font-bold px-2 py-0.5 rounded-full"
                            style={{
                              backgroundColor: s.equity.final >= 50 ? 'rgba(52,199,89,0.15)' : s.equity.final >= 35 ? 'rgba(0,122,255,0.15)' : s.equity.final >= 20 ? 'rgba(255,149,0,0.15)' : 'rgba(255,59,48,0.15)',
                              color: s.equity.final >= 50 ? '#34C759' : s.equity.final >= 35 ? '#007AFF' : s.equity.final >= 20 ? '#FF9500' : '#FF3B30'
                            }}>
                            权益{s.equity.final}分
                          </span>
                        )}
                        {s.bond && (
                          <span className="text-xs font-mono font-bold px-2 py-0.5 rounded-full"
                            style={{
                              backgroundColor: s.bond.final >= 50 ? 'rgba(52,199,89,0.15)' : s.bond.final >= 35 ? 'rgba(0,122,255,0.15)' : s.bond.final >= 20 ? 'rgba(255,149,0,0.15)' : 'rgba(255,59,48,0.15)',
                              color: s.bond.final >= 50 ? '#34C759' : s.bond.final >= 35 ? '#007AFF' : s.bond.final >= 20 ? '#FF9500' : '#FF3B30'
                            }}>
                            固收{s.bond.final}分
                          </span>
                        )}
                      </div>
                    </div>
                    {assessment && (
                        <div className="mb-2.5 rounded-xl border border-indigo-100 bg-indigo-50/60 p-2.5 text-[11px] text-slate-600 dark:border-indigo-900/40 dark:bg-indigo-950/20 dark:text-slate-300">
                          <div className="flex flex-wrap items-center gap-1.5 font-medium text-indigo-700 dark:text-indigo-300">
                          <span>{isDegradedReview ? '证据不足尝试' : s.reviewType === 'INTRADAY_ALERT' ? '盘中预警' : '收盘正式复核'}</span>
                          {isDegradedReview ? (
                            <span>· 仅供复盘，未形成正式许可</span>
                          ) : (
                            <>
                              <span>市场许可 {assessment.permission || '未知'}</span>
                              <span>· 上限 {assessment.equityCeilingPct ?? '?'}%</span>
                              <span>· 新增风险 {assessment.allowNewRisk ? '允许' : '暂停'}</span>
                              {assessment.currentEquityPct != null && <span>· 当前 {assessment.currentEquityPct}%</span>}
                            </>
                          )}
                        </div>
                        {assessment.dataAsOf && <div className="mt-1 text-[10px] text-slate-400">数据截至 {assessment.dataAsOf}</div>}
                        {!isDegradedReview && (
                          <div className="mt-2 grid grid-cols-2 gap-2">
                            <div className="rounded-lg bg-white/70 p-2 dark:bg-slate-900/40">
                              <div className="font-medium">7日 {assessment.outlook7d?.scenario || '未记录'} · {assessment.outlook7d?.confidence || '?'}</div>
                              <div className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">{assessment.outlook7d?.rationale || '无理由记录'}</div>
                            </div>
                            <div className="rounded-lg bg-white/70 p-2 dark:bg-slate-900/40">
                              <div className="font-medium">20日 {assessment.outlook20d?.scenario || '未记录'} · {assessment.outlook20d?.confidence || '?'}</div>
                              <div className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">{assessment.outlook20d?.rationale || '无理由记录'}</div>
                            </div>
                          </div>
                        )}
                        {!isDegradedReview && assessment.entryPlaybook && (
                          <div className="mt-2 rounded-lg border border-amber-200/70 bg-amber-50/70 p-2 dark:border-amber-900/40 dark:bg-amber-950/20">
                            <div className="font-medium text-amber-800 dark:text-amber-300">入场剧本 · {assessment.entryPlaybook.posture || '未记录'}</div>
                            <div className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">不追高：{assessment.entryPlaybook.noChaseRule || '未记录'}</div>
                            <div className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">下次复核：{assessment.entryPlaybook.nextReviewTrigger || '未记录'}</div>
                            {Array.isArray(assessment.entryPlaybook.plans) && assessment.entryPlaybook.plans.length > 0 && (
                              <div className="mt-1.5 space-y-1 text-[10px] leading-relaxed text-slate-600 dark:text-slate-300">
                                {assessment.entryPlaybook.plans.map((plan, planIndex) => (
                                  <div key={`${plan.target || 'plan'}-${planIndex}`} className="rounded-md bg-white/70 p-1.5 dark:bg-slate-900/40">
                                    <span className="font-medium">{plan.target || '未指定标的'} · {plan.action || 'WAIT'}</span>
                                    <span>｜窗口：{plan.entryWindow || '未记录'}</span>
                                    <span>｜触发：{plan.trigger || '未记录'}</span>
                                    <span>｜金额：{plan.amountPlan || '未记录'}</span>
                                    <span>｜失效：{plan.invalidation || '未记录'}</span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                        <div className="mt-2 space-y-1 text-[10px] leading-relaxed text-slate-500 dark:text-slate-400">
                          {assessment.evidence && <div><span className="font-medium text-slate-600 dark:text-slate-300">已用证据：</span>{assessment.evidence}</div>}
                          <div><span className="font-medium text-slate-600 dark:text-slate-300">反证：</span>{assessment.counterEvidence || '未记录'}</div>
                          <div><span className="font-medium text-slate-600 dark:text-slate-300">数据缺口：</span>{assessment.dataGaps || '未记录'}</div>
                          {isDegradedReview ? (
                            <div><span className="font-medium text-slate-600 dark:text-slate-300">正式许可：</span>未生成；补齐上述证据后重新复核</div>
                          ) : (
                            <div><span className="font-medium text-slate-600 dark:text-slate-300">上次正式许可：</span>{s.previousPermission || 'NONE'}{s.permissionChanged ? ' → 本次已变更' : ' · 本次维持'}</div>
                          )}
                          <div><span className="font-medium text-slate-600 dark:text-slate-300">变化原因：</span>{s.changeReason || '未记录'}</div>
                          <div><span className="font-medium text-slate-600 dark:text-slate-300">触发条件：</span>{assessment.changeTriggers || '未记录'}</div>
                          {s.outcomes?.t7?.status === 'READY' && (
                            <div><span className="font-medium text-slate-600 dark:text-slate-300">T+7 实际：</span>{s.outcomes.t7.returnPct >= 0 ? '+' : ''}{s.outcomes.t7.returnPct}% · 最大回撤 {s.outcomes.t7.maxDrawdownPct}% · 需人工复盘</div>
                          )}
                          {s.outcomes?.t20?.status === 'READY' && (
                            <div><span className="font-medium text-slate-600 dark:text-slate-300">T+20 实际：</span>{s.outcomes.t20.returnPct >= 0 ? '+' : ''}{s.outcomes.t20.returnPct}% · 最大回撤 {s.outcomes.t20.maxDrawdownPct}% · 需人工复盘</div>
                          )}
                          {Array.isArray(assessment.evidenceSources) && assessment.evidenceSources.length > 0 && (
                            <div><span className="font-medium text-slate-600 dark:text-slate-300">来源：</span>{assessment.evidenceSources.map(item => `${item.source || '未知'}@${item.asOf || '未知'}`).join('；')}</div>
                          )}
                        </div>
                      </div>
                    )}
                    {s.equity && (
                      <>
                        <div className="text-[10px] text-slate-400 mb-1 font-medium tracking-wide">📈 权益打分</div>
                        <div className="grid grid-cols-3 gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 mb-1.5">
                          <span>F1 宏观赔率: <b className="text-slate-700 dark:text-slate-300">{s.equity.F1}</b></span>
                          <span>F2 微观反转: <b className="text-slate-700 dark:text-slate-300">{s.equity.F2}</b></span>
                          <span>F3 量能验证: <b className="text-slate-700 dark:text-slate-300">{s.equity.F3}</b></span>
                          <span>F4 跨资产: <b className="text-slate-700 dark:text-slate-300">{s.equity.F4}</b></span>
                          <span>因子总分: <b className="text-slate-700 dark:text-slate-300">{s.equity.totalRaw}</b></span>
                          <span>动量修正: <b className={s.equity.momentum > 0 ? 'text-green-500' : s.equity.momentum < 0 ? 'text-red-500' : 'text-slate-500'}>{s.equity.momentum >= 0 ? '+' : ''}{s.equity.momentum ?? 0}</b></span>
                        </div>
                        {(s.equity.turnoverYi || s.equity.f3Flags) && (
                          <div className="text-[10px] text-slate-400 mt-1 leading-relaxed">
                            {s.equity.turnoverYi && <span>📊 成交{s.equity.turnoverYi}亿 ↑{s.equity.upCount ?? '?'}/↓{s.equity.downCount ?? '?'}</span>}
                            {s.equity.volumeRatio && <span className="ml-2">量比{s.equity.volumeRatio.toFixed(1)}</span>}
                            {s.equity.f3Flags && <span className="ml-2 text-amber-500">🏷 {s.equity.f3Flags}</span>}
                          </div>
                        )}
                      </>
                    )}
                    {s.bond && (
                      <>
                        <div className="text-[10px] text-slate-400 mb-1 font-medium tracking-wide">📉 固收打分</div>
                        <div className="grid grid-cols-2 gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 mb-1.5">
                          <span>F1 利率水位: <b className="text-slate-700 dark:text-slate-300">{s.bond.F1}</b></span>
                          <span>F2 股债跷跷板: <b className="text-slate-700 dark:text-slate-300">{s.bond.F2}</b></span>
                          <span>因子总分: <b className="text-slate-700 dark:text-slate-300">{s.bond.totalRaw}</b></span>
                          <span>动量修正: <b className={s.bond.momentum > 0 ? 'text-green-500' : s.bond.momentum < 0 ? 'text-red-500' : 'text-slate-500'}>{s.bond.momentum >= 0 ? '+' : ''}{s.bond.momentum ?? 0}</b></span>
                        </div>
                      </>
                    )}
                  </div>
                  );
                })
              )}
            </div>
        </ModalFrame>
      )}

      {/* 图片放大查看器 */}
      {zoomedImage && (
        <ImageModal
          src={zoomedImage.src}
          alt={zoomedImage.alt}
          onClose={() => setZoomedImage(null)}
        />
      )}

      <MarketOpportunityPool
        opportunities={marketOpportunities}
        isOpen={isMarketOpportunityPoolOpen}
        onClose={closeMarketOpportunityPool}
        triggerRect={marketOpportunityTriggerRect}
        openRequest={marketOpportunityOpenRequest}
        speed={settings.animationSpeed || 1.0}
      />

      {/* 自定义确认弹窗 */}
      {confirmAction && (
        <AnimatedModal onClose={() => setConfirmAction(null)} triggerRect={confirmTriggerRect} speed={settings.animationSpeed || 1.0} openRequest={confirmOpenRequest}>
          {(close) => (
            <div className="bg-white dark:bg-slate-900 rounded-[0.875rem] shadow-apple-2xl p-5 mx-4 max-w-sm w-full border border-slate-200/60 dark:border-slate-700/40" onClick={e => e.stopPropagation()}>
              <p className="text-sm text-slate-700 dark:text-slate-300 mb-4">{confirmAction.message}</p>
              <div className="flex justify-end space-x-2">
                <button onClick={close} className="px-4 py-2 rounded-[0.625rem] text-sm text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors">取消</button>
                <button onClick={() => { confirmAction.onConfirm(); close(); }} className="px-4 py-2 rounded-[0.625rem] text-sm font-medium text-white bg-blue-500 hover:bg-blue-600 active:scale-[0.97] transition-all">确认</button>
            </div>
          </div>
          )}
          </AnimatedModal>
        )}

    </>
  );
};
