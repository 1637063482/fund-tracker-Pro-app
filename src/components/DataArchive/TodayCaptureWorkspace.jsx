// 今日收盘归档工作区：以数据域卡片组织人工采集、质量校验与正式发布前审阅
import React, { useMemo } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Building2,
  Check,
  CheckCircle2,
  CircleDollarSign,
  Clock3,
  Gauge,
  RefreshCw,
  Sparkles,
} from 'lucide-react';

const DOMAIN_DEFINITIONS = [
  { id: 'market', label: '市场行情', description: '13 个指数与 ETF 的收盘、1 分钟分时及 120 根日周月 K 线', kind: 'archive-market', icon: Activity, accent: 'blue' },
  { id: 'breadth', label: '市场宽度', description: '涨跌分布、涨跌停与赚钱效应', kind: 'archive-breadth', icon: Gauge, accent: 'violet' },
  { id: 'turnover', label: '成交额与 VR', description: '两市成交额及历史派生指标资格', kind: 'archive-turnover', icon: BarChart3, accent: 'cyan' },
  { id: 'mainFundFlow', label: '上证指数主力资金流（东方财富口径）', description: '展示东方财富原始金额；单位待核验。收盘后完整性是正式发布门槛', kind: 'archive-main-fund-flow', icon: CircleDollarSign, accent: 'amber' },
  { id: 'sectorFlow', label: '行业资金流', description: '行业主力净流入与排名快照', kind: 'archive-sectorflow', icon: Building2, accent: 'rose' },
  { id: 'macro', label: '宏观数据', description: '可用时点、发布日期与数值证据', kind: 'archive-macro', icon: Sparkles, accent: 'indigo' },
];

const STATUS_META = {
  READY: { label: '校验通过', dot: 'bg-emerald-500', text: 'text-emerald-700 dark:text-emerald-300', surface: 'border-emerald-200/80 dark:border-emerald-900/60' },
  DEGRADED: { label: '需要确认', dot: 'bg-amber-500', text: 'text-amber-700 dark:text-amber-300', surface: 'border-amber-200/80 dark:border-amber-900/60' },
  MISSING: { label: '数据缺失', dot: 'bg-rose-500', text: 'text-rose-700 dark:text-rose-300', surface: 'border-rose-200/80 dark:border-rose-900/60' },
  ERROR: { label: '采集失败', dot: 'bg-rose-500', text: 'text-rose-700 dark:text-rose-300', surface: 'border-rose-200/80 dark:border-rose-900/60' },
  STALE: { label: '数据过期', dot: 'bg-orange-500', text: 'text-orange-700 dark:text-orange-300', surface: 'border-orange-200/80 dark:border-orange-900/60' },
  FETCHING: { label: '采集中', dot: 'bg-blue-500 animate-pulse', text: 'text-blue-700 dark:text-blue-300', surface: 'border-blue-200/80 dark:border-blue-900/60' },
  WAITING: { label: '等待采集', dot: 'bg-slate-300 dark:bg-slate-600', text: 'text-slate-500 dark:text-slate-400', surface: 'border-slate-200/80 dark:border-slate-700/60' },
};

const ACCENT_CLASSES = {
  blue: 'bg-blue-50 text-blue-600 dark:bg-blue-950/50 dark:text-blue-300',
  violet: 'bg-violet-50 text-violet-600 dark:bg-violet-950/50 dark:text-violet-300',
  cyan: 'bg-cyan-50 text-cyan-600 dark:bg-cyan-950/50 dark:text-cyan-300',
  amber: 'bg-amber-50 text-amber-600 dark:bg-amber-950/50 dark:text-amber-300',
  rose: 'bg-rose-50 text-rose-600 dark:bg-rose-950/50 dark:text-rose-300',
  indigo: 'bg-indigo-50 text-indigo-600 dark:bg-indigo-950/50 dark:text-indigo-300',
};

const getAssetIdentity = (asset, index) => asset?.name || asset?.symbol || asset?.code || `资产 ${index + 1}`;
const FIELD_LABELS = {
  snapshot: '收盘快照',
  today: '当日成交额',
  average5: '近 5 日均额',
  average20: '近 20 日均额',
  vr: '成交量比率',
  completeSnapshot: '完整行业快照',
  indicators: '宏观指标集合',
  totalCount: '市场总家数',
  limitUpCount: '涨停家数',
  limitDownCount: '跌停家数',
  scope: '统计口径',
  sectors: '行业列表',
  sectorSnapshotCount: '行业快照数量',
  mainNetDirection: '主力净流向方向',
  superLargeNetDirection: '超大单净流向方向',
  mainInflow: '主力流入金额',
  mainOutflow: '主力流出金额',
  mainNetInflow: '主力净流入金额',
  superLargeInflow: '超大单流入金额',
  superLargeOutflow: '超大单流出金额',
  superLargeNetInflow: '超大单净流入金额',
  cpiYoY: 'CPI 同比',
  pmi: '制造业 PMI',
  m2BalanceWanYi: 'M2 余额',
  m2YoY: 'M2 同比',
  socialFinancingStockWanYi: '社融存量',
  socialFinancingStockYoY: '社融存量同比',
  socialFinancingIncrementWanYi: '社融增量',
  lpr1Y: '1 年期 LPR',
  lpr5Y: '5 年期以上 LPR',
};
const issueFieldLabel = (fieldId = '') => {
  if (fieldId.startsWith('quote:')) return `收盘行情（${fieldId.slice(6)}）`;
  if (fieldId.startsWith('intraday:')) return `一分钟分时（${fieldId.slice(9)}）`;
  if (fieldId.startsWith('daily:')) return `日线事实（${fieldId.slice(6)}）`;
  return FIELD_LABELS[fieldId] || fieldId || '未知字段';
};

export const TodayCaptureWorkspace = ({
  state,
  sourceRecords,
  qualityIssues,
  onFetch,
  onDiscardDraft,
  onOpenRecordDetail,
}) => {
  const domains = useMemo(() => DOMAIN_DEFINITIONS.map(definition => {
    const record = sourceRecords.find(item => item.kind === definition.kind);
    const qualityStatus = state.qualitySummary?.domainStatuses?.[definition.id];
    return {
      ...definition,
      record,
      status: String(qualityStatus === 'FAILED' ? 'ERROR' : qualityStatus || record?.status || (state.fetching ? 'FETCHING' : 'WAITING')).toUpperCase(),
    };
  }), [sourceRecords, state.fetching, state.qualitySummary]);
  const readyCount = domains.filter(domain => domain.status === 'READY').length;
  const marketAssets = domains[0].record?.data?.assets || [];
  const phase = state.fetching ? '正在采集' : sourceRecords.length > 0 ? '等待发布审阅' : '等待收盘采集';

  return (
    <div className="space-y-4" data-testid="today-capture-workspace">
      <section className="relative overflow-hidden rounded-[1.25rem] border border-slate-200/70 bg-slate-950 px-6 py-5 text-white shadow-apple-lg dark:border-slate-700/70">
        <div className="pointer-events-none absolute -right-20 -top-24 h-64 w-64 rounded-full bg-blue-500/20 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 left-1/3 h-48 w-48 rounded-full bg-violet-500/15 blur-3xl" />
        <div className="relative flex items-center justify-between gap-8">
          <div className="min-w-0">
            <div className="mb-3 flex items-center gap-2 text-[11px] font-bold tracking-[0.18em] text-blue-300">
              <span className="h-1.5 w-1.5 rounded-full bg-blue-400" />
              收盘归档会话
            </div>
            <h3 className="text-2xl font-black tracking-tight">今日收盘归档</h3>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-300">
              收盘后人工发起采集。数据先停留在本地预览，完成字段校验与问题审阅后，才会发布为不可覆写的正式版本。
            </p>
            <div className="mt-4 flex items-center gap-2 text-xs font-semibold text-slate-300" aria-label="归档处理流程">
              <span className="rounded-full bg-white/10 px-3 py-1.5">采集</span><ArrowRight size={13} />
              <span className="rounded-full bg-white/10 px-3 py-1.5">校验</span><ArrowRight size={13} />
              <span className="rounded-full bg-white/10 px-3 py-1.5">发布</span>
              <span className="sr-only">采集 → 校验 → 发布</span>
            </div>
          </div>
          <div className="shrink-0 text-right">
            <div className="font-mono text-sm font-bold text-slate-200">{state.dayKey || state.selectedDayKey || '—'}</div>
            <div className="mt-1 text-xs text-slate-400">{phase}</div>
            <button
              type="button"
              onClick={onFetch}
              disabled={state.captureAllowed === false || state.fetching || state.saving}
              className="mt-4 inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-white px-5 py-2.5 text-sm font-bold text-slate-950 shadow-lg transition-all hover:-translate-y-0.5 hover:bg-blue-50 active:translate-y-0 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <RefreshCw size={16} className={state.fetching ? 'animate-spin' : ''} />
              {state.fetching ? '正在采集…' : state.captureAllowed === false ? '非交易日不采集' : '开始收盘采集'}
            </button>
            {sourceRecords.length > 0 && <button type="button" onClick={onDiscardDraft} className="mt-2 block w-full text-center text-xs font-bold text-slate-400 transition-colors hover:text-rose-300">删除本地草稿</button>}
          </div>
        </div>
      </section>

      {qualityIssues.length > 0 && (
        <section className="rounded-[1.125rem] border border-amber-200/80 bg-amber-50/80 p-4 dark:border-amber-900/60 dark:bg-amber-950/25">
          <div className="flex items-center justify-between gap-4">
            <h3 className="flex items-center gap-2 text-sm font-bold text-amber-950 dark:text-amber-100"><AlertTriangle size={17} />发布前问题</h3>
            <span className="rounded-full bg-amber-200/70 px-2.5 py-1 text-[10px] font-black text-amber-900 dark:bg-amber-900/70 dark:text-amber-100">{qualityIssues.length} 项待审阅</span>
          </div>
          <div className="mt-3 grid gap-2 lg:grid-cols-2">
            {qualityIssues.map((issue, index) => (
              <div key={`${issue.domainId}-${issue.fieldId}-${index}`} className="rounded-[0.875rem] border border-amber-200/60 bg-white/70 px-3 py-2.5 text-xs dark:border-amber-900/40 dark:bg-slate-900/55">
                <div className="font-bold text-amber-950 dark:text-amber-100">{DOMAIN_DEFINITIONS.find(domain => domain.id === issue.domainId)?.label || '数据质量'} · {issueFieldLabel(issue.fieldId)}</div>
                <div className="mt-1 leading-5 text-amber-800 dark:text-amber-300">{issue.reason || ({ MISSING: '数据缺失', STALE: '数据过期', INVALID: '数据无效', CONFLICT: '来源冲突', UNAVAILABLE_DEPENDENCY: '依赖来源不可用' }[issue.status]) || '数据不完整'}</div>
              </div>
            ))}
          </div>
        </section>
      )}

      <section aria-label="今日数据域" className="grid grid-cols-2 gap-3 xl:grid-cols-3">
        {domains.map(domain => {
          const Icon = domain.icon;
          const status = STATUS_META[domain.status] || STATUS_META.WAITING;
          const isMarket = domain.id === 'market';
          return (
            <button
              type="button"
              key={domain.id}
              data-testid="archive-domain-card"
              aria-label={domain.record ? `打开${domain.label}证据查看器` : `${domain.label}尚无预览证据`}
              disabled={!domain.record}
              onClick={domain.record ? event => onOpenRecordDetail(domain.record, event) : undefined}
              className={`group flex min-h-44 flex-col rounded-[1.125rem] border bg-white p-4 text-left shadow-apple-sm transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 focus-visible:ring-offset-2 enabled:cursor-pointer enabled:hover:-translate-y-0.5 enabled:hover:shadow-apple-lg disabled:cursor-default dark:bg-slate-900 ${status.surface} ${isMarket ? 'xl:col-span-2' : ''}`}
            >
              <div className="flex items-start justify-between gap-4">
                <div className="flex min-w-0 items-center gap-3">
                  <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-[0.875rem] ${ACCENT_CLASSES[domain.accent]}`}><Icon size={19} /></div>
                  <div className="min-w-0">
                    <h4 className="text-sm font-black text-slate-900 dark:text-white">{domain.label}</h4>
                    <p className="mt-1 text-[11px] leading-4 text-slate-500 dark:text-slate-400">{domain.description}</p>
                  </div>
                </div>
                <span className={`inline-flex shrink-0 items-center gap-1.5 text-[10px] font-black ${status.text}`}><span className={`h-1.5 w-1.5 rounded-full ${status.dot}`} />{status.label}</span>
              </div>

              {isMarket ? (
                <div className="mt-4 grid grid-cols-[auto_minmax(0,1fr)] items-start gap-4">
                  <div className="rounded-[0.875rem] bg-slate-950 px-4 py-3 text-white dark:bg-slate-800">
                    <div className="font-mono text-2xl font-black">{marketAssets.length} / 13</div>
                    <div className="mt-1 text-[10px] text-slate-400">目标资产已返回</div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {marketAssets.length > 0
                      ? marketAssets.slice(0, 13).map((asset, index) => <span key={asset.code || asset.symbol || index} className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-1 text-[9px] font-semibold text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"><Check size={10} />{getAssetIdentity(asset, index)}</span>)
                      : <span className="text-[11px] text-slate-400">采集后逐项显示 13 个目标资产的返回状态</span>}
                  </div>
                </div>
              ) : (
                <div className="mt-4 flex-1 rounded-[0.875rem] bg-slate-50/80 px-3 py-2.5 text-[11px] leading-5 text-slate-500 dark:bg-slate-950/40 dark:text-slate-400">
                  {domain.record ? `证据时间：${domain.record.capturedAt ? new Date(domain.record.capturedAt).toLocaleString('zh-CN', { hour12: false }) : '待记录'}` : '采集完成后在这里显示字段级质量结论与证据时间。'}
                </div>
              )}
            </button>
          );
        })}
      </section>

      <section className="flex items-center justify-between rounded-[1rem] border border-slate-200/70 bg-white px-4 py-3 shadow-apple-sm dark:border-slate-700/60 dark:bg-slate-900">
        <div className="flex items-center gap-3">
          <div className={`flex h-9 w-9 items-center justify-center rounded-full ${readyCount === domains.length ? 'bg-emerald-100 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-300' : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-300'}`}>
            {readyCount === domains.length ? <CheckCircle2 size={17} /> : <Clock3 size={17} />}
          </div>
          <div><div className="text-xs font-bold text-slate-800 dark:text-slate-100">数据域校验进度</div><div className="mt-0.5 text-[11px] text-slate-500">{readyCount} / {domains.length} 个数据域通过；发布动作在底部统一执行</div></div>
        </div>
        <div className="h-1.5 w-40 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"><div className="h-full rounded-full bg-gradient-to-r from-blue-500 to-emerald-500 transition-all" style={{ width: `${readyCount / domains.length * 100}%` }} /></div>
      </section>
    </div>
  );
};
