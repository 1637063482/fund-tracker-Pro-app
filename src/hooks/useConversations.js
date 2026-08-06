// Hook: Conversation management extracted from PortfolioChat.jsx
import { useState, useEffect, useCallback, useRef } from 'react';
import { doc, setDoc, onSnapshot, query, collection, deleteDoc } from 'firebase/firestore';
import { db, appId } from '../config/firebase';
import { buildConversationPatch, formatNewConversationTitle, getConversationTitle, isConversationTitleLocked, selectLastActiveConversation } from '../utils/conversationMeta';

export function useConversations(user, settings) {
  const [conversations, setConversations] = useState({});
  const [activeConvId, setActiveConvId] = useState('default');
  const conversationsRef = useRef(conversations);
  const hydratedRef = useRef(false);
  const [loadingConvs, setLoadingConvs] = useState({});
  const [showConvList, setShowConvList] = useState(false);
  const [convListTriggerRect, setConvListTriggerRect] = useState(null);
  const [isConvListOpening, setIsConvListOpening] = useState(true);
  const [isConvListClosing, setIsConvListClosing] = useState(false);
  const [editingConvId, setEditingConvId] = useState(null);
  const [editTitleValue, setEditTitleValue] = useState('');
  const [showButton, setShowButton] = useState(true);

  useEffect(() => {
    conversationsRef.current = conversations;
  }, [conversations]);

  const convListFlip = convListTriggerRect ? {
    tx: convListTriggerRect.left + convListTriggerRect.width / 2 - window.innerWidth / 2,
    ty: convListTriggerRect.top + convListTriggerRect.height / 2 - window.innerHeight / 2,
    scale: Math.max(convListTriggerRect.width / 600, 0.12)
  } : null;

  // Load conversations list
  useEffect(() => {
    if (!user || !db) return;
    hydratedRef.current = false;
    const convsRef = collection(db, 'artifacts', appId, 'users', user.uid, 'chat_convs');
    const unsub = onSnapshot(query(convsRef), (snapshot) => {
      const list = {};
      snapshot.forEach(docSnap => {
        const d = docSnap.data();
        if (d.messages?.length > 0 || d.title || d.createdAt) {
          const messages = d.messages || [];
          const lastUserMsg = [...messages].reverse().find(m => m.role === 'user');
          const convTitle = docSnap.id === 'default'
            ? '默认对话'
            : getConversationTitle(messages, d);
          list[docSnap.id] = {
            title: convTitle,
            titleLocked: isConversationTitleLocked(d),
            createdAt: d.createdAt || '',
            lastActiveAt: d.lastActiveAt || [...messages].reverse().find(message => message?.timestamp)?.timestamp || d.updatedAt || d.createdAt || '',
            lastMessage: lastUserMsg?.content || ''
          };
        }
      });
      if (!list.default) {
        list.default = { title: '默认对话', titleLocked: true, createdAt: '', lastActiveAt: '', lastMessage: '' };
      }
      if (!hydratedRef.current) {
        const restoredConvId = selectLastActiveConversation(list);
        setActiveConvId(restoredConvId);
        hydratedRef.current = true;
      }
      setConversations(list);
    }, (err) => {
      console.error('加载对话列表失败:', err);
      setConversations(prev => {
        if (!prev.default) return { ...prev, default: { title: '默认对话', titleLocked: true, createdAt: '', lastActiveAt: '', lastMessage: '' } };
        return prev;
      });
      if (!hydratedRef.current) {
        setActiveConvId('default');
        hydratedRef.current = true;
      }
    });
    return () => unsub();
  }, [user]);

  const isLoading = !!loadingConvs[activeConvId];

  const setConvLoading = useCallback((convId, loading) => {
    setLoadingConvs(prev => {
      if (loading) return { ...prev, [convId]: true };
      const next = { ...prev };
      delete next[convId];
      return next;
    });
  }, []);

  const handleStartEditTitle = useCallback((convId, currentTitle) => {
    setEditingConvId(convId);
    setEditTitleValue(currentTitle || '');
  }, []);

  const handleSaveTitle = useCallback(async (convId) => {
    const newTitle = editTitleValue.trim();
    if (newTitle && user && db) {
      const timestamp = new Date().toISOString();
      const nextMetadata = {
        ...(conversationsRef.current[convId] || {}),
        title: newTitle,
        titleLocked: true,
        lastActiveAt: timestamp,
        lastMessage: newTitle
      };
      conversationsRef.current = { ...conversationsRef.current, [convId]: nextMetadata };
      setConversations(prev => ({ ...prev, [convId]: { ...(prev[convId] || {}), ...nextMetadata } }));
      await setDoc(doc(db, 'artifacts', appId, 'users', user.uid, 'chat_convs', convId), {
        title: newTitle,
        titleLocked: true,
        lastActiveAt: timestamp
      }, { merge: true })
        .catch(err => console.warn('更新对话标题失败:', err));
    }
    setEditingConvId(null);
  }, [editTitleValue, user]);

  const handleNewConversation = useCallback(() => {
    const newId = 'conv_' + Date.now();
    const createdAt = new Date().toISOString();
    const title = formatNewConversationTitle(new Date(createdAt));
    const metadata = { title, titleLocked: false, createdAt, lastActiveAt: createdAt, lastMessage: '' };
    conversationsRef.current = { ...conversationsRef.current, [newId]: metadata };
    setConversations(prev => ({ ...prev, [newId]: metadata }));
    setActiveConvId(newId);
    setShowConvList(false);
    try {
      setDoc(doc(db, 'artifacts', appId, 'users', user.uid, 'chat_convs', newId), {
        messages: [], title, titleLocked: false, createdAt, lastActiveAt: createdAt
      });
    } catch (e) { console.warn('创建对话文档失败:', e); }
  }, [user]);

  const handleSwitchConversation = useCallback((convId) => {
    setActiveConvId(convId);
    const timestamp = new Date().toISOString();
    const metadata = { ...(conversationsRef.current[convId] || {}), lastActiveAt: timestamp };
    conversationsRef.current = { ...conversationsRef.current, [convId]: metadata };
    setConversations(prev => ({ ...prev, [convId]: { ...(prev[convId] || {}), ...metadata } }));
    if (user && db) {
      setDoc(doc(db, 'artifacts', appId, 'users', user.uid, 'chat_convs', convId), { lastActiveAt: timestamp }, { merge: true });
    }
    setShowConvList(false);
  }, [user]);

  const handleDeleteConversation = useCallback(async (convId) => {
    if (!user || !db) return;
    try {
      await deleteDoc(doc(db, 'artifacts', appId, 'users', user.uid, 'chat_convs', convId));
      if (convId === activeConvId) {
        setActiveConvId('default');
      }
    } catch (err) {
      console.error('删除对话失败:', err);
    }
  }, [user, activeConvId]);

  const persistConversation = useCallback((convId, msgs) => {
    if (!user || !db) return Promise.resolve();
    const ref = doc(db, 'artifacts', appId, 'users', user.uid, 'chat_convs', convId);
    const payload = buildConversationPatch(msgs, conversationsRef.current[convId] || {});
    const nextMetadata = {
      ...(conversationsRef.current[convId] || {}),
      title: payload.title,
      titleLocked: payload.titleLocked,
      createdAt: payload.createdAt,
      lastActiveAt: payload.lastActiveAt,
      lastMessage: payload.title
    };
    conversationsRef.current = { ...conversationsRef.current, [convId]: nextMetadata };
    setConversations(prev => ({ ...prev, [convId]: { ...(prev[convId] || {}), ...nextMetadata } }));
    return setDoc(ref, payload, { merge: true });
  }, [user]);

  return {
    conversations, setConversations,
    activeConvId, setActiveConvId,
    loadingConvs, setConvLoading, isLoading,
    showConvList, setShowConvList,
    convListTriggerRect, setConvListTriggerRect,
    isConvListOpening, setIsConvListOpening,
    isConvListClosing, setIsConvListClosing,
    editingConvId, setEditingConvId,
    editTitleValue, setEditTitleValue,
    handleStartEditTitle, handleSaveTitle,
    handleNewConversation, handleSwitchConversation, handleDeleteConversation,
    persistConversation, showButton, setShowButton,
    convListFlip
  };
}

