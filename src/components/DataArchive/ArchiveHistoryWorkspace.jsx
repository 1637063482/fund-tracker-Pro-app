// 数据归档历史工作区：用月历、证据概览和不可变版本轨迹组织历史复核
import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  BarChart3,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Database,
  Download,
  FileClock,
  HardDrive,
  ShieldCheck,
} from 'lucide-react';
import { ARCHIVE_POLICY_STARTED_AT } from '../../services/dataArchiveV2/domain';
import { isHolidayToday } from '../../utils/holidayCalendar';

const DOMAIN_DEFINITIONS = [
  { id: 'market', label: '市场行情', kind: 'archive-market' },
  { id: 'breadth', label: '市场宽度', kind: 'archive-breadth' },
  { id: 'turnover', label: '成交额与 VR', kind: 'archive-turnover' },
  { id: 'mainFundFlow', label: '上证指数主力资金流（东方财富口径）', kind: 'archive-main-fund-flow' },
  { id: 'sectorFlow', label: '行业资金流', kind: 'archive-sectorflow' },
  { id: 'macro', label: '宏观数据', kind: 'archive-macro' },
];

const STATUS_META = {
  OFFICIAL_READY: { label: '正式', dot: 'bg-emerald-500', className: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300' },
  OFFICIAL_DEGRADED: { label: '降级', dot: 'bg-amber-500', className: 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300' },
  VOIDED: { label: '已作废', dot: 'bg-slate-400', className: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300' },
  SUPERSEDED: { label: '已被新版本替代', dot: 'bg-slate-400', className: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300' },
  SAVE_FAILED: { label: '保存失败', dot: 'bg-rose-500', className: 'bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300' },
  STAGING: { label: '正在保存', dot: 'bg-blue-500', className: 'bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300' },
  MISSING_DAY: { label: '缺失', dot: 'bg-rose-500', className: 'bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300' },
  LEGACY_PARTIALLY_VERIFIED: { label: '旧版部分核验', dot: 'bg-violet-500', className: 'bg-violet-50 text-violet-700 dark:bg-violet-950/50 dark:text-violet-300' },
  NON_TRADING_DAY: { label: '非交易日', dot: 'bg-slate-200 dark:bg-slate-700', className: 'text-slate-300 dark:text-slate-600' },
  NOT_IN_SCOPE: { label: '政策前', dot: 'bg-slate-200 dark:bg-slate-700', className: 'text-slate-300 dark:text-slate-600' },
  FUTURE: { label: '未来', dot: 'bg-transparent', className: 'text-slate-300 dark:text-slate-700' },
};

const getDayStatus = day => day?.activeLifecycleStatus
  || day?.lifecycleStatus
  || (day?.schemaVersion === 'data_archive.v1' ? 'LEGACY_PARTIALLY_VERIFIED' : 'MISSING_DAY');

const toDayKey = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const monthKeyFromDay = dayKey => String(dayKey || '').slice(0, 7);

const buildMonthCells = (monthKey, daysByKey, todayKey) => {
  const [year, month] = monthKey.split('-').map(Number);
  const first = new Date(year, month - 1, 1);
  const count = new Date(year, month, 0).getDate();
  const cells = Array.from({ length: first.getDay() }, () => null);
  for (let day = 1; day <= count; day += 1) {
    const date = new Date(year, month - 1, day);
    const dayKey = toDayKey(date);
    const archived = daysByKey.get(dayKey);
    let status = archived ? getDayStatus(archived) : 'MISSING_DAY';
    if (dayKey > todayKey) status = 'FUTURE';
    else if (dayKey < ARCHIVE_POLICY_STARTED_AT) status = 'NOT_IN_SCOPE';
    else if (isHolidayToday(date)) status = 'NON_TRADING_DAY';
    cells.push({ day, dayKey, status, archived });
  }
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
};

const formatBytes = bytes => {
  const value = Number(bytes || 0);
  if (!value) return '等待 V2 度量';
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 / 1024).toFixed(2)} MB`;
};

const formatDateTime = value => {
  if (!value) return '时间未记录';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString('zh-CN', { hour12: false });
};

export const ArchiveHistoryWorkspace = ({
  days = [],
  selectedDayKey,
  records = [],
  versions = [],
  onLoadDay,
  onOpenRecordDetail,
  onOpenTrend,
  onExport,
  onVoidVersion,
}) => {
  const todayKey = toDayKey(new Date());
  const initialMonth = monthKeyFromDay(selectedDayKey || days[0]?.id || days[0]?.dayKey || todayKey);
  const [monthKey, setMonthKey] = useState(initialMonth);
  const [voidOpen, setVoidOpen] = useState(false);
  const [voidReason, setVoidReason] = useState('');
  const daysByKey = useMemo(() => new Map(days.map(day => [day.id || day.dayKey, day])), [days]);
  const cells = useMemo(() => buildMonthCells(monthKey, daysByKey, todayKey), [daysByKey, monthKey, todayKey]);
  const selectedDay = daysByKey.get(selectedDayKey) || null;
  const selectedStatus = selectedDay ? getDayStatus(selectedDay) : 'MISSING_DAY';
  const activeVersionId = selectedDay?.activeOfficialVersionId;
  const activeVersion = versions.find(version => (version.versionId || version.id) === activeVersionId) || versions.find(version => ['OFFICIAL_READY', 'OFFICIAL_DEGRADED'].includes(version.lifecycleStatus));
  const storageBytes = days.reduce((sum, day) => sum + Number(day.storageBytes || 0), 0);
  const observedV2Days = days.filter(day => day.schemaVersion === 'data_archive.v2' && ['OFFICIAL_READY', 'OFFICIAL_DEGRADED'].includes(getDayStatus(day))).length;
  const counts = cells.filter(Boolean).reduce((result, cell) => {
    if (!['FUTURE', 'NON_TRADING_DAY', 'NOT_IN_SCOPE'].includes(cell.status)) result[cell.status] = (result[cell.status] || 0) + 1;
    return result;
  }, {});
  const selectedDomains = DOMAIN_DEFINITIONS.map(domain => {
    const record = records.find(item => item.kind === domain.kind);
    const manifestStatus = selectedDay?.summary?.domainStatuses?.[domain.id];
    const status = manifestStatus || record?.status || (selectedDay?.schemaVersion === 'data_archive.v1' ? 'LEGACY' : 'MISSING');
    return { ...domain, record, status };
  });

  const moveMonth = offset => {
    const [year, month] = monthKey.split('-').map(Number);
    const next = new Date(year, month - 1 + offset, 1);
    setMonthKey(`${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`);
  };

  const handleVoid = () => {
    if (!voidReason.trim() || !activeVersion) return;
    onVoidVersion?.({ dayKey: selectedDayKey, versionId: activeVersion.versionId || activeVersion.id, reason: voidReason.trim() });
    setVoidReason('');
    setVoidOpen(false);
  };

  return (
    <div className="space-y-4" data-testid="archive-history-workspace">
      <section data-testid="history-research-primary-entry" className="flex items-center justify-between gap-6 overflow-hidden rounded-[1.125rem] bg-gradient-to-r from-slate-950 via-slate-900 to-blue-950 px-6 py-5 text-white shadow-apple-lg dark:from-blue-950 dark:via-slate-950 dark:to-slate-950">
        <div><h3 className="flex items-center gap-2 text-base font-black"><BarChart3 size={19} className="text-blue-300" />历史趋势研究</h3><p className="mt-1 text-xs leading-5 text-slate-300">把最多 60 个正式归档日串成 K 线、连续分时、资金与市场宽度趋势。</p></div>
        <button type="button" onClick={onOpenTrend} className="inline-flex shrink-0 items-center gap-2 rounded-full bg-white px-4 py-2.5 text-sm font-black text-slate-950 shadow-lg transition-transform hover:-translate-y-0.5 hover:bg-blue-50"><BarChart3 size={16} />进入历史研究画布</button>
      </section>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.35fr)_minmax(360px,0.65fr)]">
      <div className="space-y-4">
        <section className="overflow-hidden rounded-[1.125rem] border border-slate-200/70 bg-white shadow-apple-sm dark:border-slate-700/60 dark:bg-slate-900">
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4 dark:border-slate-800">
            <div><h3 className="flex items-center gap-2 text-sm font-black text-slate-950 dark:text-white"><CalendarDays size={17} className="text-blue-500" />月度归档日历</h3><p className="mt-1 text-xs text-slate-500">政策从 {ARCHIVE_POLICY_STARTED_AT} 起生效；周末和法定节假日不计缺失，旧版只标记为部分核验</p></div>
            <div className="flex items-center gap-2"><button type="button" aria-label="上一个月" onClick={() => moveMonth(-1)} className="rounded-full border border-slate-200 p-2 text-slate-500 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"><ChevronLeft size={15} /></button><span className="min-w-24 text-center font-mono text-sm font-black text-slate-800 dark:text-slate-100">{monthKey}</span><button type="button" aria-label="下一个月" onClick={() => moveMonth(1)} className="rounded-full border border-slate-200 p-2 text-slate-500 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"><ChevronRight size={15} /></button></div>
          </div>
          <div className="grid grid-cols-7 border-b border-slate-100 bg-slate-50/70 px-4 py-2 text-center text-[10px] font-bold text-slate-400 dark:border-slate-800 dark:bg-slate-950/40">{['日', '一', '二', '三', '四', '五', '六'].map(label => <span key={label}>{label}</span>)}</div>
          <div className="grid grid-cols-7 gap-1.5 p-4">
            {cells.map((cell, index) => {
              if (!cell) return <div key={`empty-${index}`} className="h-12" />;
              const meta = STATUS_META[cell.status] || STATUS_META.MISSING_DAY;
              const selectable = Boolean(cell.archived);
              return <button key={cell.dayKey} type="button" aria-label={`${cell.dayKey} ${meta.label}`} disabled={!selectable} onClick={() => onLoadDay?.(cell.dayKey)} className={`relative flex h-12 flex-col items-center justify-center rounded-[0.75rem] border text-xs transition-all ${selectedDayKey === cell.dayKey ? 'border-blue-400 bg-blue-50 text-blue-800 ring-2 ring-blue-100 dark:bg-blue-950/40 dark:text-blue-200 dark:ring-blue-900/50' : selectable ? 'border-slate-200 bg-white text-slate-700 hover:-translate-y-0.5 hover:border-blue-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200' : `border-transparent ${meta.className}`}`}><span className="font-mono font-bold">{cell.day}</span><span className={`mt-1 h-1.5 w-1.5 rounded-full ${meta.dot}`} /></button>;
            })}
          </div>
          <div className="grid grid-cols-5 divide-x divide-slate-100 border-t border-slate-100 dark:divide-slate-800 dark:border-slate-800">
            {[['OFFICIAL_READY', '正式'], ['OFFICIAL_DEGRADED', '降级'], ['MISSING_DAY', '缺失'], ['VOIDED', '作废'], ['LEGACY_PARTIALLY_VERIFIED', '旧版']].map(([key, label]) => <div key={key} className="px-2 py-3 text-center"><div className="text-lg font-black text-slate-900 dark:text-white">{counts[key] || 0}</div><div className="text-[10px] text-slate-500">{label}</div></div>)}
          </div>
        </section>

        <section className="rounded-[1.125rem] border border-slate-200/70 bg-white p-4 shadow-apple-sm dark:border-slate-700/60 dark:bg-slate-900">
          <div><h3 className="flex items-center gap-2 text-sm font-black text-slate-950 dark:text-white"><ShieldCheck size={17} className="text-indigo-500" />20 日数据域覆盖</h3><p className="mt-1 text-xs text-slate-500">V2 使用字段质量结论；旧版不补造缺失的质量证据</p></div>
          <div className="mt-4 grid grid-cols-3 gap-2">{DOMAIN_DEFINITIONS.map(domain => { const observed = days.slice(0, 20).filter(day => day.summary?.domainStatuses?.[domain.id] === 'READY').length; return <div key={domain.id} className="rounded-[0.875rem] bg-slate-50 px-3 py-3 dark:bg-slate-950/45"><div className="flex items-center justify-between text-xs"><span className="font-bold text-slate-700 dark:text-slate-200">{domain.label}</span><span className="font-mono text-slate-400">{observed}/20</span></div><div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800"><div className="h-full rounded-full bg-gradient-to-r from-blue-500 to-indigo-500" style={{ width: `${observed / 20 * 100}%` }} /></div></div>; })}</div>
        </section>
      </div>

      <aside className="space-y-4">
        <section className="rounded-[1.125rem] border border-slate-200/70 bg-white p-4 shadow-apple-sm dark:border-slate-700/60 dark:bg-slate-900">
          <div className="flex items-start justify-between gap-3"><div><h3 className="text-sm font-black text-slate-950 dark:text-white">{selectedDayKey || '未选择日期'} 证据概览</h3><p className="mt-1 text-xs text-slate-500">按数据域进入证据查看器，不展示旧式长记录列表</p></div><span className={`shrink-0 rounded-full px-2.5 py-1 text-[10px] font-black ${(STATUS_META[selectedStatus] || STATUS_META.MISSING_DAY).className}`}>{(STATUS_META[selectedStatus] || STATUS_META.MISSING_DAY).label}</span></div>
          <div className="mt-4 grid grid-cols-2 gap-2">
            {selectedDomains.map(domain => {
              const DomainCard = domain.record ? 'button' : 'div';
              const interactiveProps = domain.record ? {
                type: 'button',
                'aria-label': `打开${domain.label}证据查看器`,
                onClick: event => onOpenRecordDetail?.(domain.record, event),
              } : {};
              return (
                <DomainCard
                  key={domain.id}
                  {...interactiveProps}
                  className={`group rounded-[0.875rem] border border-slate-100 bg-slate-50/60 p-3 text-left transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 ${domain.record ? 'cursor-pointer hover:-translate-y-0.5 hover:border-blue-200 hover:bg-blue-50/60 hover:shadow-apple-sm dark:hover:border-blue-900/60 dark:hover:bg-blue-950/20' : ''} dark:border-slate-800 dark:bg-slate-950/40`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-700 dark:text-slate-200">{domain.label}</span>
                    <span className={`h-1.5 w-1.5 rounded-full ${domain.status === 'READY' ? 'bg-emerald-500' : domain.status === 'LEGACY' ? 'bg-violet-500' : domain.status === 'DEGRADED' ? 'bg-amber-500' : 'bg-slate-300 dark:bg-slate-600'}`} />
                  </div>
                  {domain.id === 'mainFundFlow' && <div className="mt-2 text-[10px] leading-4 text-slate-500">展示东方财富原始金额；单位待核验；缺失状态保留为 MISSING</div>}
                  {!domain.record && <div className="mt-2 text-[10px] text-slate-400">{selectedDay?.schemaVersion === 'data_archive.v1' ? '旧版无字段级结论' : '未保存'}</div>}
                </DomainCard>
              );
            })}
          </div>
          <button type="button" onClick={onExport} disabled={!selectedDay} className="mt-4 inline-flex w-full items-center justify-center gap-1.5 rounded-full border border-blue-200 py-2 text-xs font-bold text-blue-600 hover:bg-blue-50 disabled:opacity-35 dark:border-blue-800 dark:text-blue-400 dark:hover:bg-blue-950/40"><Download size={14} />导出所选日期证据包</button>
        </section>

        <section className="rounded-[1.125rem] border border-slate-200/70 bg-white p-4 shadow-apple-sm dark:border-slate-700/60 dark:bg-slate-900">
          <h3 className="flex items-center gap-2 text-sm font-black text-slate-950 dark:text-white"><FileClock size={17} className="text-violet-500" />版本与审计轨迹</h3>
          <p className="mt-1 text-xs text-slate-500">正式版本不可覆写或物理删除；同日重发会保留旧版本</p>
          <div className="mt-3 space-y-2">
            {selectedDay?.schemaVersion === 'data_archive.v1' && <div className="rounded-[0.875rem] bg-violet-50 p-3 text-xs leading-5 text-violet-700 dark:bg-violet-950/40 dark:text-violet-300">旧版部分核验：保留原始记录，不伪造清单哈希、原始响应或认证证据。</div>}
            {versions.length === 0 && selectedDay?.schemaVersion !== 'data_archive.v1' && <div className="rounded-[0.875rem] bg-slate-50 p-3 text-xs text-slate-400 dark:bg-slate-950/40">该日期尚无 V2 正式版本</div>}
            {versions.map(version => { const id = version.versionId || version.id; const status = version.lifecycleStatus || 'SAVE_FAILED'; return <div key={id} className={`rounded-[0.875rem] border p-3 ${id === activeVersionId ? 'border-blue-300 bg-blue-50/60 dark:border-blue-800 dark:bg-blue-950/30' : 'border-slate-200 dark:border-slate-700'}`}><div className="flex items-center justify-between gap-2"><span className="truncate font-mono text-[10px] font-bold text-slate-700 dark:text-slate-200">{id}</span><span className="text-[9px] font-black text-slate-400">{(STATUS_META[status] || { label: status }).label}</span></div><div className="mt-1 text-[10px] text-slate-400">{formatDateTime(version.publishedAt || version.updatedAt)}</div></div>; })}
          </div>
          {activeVersion && !voidOpen && <button type="button" aria-label="作废当前正式版本" onClick={() => setVoidOpen(true)} className="mt-3 inline-flex items-center gap-1.5 text-xs font-bold text-rose-600 dark:text-rose-400"><Archive size={14} />作废当前正式版本</button>}
          {voidOpen && <div className="mt-3 rounded-[0.875rem] border border-rose-200 bg-rose-50 p-3 dark:border-rose-900/60 dark:bg-rose-950/30"><div className="flex items-center gap-1.5 text-xs font-bold text-rose-800 dark:text-rose-200"><AlertTriangle size={14} />填写作废原因</div><textarea aria-label="正式版本作废原因" value={voidReason} onChange={event => setVoidReason(event.target.value)} className="mt-2 min-h-20 w-full resize-none rounded-[0.75rem] border border-rose-200 bg-white p-2 text-xs outline-none focus:ring-2 focus:ring-rose-200 dark:border-rose-900 dark:bg-slate-950" placeholder="说明为何该版本不应继续作为活动证据" /><div className="mt-2 flex justify-end gap-2"><button type="button" onClick={() => { setVoidOpen(false); setVoidReason(''); }} className="rounded-full px-3 py-1.5 text-xs text-slate-500">取消</button><button type="button" disabled={!voidReason.trim()} onClick={handleVoid} className="rounded-full bg-rose-500 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-35">确认作废</button></div></div>}
        </section>

        <section className="rounded-[1.125rem] border border-slate-200/70 bg-white p-4 shadow-apple-sm dark:border-slate-700/60 dark:bg-slate-900"><h3 className="flex items-center gap-2 text-sm font-black text-slate-950 dark:text-white"><HardDrive size={17} className="text-cyan-500" />存储观察</h3><div className="mt-3 text-2xl font-black text-slate-950 dark:text-white">{formatBytes(storageBytes)}</div><div className="mt-1 text-xs text-slate-500">V2 有效样本 {observedV2Days} / 10 日</div><div className="mt-3 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"><div className="h-full rounded-full bg-cyan-500" style={{ width: `${Math.min(100, observedV2Days / 10 * 100)}%` }} /></div><p className="mt-3 text-[11px] leading-5 text-slate-500">满 10 个真实交易日后再评估 R2；当前不因免费额度静默丢弃证据。</p></section>
      </aside>
      </div>
    </div>
  );
};
