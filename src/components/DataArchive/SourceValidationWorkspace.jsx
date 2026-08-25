// 数据源验证工作区：以采集配置为单位展示稳定性、语义证据、失败演练与推广边界
import React, { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  BadgeCheck,
  CheckCircle2,
  ClipboardCheck,
  FlaskConical,
  History,
  Search,
  ShieldAlert,
} from 'lucide-react';

const DEFAULT_PROFILES = [
  { profileId: 'market', label: '市场收盘行情', critical: true },
  { profileId: 'intraday', label: '1 分钟分时', critical: true },
  { profileId: 'breadth', label: '市场宽度', critical: true },
  { profileId: 'turnover', label: '成交额与 VR', critical: true },
  { profileId: 'mainFundFlow', label: '上证指数主力资金流（东方财富口径）', critical: false },
  { profileId: 'sectorFlow', label: '行业资金流', critical: true },
  { profileId: 'macro', label: '宏观数据', critical: false },
];

const STATUS_META = {
  CANDIDATE: { label: '待观察', className: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300', dot: 'bg-slate-400' },
  OBSERVING: { label: '观察中', className: 'bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300', dot: 'bg-amber-500' },
  CERTIFIED: { label: '已认证', className: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300', dot: 'bg-emerald-500' },
  SUSPENDED: { label: '已暂停', className: 'bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300', dot: 'bg-rose-500' },
};

const formatDateTime = value => {
  if (!value) return '尚未记录';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString('zh-CN', { hour12: false });
};

export const SourceValidationWorkspace = ({ profiles = [], onCreatePromotionContract }) => {
  const visible = useMemo(() => {
    const byId = new Map(profiles.map(profile => [profile.profileId, profile]));
    return DEFAULT_PROFILES.map(defaultProfile => ({
      status: 'CANDIDATE',
      validObservedDays: [],
      retrievalObservedDays: [],
      failureExerciseDays: [],
      consecutiveAnomalies: 0,
      versionKey: '尚未记录配置版本',
      ...defaultProfile,
      ...(byId.get(defaultProfile.profileId) || {}),
    }));
  }, [profiles]);
  const [selectedProfileId, setSelectedProfileId] = useState(visible[0]?.profileId || 'market');
  const [query, setQuery] = useState('');
  const selected = visible.find(profile => profile.profileId === selectedProfileId) || visible[0];
  const filtered = visible.filter(profile => profile.label.includes(query.trim()));
  const threshold = selected?.critical ? 10 : 5;
  const validCount = selected?.validObservedDays?.length || 0;
  const retrievalCount = selected?.retrievalObservedDays?.length || 0;
  const failureCount = selected?.failureExerciseDays?.length || 0;
  const certifiedProfiles = visible.filter(profile => profile.status === 'CERTIFIED');

  return (
    <div className="space-y-4" data-testid="source-validation-workspace">
      <section className="relative overflow-hidden rounded-[1.25rem] border border-violet-200/70 bg-slate-950 p-5 text-white shadow-apple-lg dark:border-violet-900/60">
        <div className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full bg-violet-500/25 blur-3xl" />
        <div className="relative flex items-start justify-between gap-6"><div><div className="mb-2 flex items-center gap-2 text-[11px] font-bold tracking-[0.16em] text-violet-300"><FlaskConical size={15} />数据获取先验验证</div><h3 className="text-xl font-black">采集配置认证</h3><p className="mt-2 max-w-3xl text-sm leading-6 text-slate-300">分别验证接口获取是否稳定、字段语义是否可信和失败路径是否可控。认证只生成获取方式的技术合同，不会把归档数据注入 LLM。</p></div><div className="grid shrink-0 grid-cols-2 gap-2"><div className="rounded-[0.875rem] bg-white/10 px-4 py-3 text-center"><div className="text-xl font-black">{certifiedProfiles.length}</div><div className="text-[10px] text-slate-400">已认证配置</div></div><div className="rounded-[0.875rem] bg-white/10 px-4 py-3 text-center"><div className="text-xl font-black">{visible.length}</div><div className="text-[10px] text-slate-400">全部配置</div></div></div></div>
      </section>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_390px]">
        <section className="rounded-[1.125rem] border border-slate-200/70 bg-white p-4 shadow-apple-sm dark:border-slate-700/60 dark:bg-slate-900">
          <div className="mb-4 flex items-center justify-between gap-4"><div><h3 className="text-sm font-black text-slate-950 dark:text-white">采集配置清单</h3><p className="mt-1 text-xs text-slate-500">关键配置需 10 个语义有效交易日，普通配置需 5 日</p></div><label className="flex items-center gap-2 rounded-full border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"><Search size={14} className="text-slate-400" /><span className="sr-only">筛选采集配置</span><input value={query} onChange={event => setQuery(event.target.value)} placeholder="筛选配置" className="w-28 bg-transparent text-xs outline-none" /></label></div>
          <div className="grid grid-cols-2 gap-2">
            {filtered.map(profile => {
              const profileThreshold = profile.critical ? 10 : 5;
              const count = profile.validObservedDays?.length || 0;
              const meta = STATUS_META[profile.status] || STATUS_META.CANDIDATE;
              const selectedCard = profile.profileId === selected?.profileId;
              return <button key={profile.profileId} type="button" aria-label={`查看 ${profile.label}认证证据`} onClick={() => setSelectedProfileId(profile.profileId)} className={`rounded-[1rem] border p-4 text-left transition-all hover:-translate-y-0.5 hover:shadow-apple-sm ${selectedCard ? 'border-violet-400 bg-violet-50/50 ring-2 ring-violet-100 dark:bg-violet-950/30 dark:ring-violet-900/40' : 'border-slate-200 dark:border-slate-700'}`}><div className="flex items-start justify-between gap-2"><div><div className="text-sm font-black text-slate-800 dark:text-slate-100">{profile.label}</div><div className="mt-1 text-[10px] text-slate-400">{profile.critical ? '关键配置' : '普通配置'} · {profileThreshold} 日门槛</div></div><span className={`rounded-full px-2 py-1 text-[9px] font-black ${meta.className}`}>{meta.label}</span></div><div className="mt-4 flex items-center justify-between text-[10px]"><span className="font-bold text-slate-600 dark:text-slate-300">语义有效 {count}/{profileThreshold}</span><span className="text-slate-400">抓取稳定 {profile.retrievalObservedDays?.length || 0} 日</span></div><div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"><div className="h-full rounded-full bg-gradient-to-r from-violet-500 to-blue-500" style={{ width: `${Math.min(100, count / profileThreshold * 100)}%` }} /></div></button>;
            })}
          </div>
        </section>

        <aside className="rounded-[1.125rem] border border-slate-200/70 bg-white p-4 shadow-apple-sm dark:border-slate-700/60 dark:bg-slate-900">
          <div className="flex items-start justify-between gap-3"><div><h3 className="flex items-center gap-2 text-sm font-black text-slate-950 dark:text-white"><ClipboardCheck size={17} className="text-violet-500" />认证证据</h3><p className="mt-1 text-xs text-slate-500">{selected?.label}</p></div><span className={`rounded-full px-2.5 py-1 text-[10px] font-black ${(STATUS_META[selected?.status] || STATUS_META.CANDIDATE).className}`}>{(STATUS_META[selected?.status] || STATUS_META.CANDIDATE).label}</span></div>
          <div className="mt-4 space-y-2">
            {selected?.profileId === 'mainFundFlow' && <div className="rounded-[0.875rem] bg-amber-50 p-3 text-xs leading-5 text-amber-800 dark:bg-amber-950/30 dark:text-amber-200">展示东方财富原始金额；单位待核验；收盘后金额字段不完整时禁止普通正式发布</div>}
            <div className="rounded-[0.875rem] bg-slate-50 p-3 dark:bg-slate-950/45"><div className="text-[10px] font-bold text-slate-400">配置版本组合</div><div className="mt-1 break-all font-mono text-xs font-bold text-slate-700 dark:text-slate-200">{selected?.versionKey}</div></div>
            <div className="grid grid-cols-2 gap-2"><div className="rounded-[0.875rem] bg-blue-50 p-3 dark:bg-blue-950/35"><div className="text-[10px] text-blue-600 dark:text-blue-300">语义有效日</div><div className="mt-1 text-lg font-black text-slate-900 dark:text-white">{validCount} / {threshold}</div></div><div className="rounded-[0.875rem] bg-cyan-50 p-3 dark:bg-cyan-950/35"><div className="text-[10px] text-cyan-600 dark:text-cyan-300">抓取稳定记录</div><div className="mt-1 text-lg font-black text-slate-900 dark:text-white">{retrievalCount} 日</div></div></div>
            <div className={`flex items-center gap-2 rounded-[0.875rem] p-3 text-xs ${failureCount > 0 ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/35 dark:text-emerald-300' : 'bg-amber-50 text-amber-700 dark:bg-amber-950/35 dark:text-amber-300'}`}>{failureCount > 0 ? <CheckCircle2 size={15} /> : <ShieldAlert size={15} />}<span className="font-bold">{failureCount > 0 ? `失败路径已演练 ${failureCount} 次` : '失败路径尚未演练'}</span></div>
          </div>
          <dl className="mt-4 space-y-2 text-xs"><div className="flex justify-between gap-3"><dt className="text-slate-400">最后校验</dt><dd className="text-right font-semibold text-slate-700 dark:text-slate-200">{formatDateTime(selected?.lastValidatedAt)}</dd></div><div className="flex justify-between"><dt className="text-slate-400">连续异常</dt><dd className="font-semibold text-slate-700 dark:text-slate-200">{selected?.consecutiveAnomalies || 0} 次</dd></div><div className="flex justify-between"><dt className="text-slate-400">运行边界</dt><dd className="font-semibold text-slate-700 dark:text-slate-200">归档专用路径</dd></div></dl>
          {retrievalCount > 0 && validCount === 0 && <div className="mt-4 rounded-[0.875rem] border border-blue-200/60 bg-blue-50 p-3 text-[11px] leading-5 text-blue-700 dark:border-blue-900/50 dark:bg-blue-950/30 dark:text-blue-300">已有 {retrievalCount} 日抓取稳定性记录；旧版缺少原始响应或哈希，不能计入语义有效日。</div>}
        </aside>
      </div>

      <section className="flex items-center justify-between rounded-[1.125rem] border border-slate-200/70 bg-white p-4 shadow-apple-sm dark:border-slate-700/60 dark:bg-slate-900"><div className="flex items-center gap-3"><div className="flex h-10 w-10 items-center justify-center rounded-[0.875rem] bg-slate-950 text-white dark:bg-white dark:text-slate-950">{certifiedProfiles.length > 0 ? <BadgeCheck size={19} /> : <History size={19} />}</div><div><h3 className="text-sm font-black text-slate-950 dark:text-white">LLM 获取方式推广候选</h3><p className="mt-1 text-xs text-slate-500">只生成接口、参数、质量门槛和采样差异合同；不会修改 LLM 注入代码</p></div></div><button type="button" onClick={() => onCreatePromotionContract?.(selected)} disabled={selected?.status !== 'CERTIFIED' || !onCreatePromotionContract} className="inline-flex items-center gap-1.5 rounded-full bg-slate-950 px-4 py-2 text-xs font-bold text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-35 dark:bg-white dark:text-slate-950"><ArrowUpRight size={14} />{selected?.status === 'CERTIFIED' ? '生成技术合同' : '认证后可生成'}</button></section>
    </div>
  );
};
