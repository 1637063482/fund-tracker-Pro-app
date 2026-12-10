// 数据归档中心：编排今日采集、历史归档与数据源验证三个独立桌面工作区
import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  CloudOff,
  Database,
  Download,
  FileText,
  FlaskConical,
  History,
  X,
} from 'lucide-react';
import { AnimatedModal } from '../UI/AnimatedModal';
import { MarketDataDetail } from './MarketDataDetail';
import { ArchiveHistoryWorkspace } from './ArchiveHistoryWorkspace';
import { SourceValidationWorkspace } from './SourceValidationWorkspace';
import { TodayCaptureWorkspace } from './TodayCaptureWorkspace';
import { getArchiveKindLabel, getArchiveRecordSubject } from '../../services/dataArchive';

const MAIN_FUND_FLOW_LABEL = '上证指数主力资金流（东方财富口径）';

const WORKSPACES = [
  { id: 'today', label: '今日采集', description: '采集、校验并发布今日正式版本', icon: Clock3 },
  { id: 'history', label: '历史归档', description: '查看完整性、版本与存储增长', icon: History },
  { id: 'validation', label: '数据源验证', description: '验证接口稳定性与语义准确性', icon: FlaskConical },
];

const ArchiveRecordDetailModal = ({ record, onClose, triggerRect, speed, openRequest }) => {
  const subject = getArchiveRecordSubject(record);
  const kindLabel = record.kind === 'archive-main-fund-flow' ? MAIN_FUND_FLOW_LABEL : getArchiveKindLabel(record.kind).zh;
  const title = subject && record.kind !== 'archive-market' ? subject : kindLabel;

  return (
    <AnimatedModal
      onClose={onClose}
      triggerRect={triggerRect}
      speed={speed}
      openRequest={openRequest}
      zIndex={70}
      className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-[1.25rem] border border-slate-200/60 bg-white shadow-apple-2xl dark:border-slate-700/40 dark:bg-slate-900"
    >
      {(close) => (
        <div role="dialog" aria-modal="true" aria-labelledby="archive-record-detail-title" className="flex min-h-0 flex-col">
          <header className="flex items-center justify-between border-b border-slate-200/60 bg-white/90 p-5 backdrop-blur-glass dark:border-slate-700/40 dark:bg-slate-900/90">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[0.875rem] bg-blue-50 text-blue-500 dark:bg-blue-900/30 dark:text-blue-300"><FileText size={19} /></div>
              <div className="min-w-0"><h2 id="archive-record-detail-title" className="truncate text-base font-black text-slate-900 dark:text-white">{title}</h2><p className="mt-0.5 text-xs text-slate-500">本轮采集证据详情</p></div>
            </div>
            <button type="button" onClick={close} aria-label="关闭证据查看器" className="rounded-full p-2 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200"><X size={19} /></button>
          </header>
          <div className="min-h-0 flex-1 overflow-auto bg-slate-50 p-5 custom-scrollbar dark:bg-slate-950/70"><MarketDataDetail records={[record]} /></div>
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
  onDiscardDraft = () => {},
  onSave,
  onSaveDegraded = () => {},
  onLoadDay,
  onExport,
  onOpenTrend = () => {},
  onVoidVersion = () => {},
  onCreatePromotionContract,
}) => {
  const [workspace, setWorkspace] = useState('today');
  const [detailRecord, setDetailRecord] = useState(null);
  const [detailTriggerRect, setDetailTriggerRect] = useState(null);
  const [detailOpenRequest, setDetailOpenRequest] = useState(0);
  const [degradedSaveOpen, setDegradedSaveOpen] = useState(false);
  const [degradedReason, setDegradedReason] = useState('');
  const workspaceScrollRef = useRef(null);
  const state = archiveState || {};
  const previewRecords = state.previewRecords || [];
  const archivedRecords = state.records || [];
  const days = state.days || [];
  const archiveViewMode = state.archiveViewMode || (previewRecords.length > 0 ? 'preview' : 'history');
  const hasPreview = archiveViewMode === 'preview' && previewRecords.length > 0;
  const hasRecords = previewRecords.length > 0 || archivedRecords.length > 0;
  const qualitySummary = state.qualitySummary || {};
  const qualityIssues = qualitySummary.issues || qualitySummary.blockingIssues || [];
  const canSaveOfficial = hasPreview && qualitySummary.canSaveOfficial === true;
  const canSaveDegraded = hasPreview && qualitySummary.canSaveDegraded === true;

  useEffect(() => {
    if (workspaceScrollRef.current) workspaceScrollRef.current.scrollTop = 0;
  }, [workspace]);

  const openRecordDetail = (record, event) => {
    setDetailTriggerRect(event.currentTarget.getBoundingClientRect());
    setDetailRecord(record);
    setDetailOpenRequest(request => request + 1);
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
        className="mx-5 flex h-[92dvh] max-h-[92dvh] min-h-0 w-full max-w-6xl flex-col overflow-hidden rounded-[1.5rem] border border-slate-200/60 bg-white shadow-apple-2xl dark:border-slate-700/40 dark:bg-slate-900"
      >
        {(close) => (
          <div role="dialog" aria-modal="true" aria-labelledby="data-archive-title" className="flex min-h-0 flex-1 flex-col">
            <header className="flex items-center justify-between border-b border-slate-200/60 bg-white/90 px-6 py-4 backdrop-blur-glass dark:border-slate-700/40 dark:bg-slate-900/90">
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[1rem] bg-slate-950 text-white shadow-apple-sm dark:bg-white dark:text-slate-950"><Database size={21} /></div>
                <div className="min-w-0"><h2 id="data-archive-title" className="truncate text-xl font-black tracking-tight text-slate-950 dark:text-white">数据归档中心</h2><p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">保存易失数据与收盘证据，用于复盘、审计与研究数据积累</p></div>
              </div>
              <button type="button" onClick={close} aria-label="关闭数据归档中心" className="rounded-full p-2.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 active:scale-90 dark:hover:bg-slate-800 dark:hover:text-slate-200"><X size={20} /></button>
            </header>

            <nav aria-label="数据归档工作区" className="grid grid-cols-3 border-b border-slate-200/60 bg-slate-50/70 px-6 dark:border-slate-700/40 dark:bg-slate-950/35" role="tablist">
              {WORKSPACES.map((workspaceItem) => {
                const { id, label, description } = workspaceItem;
                const active = workspace === id;
                return (
                  <button key={id} type="button" role="tab" aria-label={label} aria-selected={active} onClick={() => setWorkspace(id)} className={`relative flex min-h-[68px] items-center justify-center gap-3 border-b-2 px-4 text-left transition-colors ${active ? 'border-blue-500 text-slate-950 dark:text-white' : 'border-transparent text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'}`}>
                    {React.createElement(workspaceItem.icon, { size: 17, className: active ? 'text-blue-500' : '' })}
                    <span><span className="block text-sm font-black">{label}</span><span className="mt-0.5 block text-[10px] font-medium">{description}</span></span>
                  </button>
                );
              })}
            </nav>

            <main ref={workspaceScrollRef} className="min-h-0 flex-1 overflow-y-auto bg-slate-50/65 p-5 custom-scrollbar dark:bg-slate-950/45">
              {state.error && <div className="mb-4 flex items-start gap-2 rounded-[1rem] border border-rose-200/70 bg-rose-50 p-3 text-sm text-rose-700 dark:border-rose-800/50 dark:bg-rose-900/20 dark:text-rose-300"><CloudOff size={17} className="mt-0.5 shrink-0" /><span>{state.error}</span></div>}
              {state.notice && !state.error && <div className="mb-4 flex items-start gap-2 rounded-[1rem] border border-blue-200/70 bg-blue-50 p-3 text-sm text-blue-700 dark:border-blue-800/50 dark:bg-blue-900/20 dark:text-blue-300"><CheckCircle2 size={17} className="mt-0.5 shrink-0" /><span>{state.notice}</span></div>}
              {workspace === 'today' && <TodayCaptureWorkspace state={state} sourceRecords={hasPreview ? previewRecords : []} qualityIssues={hasPreview ? qualityIssues : []} onFetch={onFetch} onDiscardDraft={onDiscardDraft} onOpenRecordDetail={openRecordDetail} />}
              {workspace === 'history' && <ArchiveHistoryWorkspace days={days} selectedDayKey={state.selectedDayKey} records={archivedRecords} versions={state.versions || []} onLoadDay={onLoadDay} onOpenRecordDetail={openRecordDetail} onOpenTrend={onOpenTrend} onExport={onExport} onVoidVersion={onVoidVersion} />}
              {workspace === 'validation' && <SourceValidationWorkspace profiles={state.certificationProfiles || []} onCreatePromotionContract={onCreatePromotionContract} />}
            </main>

            <footer className="flex min-h-[70px] items-center justify-between border-t border-slate-200/60 bg-white/95 px-6 py-3 shadow-[0_-14px_35px_rgba(15,23,42,0.05)] backdrop-blur-glass dark:border-slate-700/40 dark:bg-slate-900/95">
              {workspace === 'today' ? (
                <>
                  <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400"><div className={`h-2 w-2 rounded-full ${hasPreview ? 'bg-amber-500' : 'bg-slate-300 dark:bg-slate-600'}`} /><span>{hasPreview ? '预览已生成，尚未成为正式版本' : '等待收盘后人工采集；打开页面不会自动抓取'}</span></div>
                  <div className="flex items-center gap-2">
                    <button type="button" aria-label="发布降级版本" onClick={() => setDegradedSaveOpen(true)} disabled={!canSaveDegraded || state.saving} className="rounded-full border border-amber-200 px-4 py-2 text-sm font-bold text-amber-700 transition-colors hover:bg-amber-50 disabled:cursor-not-allowed disabled:opacity-35 dark:border-amber-800 dark:text-amber-300 dark:hover:bg-amber-950/40">发布降级版本</button>
                    <button type="button" aria-label="发布正式版本" onClick={onSave} disabled={!canSaveOfficial || state.saving} className="rounded-full bg-blue-500 px-5 py-2 text-sm font-bold text-white shadow-apple-sm transition-all hover:-translate-y-0.5 hover:bg-blue-600 active:translate-y-0 disabled:cursor-not-allowed disabled:opacity-35">{state.saving ? '正在发布…' : '发布正式版本'}</button>
                  </div>
                </>
              ) : (
                <><span className="flex items-center gap-1.5 text-xs text-slate-400"><Database size={13} />用户级归档证据库</span><button type="button" onClick={onExport} disabled={!hasRecords || state.exporting} className="inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-xs font-bold text-blue-600 transition-colors hover:bg-blue-50 disabled:opacity-35 dark:text-blue-400 dark:hover:bg-blue-950/40"><Download size={14} />导出当前日证据包</button></>
              )}
            </footer>
          </div>
        )}
      </AnimatedModal>

      {degradedSaveOpen && (
        <AnimatedModal onClose={() => setDegradedSaveOpen(false)} speed={speed} zIndex={85} className="mx-4 w-full max-w-md rounded-[1.25rem] border border-amber-200/70 bg-white p-6 shadow-apple-2xl dark:border-amber-800/50 dark:bg-slate-900">
          {(close) => (
            <div role="dialog" aria-modal="true" aria-label="确认降级保存">
              <h3 className="flex items-center gap-2 text-base font-black text-slate-900 dark:text-white"><AlertTriangle size={18} className="text-amber-500" />确认发布降级版本</h3>
              <p className="mt-2 text-sm leading-6 text-slate-600 dark:text-slate-300">关键数据仍存在问题。发布后会永久保留问题证据和你的确认原因，且不会覆盖既有正式版本。</p>
              <label className="mt-4 block text-xs font-bold text-slate-600 dark:text-slate-300">确认原因<textarea value={degradedReason} onChange={event => setDegradedReason(event.target.value)} placeholder="说明为何仍需发布此版本" className="mt-2 min-h-24 w-full resize-none rounded-[0.875rem] border border-slate-200 bg-slate-50 p-3 text-sm outline-none focus:border-amber-400 focus:ring-2 focus:ring-amber-100 dark:border-slate-700 dark:bg-slate-950 dark:focus:ring-amber-900/40" /></label>
              <div className="mt-5 flex justify-end gap-2"><button type="button" onClick={close} className="rounded-full px-4 py-2 text-sm text-slate-600 dark:text-slate-300">取消</button><button type="button" disabled={!degradedReason.trim()} onClick={() => { onSaveDegraded(degradedReason.trim()); setDegradedSaveOpen(false); setDegradedReason(''); close(); }} className="rounded-full bg-amber-500 px-4 py-2 text-sm font-bold text-white disabled:opacity-40">确认发布降级版本</button></div>
            </div>
          )}
        </AnimatedModal>
      )}

      {detailRecord && <ArchiveRecordDetailModal record={detailRecord} onClose={() => setDetailRecord(null)} triggerRect={detailTriggerRect} speed={speed} openRequest={detailOpenRequest} />}
    </>
  );
};
