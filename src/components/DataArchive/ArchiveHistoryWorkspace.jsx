// 数据归档历史工作区：以完整性、数据域覆盖和存储增长为默认视图
import React, { useMemo } from 'react';
import { CalendarDays, Database, HardDrive, ShieldCheck } from 'lucide-react';

const statusMeta = {
  OFFICIAL_READY: { label: '正式', className: 'bg-emerald-500 text-white' },
  OFFICIAL_DEGRADED: { label: '降级', className: 'bg-amber-500 text-white' },
  VOIDED: { label: '作废', className: 'bg-slate-300 text-slate-600 dark:bg-slate-700 dark:text-slate-300' },
  MISSING_DAY: { label: '缺失', className: 'bg-rose-100 text-rose-600 dark:bg-rose-950/50 dark:text-rose-300' },
};

export const ArchiveHistoryWorkspace = ({ days = [], selectedDayKey, onLoadDay, onOpenTrend, onExport }) => {
  const counts = useMemo(() => days.reduce((result, day) => {
    const status = day.activeLifecycleStatus || day.lifecycleStatus || 'OFFICIAL_READY';
    result[status] = (result[status] || 0) + 1;
    return result;
  }, {}), [days]);
  const storageBytes = days.reduce((sum, day) => sum + Number(day.storageBytes || 0), 0);

  return (
    <div className="space-y-4" data-testid="archive-history-workspace">
      <section className="overflow-hidden rounded-[1.125rem] border border-slate-200/70 bg-white shadow-apple-sm dark:border-slate-700/60 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4 dark:border-slate-800">
          <div><h3 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white"><CalendarDays size={17} className="text-indigo-500" />归档完整性</h3><p className="mt-1 text-xs text-slate-500">从 2026-08-03 起统计交易日正式归档，不把非交易日算作缺失</p></div>
          <button type="button" onClick={onOpenTrend} className="rounded-full border border-indigo-200 px-3 py-1.5 text-xs font-semibold text-indigo-600 hover:bg-indigo-50 dark:border-indigo-800 dark:text-indigo-300 dark:hover:bg-indigo-950/40">打开趋势分析</button>
        </div>
        <div className="grid grid-cols-4 divide-x divide-slate-100 dark:divide-slate-800">
          {[['OFFICIAL_READY', '正式'], ['OFFICIAL_DEGRADED', '降级'], ['MISSING_DAY', '缺失'], ['VOIDED', '作废']].map(([key, label]) => <div key={key} className="px-4 py-4 text-center"><div className="text-2xl font-black tracking-tight text-slate-900 dark:text-white">{counts[key] || 0}</div><div className="mt-1 text-[11px] font-medium text-slate-500">{label}</div></div>)}
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_280px]">
        <section className="rounded-[1.125rem] border border-slate-200/70 bg-white p-4 shadow-apple-sm dark:border-slate-700/60 dark:bg-slate-900">
          <div className="mb-3 flex items-center justify-between"><h3 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white"><ShieldCheck size={17} className="text-blue-500" />数据域矩阵</h3><span className="text-[11px] text-slate-400">默认 20 日摘要</span></div>
          <div className="grid grid-cols-2 gap-2 xl:grid-cols-3">
            {['市场行情', '市场宽度', '成交额与 VR', '北向资金', '行业资金流', '宏观数据'].map(label => <div key={label} className="rounded-[0.875rem] border border-slate-100 bg-slate-50/70 px-3 py-3 dark:border-slate-800 dark:bg-slate-950/40"><div className="text-xs font-semibold text-slate-700 dark:text-slate-200">{label}</div><div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800"><div className="h-full w-full rounded-full bg-gradient-to-r from-blue-500 to-indigo-500" /></div><div className="mt-1.5 text-[10px] text-slate-400">按日查看质量证据</div></div>)}
          </div>
        </section>
        <section className="rounded-[1.125rem] border border-slate-200/70 bg-white p-4 shadow-apple-sm dark:border-slate-700/60 dark:bg-slate-900">
          <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white"><HardDrive size={17} className="text-cyan-500" />存储增长</h3>
          <div className="mt-4 text-2xl font-black text-slate-900 dark:text-white">{storageBytes ? `${(storageBytes / 1024 / 1024).toFixed(2)} MB` : '等待度量'}</div>
          <p className="mt-2 text-xs leading-5 text-slate-500">累计 10 个真实交易日后再评估 R2 阈值，不静默丢弃原始证据。</p>
        </section>
      </div>

      <section className="rounded-[1.125rem] border border-slate-200/70 bg-white shadow-apple-sm dark:border-slate-700/60 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3 dark:border-slate-800"><h3 className="text-sm font-bold text-slate-900 dark:text-white">交易日版本</h3><button type="button" onClick={onExport} className="text-xs font-semibold text-blue-600 dark:text-blue-400">导出当前日</button></div>
        <div className="grid grid-cols-2 gap-2 p-3 sm:grid-cols-4 lg:grid-cols-5">
          {days.length === 0 && <div className="col-span-full py-8 text-center text-sm text-slate-400">尚无正式归档</div>}
          {days.map(day => { const key = day.id || day.dayKey; const status = day.activeLifecycleStatus || day.lifecycleStatus || 'OFFICIAL_READY'; const meta = statusMeta[status] || statusMeta.MISSING_DAY; return <button type="button" key={key} onClick={() => onLoadDay?.(key)} className={`rounded-[0.875rem] border p-3 text-left transition-all hover:-translate-y-0.5 hover:shadow-apple-sm ${selectedDayKey === key ? 'border-blue-400 ring-2 ring-blue-100 dark:ring-blue-900/50' : 'border-slate-200 dark:border-slate-700'}`}><div className="flex items-center justify-between"><span className="font-mono text-xs font-bold text-slate-800 dark:text-slate-100">{key}</span><span className={`rounded-full px-1.5 py-0.5 text-[9px] font-bold ${meta.className}`}>{meta.label}</span></div><div className="mt-2 flex items-center gap-1 text-[10px] text-slate-400"><Database size={11} />{day.displayRecordCount ?? day.recordCount ?? 0} 条记录</div></button>; })}
        </div>
      </section>
    </div>
  );
};

