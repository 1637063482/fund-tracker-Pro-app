// AI 分析历史报告 Hook
import { useCallback, useEffect, useState } from 'react';
import { analysisReportsDao } from '../services/firestoreDao';
import { db } from '../config/firebase';

const buildReportId = (kind, key) => kind === 'portfolio'
  ? 'portfolio'
  : `${kind}_${encodeURIComponent(String(key))}`;

export function useAnalysisReports(user) {
  const [reportState, setReportState] = useState({ ownerId: null, reports: {} });

  useEffect(() => {
    if (!user || !db) {
      return undefined;
    }

    const ownerId = user.uid;
    const unsubscribe = analysisReportsDao.getAll(ownerId, (reports) => {
      setReportState({ ownerId, reports });
    });
    return () => unsubscribe?.();
  }, [user]);

  const getReport = useCallback((kind, key) => {
    if (!kind || key === null || key === undefined || key === '') return null;
    const reports = reportState.ownerId === user?.uid ? reportState.reports : {};
    return reports[buildReportId(kind, key)] || null;
  }, [reportState, user?.uid]);

  const saveReport = useCallback(async (kind, key, text) => {
    if (!user || !db || !kind || key === null || key === undefined || key === '' || typeof text !== 'string' || !text.trim()) {
      return false;
    }

    try {
      await analysisReportsDao.save(user.uid, buildReportId(kind, key), {
        kind,
        key: String(key),
        text,
        generatedAt: new Date().toISOString(),
      });
      return true;
    } catch (error) {
      console.error('保存 AI 分析历史报告失败:', error);
      return false;
    }
  }, [user]);

  return { getReport, saveReport };
}
