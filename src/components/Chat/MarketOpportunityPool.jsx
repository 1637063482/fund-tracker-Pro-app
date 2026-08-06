// 市场机会池：展示由每日市场复核持续维护的独立研究记录，不承载用户待办或自动交易。
import React, { useMemo } from 'react';
import { Radar, Target, X } from 'lucide-react';

const ACTIVE_STATUSES = new Set(['WATCHING', 'ARMED', 'ENTERABLE']);

const STATUS_META = {
  WATCHING: { label: '持续观察', className: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300' },
  ARMED: { label: '接近入场', className: 'bg-amber-50 text-amber-700 dark:bg-amber-900/20 dark:text-amber-300' },
  ENTERABLE: { label: '可考虑首笔介入', className: 'bg-rose-50 text-rose-700 dark:bg-rose-900/20 dark:text-rose-300' },
};

export const getActiveMarketOpportunities = (opportunities) => (
  (Array.isArray(opportunities) ? opportunities : [])
    .filter(opportunity => ACTIVE_STATUSES.has(opportunity.status))
    .sort((left, right) => {
      const statusOrder = { ENTERABLE: 0, ARMED: 1, WATCHING: 2 };
      const statusDifference = (statusOrder[left.status] ?? 3) - (statusOrder[right.status] ?? 3);
      if (statusDifference !== 0) return statusDifference;
      return String(right.updatedAt || '').localeCompare(String(left.updatedAt || ''));
    })
);

export const MarketOpportunityPool = ({
  opportunities,
  isOpen,
  onClose,
  triggerRect = null,
  isOpening = false,
  isClosing = false,
  speed = 1.0,
}) => {
  const flip = useMemo(() => {
    if (!triggerRect) return null;
    const cx = window.innerWidth / 2;
    const cy = window.innerHeight / 2;
    const bx = triggerRect.left + triggerRect.width / 2;
    const by = triggerRect.top + triggerRect.height / 2;
    return { tx: bx - cx, ty: by - cy, scale: Math.max(triggerRect.width / 600, 0.12) };
  }, [triggerRect]);

  if (!isOpen) return null;
  const activeOpportunities = getActiveMarketOpportunities(opportunities);
  const flipActive = flip && (isOpening || isClosing);

  return (
    <div
      style={{ transition: `opacity ${0.2 * speed * (isClosing ? 2.0 : 1)}s ease-out` }}
      className={`fixed inset-0 z-[65] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm ${isOpening || isClosing ? 'pointer-events-none' : ''} ${isOpening || isClosing ? 'opacity-0' : 'opacity-100'}`}
      onClick={onClose}
    >
      <section
        style={{
          transition: isClosing
            ? `transform ${0.75 * speed * 2.0}s cubic-bezier(0.22, 1, 0.36, 1), opacity ${0.25 * speed}s ease-out`
            : `transform ${0.75 * speed}s cubic-bezier(0.22, 1, 0.36, 1), opacity ${0.75 * speed}s ease-out`,
          ...(flipActive ? { transform: `translate(${flip.tx}px, ${flip.ty}px) scale(${flip.scale})`, opacity: 0 } : {}),
        }}
        className={`w-full max-w-lg overflow-hidden rounded-[1.25rem] border border-slate-200/60 bg-white shadow-apple-2xl dark:border-slate-700/40 dark:bg-slate-900 ${isOpening || isClosing ? '' : 'scale-100 opacity-100'}`}
        onClick={event => event.stopPropagation()}
        aria-label="市场机会池"
      >
        <header className="flex items-center justify-between border-b border-slate-200/60 bg-white p-4 dark:border-slate-700/40 dark:bg-slate-800">
          <div>
            <h3 className="flex items-center text-sm font-bold text-slate-800 dark:text-slate-100"><Radar className="mr-2 text-rose-500" size={18} />市场机会池</h3>
            <p className="mt-0.5 text-[11px] text-slate-400 dark:text-slate-500">每日市场复核持续维护；仅提示条件，不会自动建仓。</p>
          </div>
          <button type="button" onClick={onClose} aria-label="关闭市场机会池" className="rounded-full p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-700 dark:hover:text-slate-300"><X size={18} /></button>
        </header>
        <div className="max-h-[70vh] space-y-3 overflow-y-auto p-4 custom-scrollbar">
          {activeOpportunities.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-400">暂无活跃市场机会</div>
          ) : activeOpportunities.map(opportunity => {
            const status = STATUS_META[opportunity.status] || STATUS_META.WATCHING;
            return (
              <article key={opportunity.id} className="rounded-[0.875rem] border border-rose-100 bg-rose-50/40 p-3.5 dark:border-rose-900/30 dark:bg-rose-950/10">
                <div className="mb-2 flex items-start justify-between gap-3">
                  <div>
                    <h4 className="font-semibold text-slate-800 dark:text-slate-100">{opportunity.title || opportunity.fundName || opportunity.fundCode}</h4>
                    {(opportunity.fundCode || opportunity.strategy) && <p className="mt-0.5 font-mono text-[11px] text-slate-400">{[opportunity.fundCode, opportunity.strategy].filter(Boolean).join(' · ')}</p>}
                  </div>
                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${status.className}`}>{status.label}</span>
                </div>
                <p className="flex gap-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300"><Target size={13} className="mt-0.5 shrink-0 text-rose-500" />入场条件：{opportunity.entryTrigger || '等待下一次市场复核补充条件'}</p>
                {opportunity.invalidation && <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">失效条件：{opportunity.invalidation}</p>}
                {opportunity.dataAsOf && <p className="mt-2 text-[11px] text-slate-400">数据截至：{opportunity.dataAsOf}</p>}
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
};
