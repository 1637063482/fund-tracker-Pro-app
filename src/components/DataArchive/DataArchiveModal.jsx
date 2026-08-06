// 数据归档中心弹窗：获取、确认保存并查看市场数据详情
import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  CloudOff,
  Database,
  Download,
  Eye,
  FileText,
  RefreshCw,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import { AnimatedModal } from '../UI/AnimatedModal';
import { MarketDataDetail } from './MarketDataDetail';
import {
  getArchiveKindLabel,
  getArchiveRecordSubject,
  getFocusedArchiveRecords,
  sortArchiveRecords,
} from '../../services/dataArchive';
import { expandMarketArchiveRecords } from './marketDetail';

const STATUS_LABELS = {
  READY: '可用',
  DEGRADED: '降级',
  MISSING: '缺失',
  DISABLED: '未启用',
  STALE: '过期',
  ERROR: '失败',
};

const DETAIL_KINDS = new Set([
  'market', 'market-index', 'quant-market', 'archive-market', 'worker-market-quote', 'quant-breadth', 'archive-breadth',
  'worker-intraday', 'worker-kline-day', 'worker-kline-week', 'worker-kline-month',
  'quant-turnover', 'archive-turnover', 'worker-turnover', 'quant-northbound', 'archive-northbound', 'worker-northbound',
  'quant-macro', 'archive-macro', 'worker-macro', 'quant-sectorflow', 'archive-sectorflow', 'quant-sector-flow', 'worker-sector-flow',
]);

const statusClass = (status) => ({
  READY: 'bg-green-50 text-green-700 border-green-200 dark:bg-green-900/20 dark:text-green-300 dark:border-green-800/50',
  DEGRADED: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-900/20 dark:text-amber-300 dark:border-amber-800/50',
  MISSING: 'bg-red-50 text-red-700 border-red-200 dark:bg-red-900/20 dark:text-red-300 dark:border-red-800/50',
  DISABLED: 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
  STALE: 'bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-900/20 dark:text-orange-300 dark:border-orange-800/50',
  ERROR: 'bg-red-50 text-red-700 border-red-200 dark:bg-red-900/20 dark:text-red-300 dark:border-red-800/50',
}[status] || 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700');

const formatDateTime = (value) => {
  if (!value) return '暂无';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString('zh-CN', { hour12: false });
};

const QualityBadge = ({ status }) => (
  <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${statusClass(status)}`}>
    {STATUS_LABELS[status] || status || '未知'}
  </span>
);

const getRecordListTitle = (record) => {
  const subject = getArchiveRecordSubject(record);
  if (record.kind === 'market-index') return subject || '指数数据';
  if (record.kind === 'worker-intraday') return `${subject || '指数'} · 分时数据`;
  if (record.kind === 'worker-kline-day') return `${subject || '指数'} · 日K线`;
  if (record.kind === 'worker-kline-week') return `${subject || '指数'} · 周K线`;
  if (record.kind === 'worker-kline-month') return `${subject || '指数'} · 月K线`;
  return getArchiveKindLabel(record.kind).zh;
};

const ArchiveRecordDetailModal = ({ record, records, onClose, triggerRect, speed, openRequest }) => {
  const subject = getArchiveRecordSubject(record);
  const kindLabel = getArchiveKindLabel(record.kind).zh;
  const title = ['market-index', 'worker-intraday', 'worker-kline-day', 'worker-kline-week', 'worker-kline-month'].includes(record.kind) && subject
    ? subject
    : kindLabel;

  return (
    <AnimatedModal
      onClose={onClose}
      triggerRect={triggerRect}
      speed={speed}
      openRequest={openRequest}
      zIndex={70}
      className="bg-white dark:bg-slate-900 rounded-[1.25rem] shadow-apple-2xl w-full max-w-4xl mx-3 sm:mx-5 overflow-hidden flex flex-col max-h-[88vh] border border-slate-200/60 dark:border-slate-700/40"
    >
      {(close) => (
        <div role="dialog" aria-modal="true" aria-labelledby="archive-record-detail-title" className="flex min-h-0 flex-col">
          <div className="flex items-center justify-between border-b border-slate-200/60 bg-white/90 p-4 backdrop-blur-glass dark:border-slate-700/40 dark:bg-slate-900/90 sm:p-5">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[0.75rem] bg-blue-50 text-blue-500 dark:bg-blue-900/30 dark:text-blue-300"><FileText size={18} /></div>
              <div className="min-w-0">
                <h2 id="archive-record-detail-title" className="truncate text-base font-bold text-slate-900 dark:text-white">{title}</h2>
                <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">{title === kindLabel ? '' : kindLabel}</p>
              </div>
            </div>
            <button type="button" onClick={close} aria-label="关闭数据记录详情" className="rounded-full p-2 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 active:scale-90 dark:hover:bg-slate-800 dark:hover:text-slate-200"><X size={19} /></button>
          </div>
          <div className="min-h-0 flex-1 overflow-auto bg-slate-50 p-4 custom-scrollbar dark:bg-slate-950/70 sm:p-5">
            <MarketDataDetail records={records} />
          </div>
          <div className="flex items-center justify-between border-t border-slate-200/60 bg-white/90 px-4 py-3 text-xs text-slate-400 dark:border-slate-700/40 dark:bg-slate-900/90 sm:px-5">
            <span>{getArchiveKindLabel(record.kind).zh}</span>
            <button type="button" onClick={close} className="rounded-full bg-blue-500 px-3 py-1.5 font-semibold text-white transition-colors hover:bg-blue-600">完成</button>
          </div>
        </div>
      )}
    </AnimatedModal>
  );
};

export const DataArchiveModal = ({
  onClose,
  onCloseStart,
  onOpenComplete,
  triggerRect,
  speed = 1,
  openRequest = 0,
  archiveState,
  onFetch,
  onSave,
  onLoadDay,
  onDeleteDay,
  onExport,
  onOpenTrend = () => {},
}) => {
  const [detailRecord, setDetailRecord] = useState(null);
  const [detailTriggerRect, setDetailTriggerRect] = useState(null);
  const [detailOpenRequest, setDetailOpenRequest] = useState(0);
  const [deleteDayKey, setDeleteDayKey] = useState(null);
  const [deleteTriggerRect, setDeleteTriggerRect] = useState(null);
  const [deleteOpenRequest, setDeleteOpenRequest] = useState(0);
  const [deletingDay, setDeletingDay] = useState(false);
  const state = archiveState || {};
  const manifest = state.manifest || {};
  const records = state.records;
  const previewRecords = state.previewRecords;
  const days = state.days || [];
  const archiveViewMode = state.archiveViewMode || (previewRecords.length > 0 ? 'preview' : 'history');
  const hasPreview = archiveViewMode === 'preview' && (previewRecords?.length || 0) > 0;
  const visibleRecords = useMemo(() => {
    // 先按原始归档记录筛选最新版本，再展开指数明细，避免每次渲染处理全部历史市场记录。
    const sourceRecords = archiveViewMode === 'preview' ? (previewRecords || []) : (records || []);
    const focusedRecords = getFocusedArchiveRecords(sourceRecords);
    return sortArchiveRecords(expandMarketArchiveRecords(focusedRecords)
      .filter(record => DETAIL_KINDS.has(record.kind)));
  }, [archiveViewMode, previewRecords, records]);
  const visibleStatusCounts = useMemo(() => visibleRecords.reduce((counts, record) => {
    const status = String(record.status || 'MISSING').toUpperCase();
    if (status === 'READY') counts.READY += 1;
    else if (status === 'DEGRADED' || status === 'STALE') counts.DEGRADED += 1;
    else counts.MISSING += 1;
    return counts;
  }, { READY: 0, DEGRADED: 0, MISSING: 0 }), [visibleRecords]);
  const hasRecords = visibleRecords.length > 0;

  const openRecordDetail = (record, event) => {
    setDetailTriggerRect(event.currentTarget.getBoundingClientRect());
    setDetailRecord(record);
    setDetailOpenRequest(request => request + 1);
  };

  const requestDeleteDay = (dayKey, event) => {
    event.stopPropagation();
    setDeleteTriggerRect(event.currentTarget.getBoundingClientRect());
    setDeleteDayKey(dayKey);
    setDeleteOpenRequest(request => request + 1);
  };

  return (
    <>
      <AnimatedModal
      onClose={onClose}
      onCloseStart={onCloseStart}
      onOpenComplete={onOpenComplete}
      triggerRect={triggerRect}
      speed={speed}
      openRequest={openRequest}
      className="h-[92dvh] max-h-[92dvh] min-h-0 bg-white dark:bg-slate-900 rounded-[1.25rem] shadow-apple-2xl w-full max-w-5xl mx-3 sm:mx-5 overflow-hidden flex flex-col border border-slate-200/60 dark:border-slate-700/40"
    >
      {(close) => (
        <div role="dialog" aria-modal="true" aria-labelledby="data-archive-title" className="flex min-h-0 flex-col">
          <div className="flex items-center justify-between border-b border-slate-200/60 bg-white/85 p-4 backdrop-blur-glass dark:border-slate-700/40 dark:bg-slate-900/85 sm:p-6">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[0.875rem] bg-blue-50 text-blue-500 dark:bg-blue-900/30 dark:text-blue-300">
                <Database size={21} />
              </div>
              <div className="min-w-0">
                <h2 id="data-archive-title" className="truncate text-lg font-bold tracking-tight text-slate-900 dark:text-white sm:text-xl">数据归档中心</h2>
                <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">保存大盘行情、分时、K线、量化快照与缺失证据，供后续复核和后训练使用</p>
              </div>
            </div>
            <button type="button" onClick={close} aria-label="关闭数据归档中心" className="rounded-full p-2 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 active:scale-90 dark:hover:bg-slate-800 dark:hover:text-slate-200">
              <X size={20} />
            </button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto custom-scrollbar bg-slate-50/70 p-4 dark:bg-slate-950/40 sm:p-6">
            {state.error && (
              <div className="mb-4 flex items-start gap-2 rounded-[0.875rem] border border-red-200/70 bg-red-50 p-3 text-sm text-red-700 dark:border-red-800/50 dark:bg-red-900/20 dark:text-red-300">
                <CloudOff size={17} className="mt-0.5 shrink-0" />
                <span>{state.error}</span>
              </div>
            )}
            {state.notice && !state.error && (
              <div className="mb-4 flex items-start gap-2 rounded-[0.875rem] border border-blue-200/70 bg-blue-50 p-3 text-sm text-blue-700 dark:border-blue-800/50 dark:bg-blue-900/20 dark:text-blue-300">
                <CheckCircle2 size={17} className="mt-0.5 shrink-0" />
                <span>{state.notice}</span>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-[0.875rem] border border-slate-200/70 bg-white p-3 shadow-apple-sm dark:border-slate-700/60 dark:bg-slate-900">
                <div className="text-[11px] font-medium text-slate-500">当前归档日</div>
                <div className="mt-1 font-mono text-sm font-bold text-slate-800 dark:text-slate-100">{state.selectedDayKey || state.dayKey || '暂无'}</div>
              </div>
              <div className="rounded-[0.875rem] border border-slate-200/70 bg-white p-3 shadow-apple-sm dark:border-slate-700/60 dark:bg-slate-900">
                <div className="text-[11px] font-medium text-slate-500">当前显示记录</div>
                <div className="mt-1 font-mono text-sm font-bold text-slate-800 dark:text-slate-100">{visibleRecords.length}</div>
              </div>
              <div className="rounded-[0.875rem] border border-slate-200/70 bg-white p-3 shadow-apple-sm dark:border-slate-700/60 dark:bg-slate-900">
                <div className="text-[11px] font-medium text-slate-500">可用 / 降级 / 缺失</div>
                <div className="mt-1 font-mono text-sm font-bold text-green-600 dark:text-green-400">{visibleStatusCounts.READY} <span className="text-slate-400">/</span> {visibleStatusCounts.DEGRADED} <span className="text-slate-400">/</span> <span className="text-red-500 dark:text-red-400">{visibleStatusCounts.MISSING}</span></div>
              </div>
              <div className="rounded-[0.875rem] border border-slate-200/70 bg-white p-3 shadow-apple-sm dark:border-slate-700/60 dark:bg-slate-900">
                <div className="text-[11px] font-medium text-slate-500">最近保存</div>
                <div className="mt-1 truncate text-xs font-semibold text-slate-800 dark:text-slate-100">{formatDateTime(manifest.updatedAt || state.lastCapturedAt)}</div>
              </div>
            </div>

            <div className="mt-4 flex flex-col gap-3 rounded-[1rem] border border-blue-200/60 bg-gradient-to-br from-blue-50 to-indigo-50 p-4 dark:border-blue-800/40 dark:from-blue-950/40 dark:to-indigo-950/30 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="flex items-center gap-2 text-sm font-bold text-blue-800 dark:text-blue-200"><Clock3 size={16} />本轮数据快照</div>
                <p className="mt-1 text-xs leading-5 text-blue-700/80 dark:text-blue-300/80">先获取并查看数据；确认无误后再保存。打开弹窗不会自动抓取或写入云端数据库。</p>
              </div>
              <div className="flex shrink-0 gap-2">
                <button type="button" onClick={onFetch} disabled={state.fetching || state.saving} className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full bg-blue-500 px-4 py-2 text-sm font-bold text-white shadow-apple-sm transition-all hover:bg-blue-600 active:scale-[0.97] disabled:cursor-wait disabled:opacity-60">
                  <RefreshCw size={15} className={state.fetching ? 'animate-spin' : ''} />
                  {state.fetching ? '获取中…' : '获取数据'}
                </button>
                <button type="button" onClick={onSave} disabled={!hasPreview || state.fetching || state.saving} className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full border border-green-200 bg-white px-3 py-2 text-sm font-semibold text-green-700 transition-all hover:bg-green-50 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-40 dark:border-green-800/60 dark:bg-slate-900 dark:text-green-300 dark:hover:bg-green-900/30">
                  <Database size={15} className={state.saving ? 'animate-pulse' : ''} />
                  {state.saving ? '保存中…' : '确认保存'}
                </button>
                <button type="button" onClick={event => onOpenTrend(event)} className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full border border-indigo-200 bg-white px-3 py-2 text-sm font-semibold text-indigo-700 transition-all hover:bg-indigo-50 active:scale-[0.97] dark:border-indigo-800/60 dark:bg-slate-900 dark:text-indigo-300 dark:hover:bg-indigo-900/30">
                  <TrendingUp size={15} />历史趋势
                </button>
                <button type="button" onClick={onExport} disabled={!hasRecords || state.exporting} className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full border border-blue-200 bg-white px-3 py-2 text-sm font-semibold text-blue-700 transition-all hover:bg-blue-50 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-40 dark:border-blue-800/60 dark:bg-slate-900 dark:text-blue-300 dark:hover:bg-blue-900/30">
                  <FileText size={15} />
                  {state.exporting ? '导出中…' : hasPreview ? '导出预览文件' : '导出文件'}
                </button>
              </div>
            </div>

            {hasPreview && (
              <div className="mt-3 flex items-center justify-between rounded-[0.875rem] border border-amber-200/70 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-800/50 dark:bg-amber-900/20 dark:text-amber-200">
                <span>预览数据：{visibleRecords.length} 条，尚未写入云端数据库。</span>
                <span className="font-semibold">请逐条查看后确认保存</span>
              </div>
            )}

            <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_260px]">
              <section className="min-w-0 rounded-[1rem] border border-slate-200/70 bg-white shadow-apple-sm dark:border-slate-700/60 dark:bg-slate-900">
                <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3 dark:border-slate-800">
                  <div>
                    <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100">数据记录</h3>
                    <p className="mt-0.5 text-[11px] text-slate-500">按数据域查看当天实际抓取数据</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-slate-400">{visibleRecords.length} 条{hasPreview ? '（预览）' : ''}</span>
                    {state.refreshing && <span className="inline-flex items-center gap-1 text-[11px] text-blue-500"><RefreshCw size={12} className="animate-spin" />刷新中</span>}
                  </div>
                </div>
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {state.loading && <div className="flex min-h-32 flex-col items-center justify-center gap-2 p-6 text-center text-sm text-slate-400"><RefreshCw size={19} className="animate-spin text-blue-500" />正在读取历史归档…</div>}
                  {!hasRecords && !state.loading && <div className="p-6 text-center text-sm text-slate-400">尚无数据，请点击“获取数据”。</div>}
                  {visibleRecords.map(record => (
                    <div key={record.recordId} className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-slate-800 dark:text-slate-100">{getRecordListTitle(record)}</span>
                          <QualityBadge status={record.status} />
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center justify-between gap-3 sm:justify-end">
                        <div className="text-left text-[11px] text-slate-400 sm:text-right">{formatDateTime(record.capturedAt)}</div>
                        <button type="button" onClick={(event) => openRecordDetail(record, event)} className="inline-flex min-h-9 items-center gap-1 rounded-full border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 transition-colors hover:border-blue-200 hover:bg-blue-50 hover:text-blue-700 dark:border-slate-700 dark:text-slate-300 dark:hover:border-blue-800 dark:hover:bg-blue-900/30 dark:hover:text-blue-300"><Eye size={14} />查看</button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              <aside className="rounded-[1rem] border border-slate-200/70 bg-white shadow-apple-sm dark:border-slate-700/60 dark:bg-slate-900">
                <div className="border-b border-slate-100 px-4 py-3 dark:border-slate-800">
                  <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100">历史归档日</h3>
                  <p className="mt-0.5 text-[11px] text-slate-500">选择日期复核或导出</p>
                </div>
                <div className="max-h-72 overflow-y-auto p-2 custom-scrollbar">
                  {days.length === 0 && <div className="p-4 text-center text-xs text-slate-400">暂无历史归档</div>}
                  {days.map(day => {
                    const dayKey = day.id || day.dayKey;
                    return (
                      <div key={dayKey} className={`flex items-center gap-1 rounded-[0.75rem] transition-colors ${state.selectedDayKey === dayKey ? 'bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300' : 'text-slate-600 dark:text-slate-300'}`}>
                        <button type="button" onClick={() => onLoadDay(dayKey)} className="flex min-w-0 flex-1 items-center justify-between rounded-[0.75rem] px-3 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800">
                          <span className="font-mono text-xs font-semibold">{dayKey}</span>
                          <span className="text-[11px] text-slate-400">{day.displayRecordCount ?? day.recordCount ?? 0} 条</span>
                        </button>
                        <button type="button" aria-label={`删除归档日 ${dayKey}`} onClick={(event) => requestDeleteDay(dayKey, event)} className="mr-1 rounded-full p-2 text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-900/30 dark:hover:text-red-300"><Trash2 size={14} /></button>
                      </div>
                    );
                  })}
                </div>
                <div className="border-t border-slate-100 p-3 text-[11px] leading-5 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <div className="mb-1 flex items-center gap-1 font-semibold text-slate-600 dark:text-slate-300"><AlertTriangle size={13} className="text-amber-500" />质量提示</div>
                  缺失数据会在对应数据模块中明确显示。
                </div>
              </aside>
            </div>
          </div>

          <div className="flex items-center justify-between border-t border-slate-200/60 bg-white/85 px-4 py-3 text-xs text-slate-400 backdrop-blur-glass dark:border-slate-700/40 dark:bg-slate-900/85 sm:px-6">
            <span className="flex items-center gap-1.5"><Database size={13} />用户级数据归档</span>
            <button type="button" onClick={onExport} disabled={!hasRecords || state.exporting} className="inline-flex items-center gap-1 rounded-full px-2 py-1 font-semibold text-blue-600 transition-colors hover:bg-blue-50 disabled:opacity-40 dark:text-blue-400 dark:hover:bg-blue-900/30"><Download size={13} />导出当前日文件</button>
          </div>
        </div>
      )}
      </AnimatedModal>
      {deleteDayKey && (
        <AnimatedModal
          onClose={() => setDeleteDayKey(null)}
          triggerRect={deleteTriggerRect}
          speed={speed}
          openRequest={deleteOpenRequest}
          zIndex={80}
          className="mx-4 w-full max-w-sm rounded-[1.25rem] border border-slate-200/60 bg-white p-6 shadow-apple-2xl dark:border-slate-700/40 dark:bg-slate-900"
        >
          {(close) => (
            <div role="dialog" aria-modal="true" aria-label="删除历史归档日" onClick={event => event.stopPropagation()}>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">删除历史归档日</h3>
              <p className="mt-3 text-sm leading-6 text-slate-600 dark:text-slate-300">确认删除 {deleteDayKey} 的全部归档数据吗？日期清单、数据记录和响应分片都会删除，且无法恢复。</p>
              <div className="mt-5 flex justify-end gap-2">
                <button type="button" onClick={close} className="rounded-full px-4 py-2 text-sm text-slate-600 transition-colors hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800">取消</button>
                <button type="button" disabled={deletingDay} onClick={async () => {
                  setDeletingDay(true);
                  try {
                    await onDeleteDay(deleteDayKey);
                    setDeleteDayKey(null);
                    close();
                  } finally {
                    setDeletingDay(false);
                  }
                }} className="rounded-full bg-red-500 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-red-600 disabled:cursor-wait disabled:opacity-60">{deletingDay ? '删除中…' : '确认删除'}</button>
              </div>
            </div>
          )}
        </AnimatedModal>
      )}
      {detailRecord && (
        <ArchiveRecordDetailModal
          record={detailRecord}
          records={[detailRecord]}
          onClose={() => setDetailRecord(null)}
          triggerRect={detailTriggerRect}
          speed={speed}
          openRequest={detailOpenRequest}
        />
      )}
    </>
  );
};
