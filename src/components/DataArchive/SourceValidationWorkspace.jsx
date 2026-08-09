// 数据源验证工作区：展示采集配置证据、认证进度与 LLM 推广边界
import React from 'react';
import { ArrowUpRight, BadgeCheck, FlaskConical, ShieldAlert } from 'lucide-react';

const DEFAULT_PROFILES = [
  { profileId: 'market', label: '市场收盘行情', critical: true },
  { profileId: 'intraday', label: '1 分钟分时', critical: true },
  { profileId: 'breadth', label: '市场宽度', critical: true },
  { profileId: 'turnover', label: '成交额与 VR', critical: true },
  { profileId: 'northbound', label: '北向资金', critical: true },
  { profileId: 'sectorFlow', label: '行业资金流', critical: true },
  { profileId: 'macro', label: '宏观数据', critical: false },
];

export const SourceValidationWorkspace = ({ profiles = [], onCreatePromotionContract }) => {
  const byId = new Map(profiles.map(profile => [profile.profileId, profile]));
  const visible = DEFAULT_PROFILES.map(defaultProfile => ({ status: 'CANDIDATE', validObservedDays: [], versionKey: '待记录', ...defaultProfile, ...(byId.get(defaultProfile.profileId) || {}) }));
  return (
    <div className="space-y-4" data-testid="source-validation-workspace">
      <section className="rounded-[1.125rem] border border-violet-200/70 bg-gradient-to-br from-violet-50 via-white to-blue-50 p-5 shadow-apple-sm dark:border-violet-900/60 dark:from-violet-950/30 dark:via-slate-900 dark:to-blue-950/30">
        <div className="flex items-start justify-between gap-6"><div><h3 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white"><FlaskConical size={18} className="text-violet-500" />采集能力验证台</h3><p className="mt-1.5 max-w-2xl text-xs leading-5 text-slate-600 dark:text-slate-300">认证判断获取方式是否稳定、语义是否可信。它与某一天的归档质量分开，也不会把归档数据自动注入 LLM。</p></div><div className="rounded-full bg-violet-100 px-3 py-1 text-[10px] font-bold text-violet-700 dark:bg-violet-900/50 dark:text-violet-200">独立系统边界</div></div>
      </section>
      <div className="grid gap-3 lg:grid-cols-2">
        {visible.map(profile => { const threshold = profile.critical ? 10 : 5; const count = profile.validObservedDays?.length || 0; const pct = Math.min(100, count / threshold * 100); return <article key={profile.profileId} className="rounded-[1rem] border border-slate-200/70 bg-white p-4 shadow-apple-sm dark:border-slate-700/60 dark:bg-slate-900"><div className="flex items-start justify-between"><div><h4 className="text-sm font-bold text-slate-800 dark:text-slate-100">{profile.label}</h4><p className="mt-1 font-mono text-[10px] text-slate-400">{profile.versionKey}</p></div><span className={`rounded-full px-2 py-1 text-[10px] font-black ${profile.status === 'CERTIFIED' ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300' : profile.status === 'SUSPENDED' ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300' : 'bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300'}`}>{profile.status}</span></div><div className="mt-4 flex items-center justify-between text-[11px]"><span className="font-semibold text-slate-600 dark:text-slate-300">{count} / {threshold} 个有效交易日</span><span className="text-slate-400">{Math.round(pct)}%</span></div><div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"><div className="h-full rounded-full bg-gradient-to-r from-violet-500 to-blue-500 transition-all" style={{ width: `${pct}%` }} /></div><div className="mt-3 flex items-center gap-1.5 text-[10px] text-slate-400">{profile.status === 'CERTIFIED' ? <BadgeCheck size={12} /> : <ShieldAlert size={12} />}需包含失败路径演练；版本或运行路径变化后重新观察</div></article>; })}
      </div>
      <section className="flex items-center justify-between rounded-[1rem] border border-slate-200/70 bg-white p-4 shadow-apple-sm dark:border-slate-700/60 dark:bg-slate-900"><div><h3 className="text-sm font-bold text-slate-900 dark:text-white">LLM 推广候选</h3><p className="mt-1 text-xs text-slate-500">仅生成参数、模式、质量门槛与采样差异合同，初始状态为 NOT_IMPLEMENTED。</p></div><button type="button" onClick={onCreatePromotionContract} className="inline-flex items-center gap-1 rounded-full bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-700 dark:bg-white dark:text-slate-900"><ArrowUpRight size={14} />生成技术合同</button></section>
    </div>
  );
};
