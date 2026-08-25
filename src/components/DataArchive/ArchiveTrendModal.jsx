// 历史研究画布：以图层、画布和证据表格组织已发布归档数据
import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CandlestickChart,
  ChevronDown,
  ChevronUp,
  Maximize2,
  RefreshCw,
  RotateCcw,
  TrendingDown,
  TrendingUp,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { AnimatedModal } from '../UI/AnimatedModal';
import { AppleSelect } from '../UI/AppleSelect';
import { buildArchiveTrendData, TREND_DATASET_OPTIONS } from '../../services/archiveTrend';
import { aggregateDailyBars, appendMovingAverages, projectMacroSteps, selectIntradaySegments } from '../../services/dataArchiveV2/projections';
import { useResponsiveChartWidth } from './chartLayout';

const STATUS_LABELS = { READY: '可用', DEGRADED: '降级', MISSING: '缺失', STALE: '过期', ERROR: '失败' };
const MAIN_FUND_FLOW_LABEL = '上证指数主力资金流（东方财富口径）';
const MACRO_FIELDS = [
  ['cpiYoY', 'CPI同比（%）'],
  ['pmi', '制造业PMI'],
  ['m2BalanceWanYi', 'M2余额（万亿元）'],
  ['m2YoY', 'M2同比（%）'],
  ['socialFinancingStockWanYi', '社融存量（万亿元）'],
  ['socialFinancingStockYoY', '社融存量同比（%）'],
  ['socialFinancingIncrementWanYi', '社融增量（万亿元）'],
  ['lpr1Y', '1年期LPR（%）'],
  ['lpr5Y', '5年期以上LPR（%）'],
];
const DATASET_ICONS = {
  kline: CandlestickChart,
  intraday: TrendingUp,
  turnover: BarChart3,
  mainFundFlow: TrendingUp,
  breadth: Activity,
  sectorFlow: TrendingDown,
  macro: BarChart3,
};
const ARCHIVE_TREND_DATASET_OPTIONS = TREND_DATASET_OPTIONS.map(option => option.key === 'mainFundFlow'
  ? { ...option, label: MAIN_FUND_FLOW_LABEL }
  : option);
const MOVING_AVERAGES = [
  { period: 5, key: 'ma5', label: 'MA5', color: '#f59e0b' },
  { period: 20, key: 'ma20', label: 'MA20', color: '#8b5cf6' },
  { period: 60, key: 'ma60', label: 'MA60', color: '#0ea5e9' },
];
const isFiniteValue = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
const formatNumber = (value, digits = 2) => {
  if (!isFiniteValue(value)) return '—';
  return Number(value).toLocaleString('zh-CN', { maximumFractionDigits: digits });
};
const formatRatio = value => isFiniteValue(value) ? `${(Number(value) * 100).toFixed(2)}%` : '—';
const flowClass = value => Number(value) > 0 ? 'positive-text font-semibold' : Number(value) < 0 ? 'negative-text font-semibold' : 'text-slate-500';
const mainFundFlowAmountClass = (value, flowType) => {
  if (value === null || value === undefined || value === '') return 'text-slate-500';
  const number = Number(value);
  if (!Number.isFinite(number) || number === 0) return 'text-slate-500';
  if (flowType === 'inflow') return 'positive-text font-semibold';
  if (flowType === 'outflow') return 'negative-text font-semibold';
  return number > 0 ? 'positive-text font-semibold' : 'negative-text font-semibold';
};
const formatMainFundFlowAmount = (value, flowType = 'net') => {
  if (value === null || value === undefined || value === '') return <span className="text-slate-500">MISSING</span>;
  const number = Number(value);
  if (!Number.isFinite(number)) return <span className="text-slate-500">MISSING</span>;
  const formatted = flowType === 'net' ? `${number > 0 ? '+' : ''}${formatNumber(number)}` : formatNumber(number);
  return <span className={mainFundFlowAmountClass(number, flowType)}>{formatted}</span>;
};
const formatMainFundFlowDirection = value => {
  const tone = value === 'INFLOW' ? 'positive-text font-semibold' : value === 'OUTFLOW' ? 'negative-text font-semibold' : 'text-slate-500';
  return <span className={tone}>{value || 'MISSING'}</span>;
};
const latestOf = rows => rows?.[rows.length - 1] || {};
const limitRows = (rows = [], range = '20') => range === 'all' ? rows : rows.slice(-Number(range || 20));

const StatusBadge = ({ status }) => {
  const normalized = String(status || 'MISSING').toUpperCase();
  const tone = normalized === 'READY'
    ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/30 dark:text-emerald-300'
    : normalized === 'DEGRADED'
      ? 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-300'
      : 'border-red-200 bg-red-50 text-red-700 dark:border-red-800/60 dark:bg-red-950/30 dark:text-red-300';
  return <span className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-bold ${tone}`}>{STATUS_LABELS[normalized] || '未知'}</span>;
};

const EmptyCanvas = ({ children = '当前图层暂无可用的正式归档数据' }) => (
  <div className="grid min-h-72 place-items-center rounded-[1rem] border border-dashed border-slate-300 bg-slate-50/70 px-6 text-center text-sm text-slate-400 dark:border-slate-700 dark:bg-slate-950/50">{children}</div>
);

const EvidenceTable = ({ label, rows = [], columns = [], rowKey }) => {
  const [open, setOpen] = useState(false);
  if (!rows.length) return null;
  return (
    <section className="overflow-hidden rounded-[1rem] border border-slate-200/70 bg-white dark:border-slate-700/60 dark:bg-slate-900">
      <button type="button" aria-expanded={open} onClick={() => setOpen(value => !value)} className="flex min-h-11 w-full items-center justify-between px-4 py-3 text-left text-sm font-bold text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800">
        <span>{open ? '收起' : '展开'}{label}（{rows.length}条）</span>
        {open ? <ChevronUp size={17} /> : <ChevronDown size={17} />}
      </button>
      {open && (
        <div data-testid={`archive-trend-table-scroll-${label}`} className="overflow-x-auto border-t border-slate-100 dark:border-slate-800">
          <table className="w-full min-w-max text-sm">
            <thead className="bg-slate-50 dark:bg-slate-950/70"><tr>{columns.map(column => <th key={column.key} className="px-3 py-2 text-center text-xs font-bold text-slate-500">{column.label}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{rows.map((row, index) => (
              <tr key={rowKey ? rowKey(row, index) : index}>{columns.map(column => <td key={column.key} className="whitespace-nowrap px-3 py-2 text-center text-slate-700 dark:text-slate-300">{column.render ? column.render(row) : row[column.key] ?? '—'}</td>)}</tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </section>
  );
};

const getChartIndex = (event, count, width, padding) => {
  const rect = event.currentTarget.getBoundingClientRect();
  const viewX = rect.width > 0 ? ((event.clientX - rect.left) / rect.width) * width : event.clientX;
  const ratio = Math.max(0, Math.min(1, (viewX - padding.left) / (width - padding.left - padding.right)));
  return Math.round(ratio * Math.max(0, count - 1));
};

const tickIndices = (count, labels = []) => {
  if (count < 2) return count ? [0] : [];
  const hasLongLabels = labels.some(label => String(label || '').length >= 8);
  const size = Math.min(hasLongLabels ? 4 : 6, count);
  return [...new Set(Array.from({ length: size }, (_, index) => Math.round(index * (count - 1) / (size - 1))))];
};

const timeToMinutes = value => {
  const match = String(value || '').match(/^(\d{1,2}):(\d{2})/);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour >= 0 && hour < 24 && minute >= 0 && minute < 60 ? hour * 60 + minute : null;
};

const toTradingAxisMinutes = minutes => {
  if (!Number.isFinite(minutes)) return null;
  if (minutes <= 11 * 60 + 30) return minutes - (9 * 60 + 30);
  if (minutes < 13 * 60) return 2 * 60;
  return 2 * 60 + minutes - 13 * 60;
};

const formatIntradayTime = minutes => {
  if (!Number.isFinite(minutes)) return '';
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
};

const isLunchBreakMinute = minutes => minutes >= 12 * 60 && minutes < 13 * 60;

const getNearestPointIndex = (event, points, width) => {
  const rect = event.currentTarget.getBoundingClientRect();
  const viewX = rect.width > 0 ? ((event.clientX - rect.left) / rect.width) * width : event.clientX;
  return points.reduce((nearestIndex, point, index) => (
    Math.abs(point.x - viewX) < Math.abs(points[nearestIndex].x - viewX) ? index : nearestIndex
  ), 0);
};

const getTooltipPosition = event => {
  const rect = event.currentTarget.parentElement.getBoundingClientRect();
  const x = event.clientX - rect.left;
  const y = event.clientY - rect.top;
  const flipX = x > rect.width * .65;
  const flipY = y > rect.height * .55;
  return {
    left: x + (flipX ? -12 : 12),
    top: y + (flipY ? -12 : 12),
    transform: `translate(${flipX ? '-100%' : '0'}, ${flipY ? '-100%' : '0'})`,
  };
};

const LineCanvas = ({ title, points = [], color = '#4f7cff', digits = 2, scale = 1, height = 300 }) => {
  const safePoints = points.filter(point => isFiniteValue(point.value));
  const [activeIndex, setActiveIndex] = useState(null);
  const [tooltipPosition, setTooltipPosition] = useState(null);
  const baseWidth = 600;
  const [containerRef, viewportWidth] = useResponsiveChartWidth(baseWidth);
  if (safePoints.length < 2) return <EmptyCanvas>至少需要两个有效归档日才能绘制趋势。</EmptyCanvas>;
  const width = Math.round(viewportWidth * scale);
  const pad = { top: 24, right: 24, bottom: 44, left: 70 };
  const values = safePoints.map(point => Number(point.value));
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || Math.max(Math.abs(max) * 0.01, 1);
  const x = index => pad.left + (index / (values.length - 1)) * (width - pad.left - pad.right);
  const y = value => pad.top + ((max - value) / range) * (height - pad.top - pad.bottom);
  const active = activeIndex === null ? null : safePoints[activeIndex];
  return (
    <div ref={containerRef} data-testid={`archive-trend-chart-scroll-${title}`} className="relative overflow-x-auto rounded-[1rem] border border-slate-200/70 bg-slate-50/70 p-2 dark:border-slate-700/60 dark:bg-slate-950/50">
      <svg data-testid="archive-trend-line-chart" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="xMidYMid meet" role="img" aria-label={`${title}趋势图`} className="max-w-none cursor-crosshair" style={{ width: `${width}px`, height: `${height}px`, aspectRatio: `${width} / ${height}` }} onMouseMove={event => { setActiveIndex(getChartIndex(event, safePoints.length, width, pad)); setTooltipPosition(getTooltipPosition(event)); }} onMouseLeave={() => { setActiveIndex(null); setTooltipPosition(null); }}>
        {[0, 1, 2, 3].map(index => { const value = max - range * index / 3; const yPos = y(value); return <g key={index}><line x1={pad.left} x2={width - pad.right} y1={yPos} y2={yPos} stroke="#cbd5e1" strokeDasharray="4 5" opacity=".65" /><text x={pad.left - 8} y={yPos + 4} textAnchor="end" fontSize="11" fill="#64748b">{formatNumber(value, digits)}</text></g>; })}
        {min < 0 && max > 0 && <line data-testid="archive-trend-zero-line" x1={pad.left} x2={width - pad.right} y1={y(0)} y2={y(0)} stroke="#64748b" strokeDasharray="3 3" opacity=".85" />}
        <polyline fill="none" stroke={color} strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" points={values.map((value, index) => `${x(index)},${y(value)}`).join(' ')} />
        {values.map((value, index) => <circle key={`series-point-${safePoints[index].label}-${index}`} data-testid="archive-trend-series-point" cx={x(index)} cy={y(value)} r="3.5" fill={color} stroke="white" strokeWidth="1.5" />)}
        {tickIndices(safePoints.length, safePoints.map(point => point.label)).map((index, tickIndex, indices) => <text key={index} data-testid="archive-trend-x-label" x={x(index)} y={height - 12} textAnchor={tickIndex === 0 ? 'start' : tickIndex === indices.length - 1 ? 'end' : 'middle'} fontSize="11" fill="#64748b">{safePoints[index].label}</text>)}
        {active && <g><line x1={x(activeIndex)} x2={x(activeIndex)} y1={pad.top} y2={height - pad.bottom} stroke="#64748b" strokeDasharray="4 4" /><circle cx={x(activeIndex)} cy={y(active.value)} r="5" fill="white" stroke={color} strokeWidth="2.5" /></g>}
      </svg>
      {active && tooltipPosition && <div role="tooltip" style={tooltipPosition} className="pointer-events-none absolute z-10 whitespace-nowrap rounded-lg bg-slate-950 px-3 py-2 text-xs text-white shadow-xl"><div>{active.label}</div><strong>{title}：{formatNumber(active.value, digits)}</strong></div>}
    </div>
  );
};

const ContinuousIntradayCanvas = ({ segments, normalized, scale }) => {
  const drawableSegments = segments.map(segment => ({ ...segment, points: (segment.points || []).filter(point => isFiniteValue(point.value)) })).filter(segment => segment.points.length > 0);
  const [activeIndex, setActiveIndex] = useState(null);
  const [tooltipPosition, setTooltipPosition] = useState(null);
  const baseWidth = 720;
  const height = 340;
  const pad = { top: 42, right: 24, bottom: 42, left: 70 };
  const [containerRef, viewportWidth] = useResponsiveChartWidth(baseWidth);
  const pointCount = drawableSegments.reduce((total, segment) => total + segment.points.length, 0);
  if (pointCount < 2) return <EmptyCanvas>选定交易日没有足够的一分钟分时点。</EmptyCanvas>;
  const width = Math.round(viewportWidth * scale);
  const plotWidth = width - pad.left - pad.right;
  const segmentWidth = plotWidth / drawableSegments.length;
  const ranges = drawableSegments.map((segment, segmentIndex) => {
    const minuteValues = segment.points.map(point => timeToMinutes(point.time));
    const tradingMinuteValues = minuteValues.map(toTradingAxisMinutes);
    const hasTimeAxis = tradingMinuteValues.every(value => value !== null) && tradingMinuteValues.length > 1;
    const minuteStart = hasTimeAxis ? tradingMinuteValues[0] : null;
    const minuteEnd = hasTimeAxis ? tradingMinuteValues[tradingMinuteValues.length - 1] : null;
    const localX = localIndex => {
      const ratio = hasTimeAxis && minuteEnd > minuteStart
        ? (tradingMinuteValues[localIndex] - minuteStart) / (minuteEnd - minuteStart)
        : localIndex / Math.max(1, segment.points.length - 1);
      return pad.left + segmentIndex * segmentWidth + Math.max(0, Math.min(1, ratio)) * segmentWidth;
    };
    const startIndex = drawableSegments.slice(0, segmentIndex).reduce((total, item) => total + item.points.length, 0);
    return {
      ...segment,
      startIndex,
      endIndex: startIndex + segment.points.length - 1,
      minuteStart,
      minuteEnd,
      localX,
      points: segment.points.map((point, localIndex) => ({ ...point, dayKey: segment.dayKey, x: localX(localIndex) })),
    };
  });
  const all = ranges.flatMap(segment => segment.points);
  const values = all.map(point => Number(point.value));
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const x = index => all[index]?.x ?? pad.left;
  const y = value => pad.top + ((max - value) / range) * (height - pad.top - pad.bottom);
  const active = activeIndex === null ? null : all[activeIndex];
  const ticks = ranges.flatMap((segment, segmentIndex) => {
    const addTick = (result, minutes) => {
      if (!Number.isFinite(minutes) || isLunchBreakMinute(minutes)) return result;
      const canonicalMinutes = minutes === 13 * 60 ? 11 * 60 + 30 : minutes;
      if (result.some(tick => tick.minutes === canonicalMinutes)) return result;
      const axisMinutes = toTradingAxisMinutes(minutes);
      const ratio = segment.minuteStart !== null && segment.minuteEnd > segment.minuteStart
        ? (axisMinutes - segment.minuteStart) / (segment.minuteEnd - segment.minuteStart)
        : 0;
      return [...result, {
        minutes: canonicalMinutes,
        label: canonicalMinutes === 11 * 60 + 30 ? '11:30/13:00' : formatIntradayTime(minutes),
        x: pad.left + segmentIndex * segmentWidth + Math.max(0, Math.min(1, ratio)) * segmentWidth,
      }];
    };
    const firstMinutes = timeToMinutes(segment.points[0].time);
    const lastMinutes = timeToMinutes(segment.points[segment.points.length - 1].time);
    if (ranges.length > 1) {
      return segmentIndex === ranges.length - 1
        ? addTick(addTick([], firstMinutes), lastMinutes)
        : addTick([], firstMinutes);
    }
    if (firstMinutes === null || lastMinutes === null || lastMinutes <= firstMinutes) {
      return addTick(addTick([], firstMinutes), lastMinutes);
    }
    let result = [];
    for (let minutes = Math.ceil(firstMinutes / 30) * 30; minutes <= lastMinutes; minutes += 30) {
      result = addTick(result, minutes);
    }
    return addTick(addTick(result, firstMinutes), lastMinutes).sort((left, right) => left.minutes - right.minutes);
  });
  return (
    <div ref={containerRef} data-testid="archive-trend-chart-scroll-一分钟分时" className="relative overflow-x-auto rounded-[1rem] border border-slate-200/70 bg-slate-50/70 p-2 dark:border-slate-700/60 dark:bg-slate-950/50">
      <svg data-testid="archive-trend-intraday-chart" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="xMidYMid meet" role="img" aria-label="多日连续一分钟分时图" className="h-[340px] max-w-none cursor-crosshair" style={{ width: `${width}px`, height: `${height}px`, aspectRatio: `${width} / ${height}` }} onMouseMove={event => { setActiveIndex(getNearestPointIndex(event, all, width)); setTooltipPosition(getTooltipPosition(event)); }} onMouseLeave={() => { setActiveIndex(null); setTooltipPosition(null); }}>
        {[0, 1, 2, 3].map(index => { const value = max - range * index / 3; const yPos = y(value); return <g key={index}><line x1={pad.left} x2={width - pad.right} y1={yPos} y2={yPos} stroke="#cbd5e1" strokeDasharray="4 5" /><text x={pad.left - 8} y={yPos + 4} textAnchor="end" fontSize="11" fill="#64748b">{formatNumber(value, normalized ? 2 : 3)}{normalized ? '%' : ''}</text></g>; })}
        {normalized && min < 0 && max > 0 && <line x1={pad.left} x2={width - pad.right} y1={y(0)} y2={y(0)} stroke="#94a3b8" />}
        {ranges.map((segment, index) => <g key={segment.dayKey} data-testid="archive-trend-intraday-segment">
          {index > 0 && <line x1={x(segment.startIndex)} x2={x(segment.startIndex)} y1={pad.top} y2={height - pad.bottom} stroke="#94a3b8" strokeDasharray="3 5" opacity=".7" />}
        </g>)}
        {ticks.map((tick, index) => <g key={`${tick.minutes}-${index}`} data-testid="archive-trend-intraday-x-tick"><line x1={tick.x} x2={tick.x} y1={height - pad.bottom} y2={height - pad.bottom + 5} stroke="#94a3b8" /><text x={tick.x} y={height - 10} textAnchor={index === 0 ? 'start' : index === ticks.length - 1 ? 'end' : 'middle'} fontSize="10" fill="#64748b">{tick.label}</text></g>)}
        <polyline fill="none" stroke="#4f7cff" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" points={all.map((point, index) => `${x(index)},${y(point.value)}`).join(' ')} />
        {active && <g><line x1={x(activeIndex)} x2={x(activeIndex)} y1={pad.top} y2={height - pad.bottom} stroke="#475569" strokeDasharray="4 4" /><circle cx={x(activeIndex)} cy={y(active.value)} r="4.5" fill="white" stroke="#4f7cff" strokeWidth="2.5" /></g>}
      </svg>
      {active && tooltipPosition && <div role="tooltip" style={tooltipPosition} className="pointer-events-none absolute z-10 whitespace-nowrap rounded-lg bg-slate-950 px-3 py-2 text-xs text-white shadow-xl"><div>{active.dayKey} {active.time}</div><strong>{formatNumber(active.value, normalized ? 2 : 3)}{normalized ? '%' : ''}</strong></div>}
    </div>
  );
};

const CandleCanvas = ({ rows, zoom, onZoomIn, onZoomOut, onReset }) => {
  const safeRows = rows.filter(row => [row.open, row.close, row.high, row.low].every(isFiniteValue));
  const [activeIndex, setActiveIndex] = useState(null);
  const [tooltipPosition, setTooltipPosition] = useState(null);
  const baseWidth = 760;
  const height = 420;
  const pad = { top: 22, right: 24, bottom: 46, left: 70 };
  const [containerRef, viewportWidth] = useResponsiveChartWidth(baseWidth);
  if (!safeRows.length) return <EmptyCanvas>没有可绘制的周期 K 线事实。</EmptyCanvas>;
  const densityWidth = Math.ceil(pad.left + pad.right + safeRows.length * 8);
  const width = Math.round(Math.max(viewportWidth, densityWidth) * zoom);
  const values = safeRows.flatMap(row => [Number(row.high), Number(row.low), ...MOVING_AVERAGES.map(item => Number(row[item.key])).filter(Number.isFinite)]);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const x = index => pad.left + (index + .5) * ((width - pad.left - pad.right) / safeRows.length);
  const y = value => pad.top + ((max - value) / range) * (height - pad.top - pad.bottom);
  const candleWidth = Math.max(2, Math.min(14, ((width - pad.left - pad.right) / safeRows.length) * .55));
  const active = activeIndex === null ? null : safeRows[activeIndex];
  const latestMovingAverages = MOVING_AVERAGES.map(item => ({
    ...item,
    value: [...safeRows].reverse().find(row => isFiniteValue(row[item.key]))?.[item.key],
  }));
  return <div className="space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-semibold text-slate-600 dark:text-slate-300" aria-label="K线均线图例">
        {latestMovingAverages.map(item => <span key={item.key} className="inline-flex items-center gap-1.5"><i className="h-0.5 w-4 rounded-full" style={{ backgroundColor: item.color }} />{item.label} {isFiniteValue(item.value) ? formatNumber(item.value, 3) : '样本不足'}</span>)}
      </div>
      <div className="flex justify-end gap-1.5">
        <button type="button" aria-label="缩小" onClick={onZoomOut} disabled={zoom <= 1} className="rounded-full border p-2 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700"><ZoomOut size={15} /></button>
        <button type="button" aria-label="放大" onClick={onZoomIn} className="rounded-full border p-2 dark:border-slate-700"><ZoomIn size={15} /></button>
        <button type="button" aria-label="重置缩放" onClick={onReset} className="inline-flex items-center gap-1 rounded-full border px-3 text-xs font-bold dark:border-slate-700"><RotateCcw size={14} />重置</button>
      </div>
    </div>
    <div ref={containerRef} data-testid="archive-trend-chart-scroll-kline" className="relative overflow-x-auto rounded-[1rem] border border-slate-200/70 bg-slate-50/70 p-2 dark:border-slate-700/60 dark:bg-slate-950/50">
      <svg data-testid="archive-trend-kline-chart" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="xMidYMid meet" role="img" aria-label="历史K线图" className="h-[420px] max-w-none cursor-crosshair" style={{ width: `${width}px`, height: `${height}px`, aspectRatio: `${width} / ${height}` }} onMouseMove={event => { setActiveIndex(getChartIndex(event, safeRows.length, width, pad)); setTooltipPosition(getTooltipPosition(event)); }} onMouseLeave={() => { setActiveIndex(null); setTooltipPosition(null); }}>
        {[0, 1, 2, 3].map(index => { const value = max - range * index / 3; const yPos = y(value); return <g key={index}><line x1={pad.left} x2={width - pad.right} y1={yPos} y2={yPos} stroke="#cbd5e1" strokeDasharray="4 5" /><text x={pad.left - 8} y={yPos + 4} textAnchor="end" fontSize="11" fill="#64748b">{formatNumber(value, 3)}</text></g>; })}
        {safeRows.map((row, index) => { const rising = Number(row.close) >= Number(row.open); const color = rising ? '#e05252' : '#34a853'; const top = y(Math.max(row.open, row.close)); const bottom = y(Math.min(row.open, row.close)); return <g key={`${row.date}-${index}`}><line x1={x(index)} x2={x(index)} y1={y(row.high)} y2={y(row.low)} stroke={color} strokeWidth="1.5" /><rect x={x(index) - candleWidth / 2} y={top} width={candleWidth} height={Math.max(2, bottom - top)} rx="1" fill={color} /></g>; })}
        {MOVING_AVERAGES.map(item => {
          const points = safeRows.map((row, index) => ({ index, value: Number(row[item.key]) })).filter(point => Number.isFinite(point.value));
          return points.length > 1 ? <polyline key={item.key} data-testid={`archive-kline-ma-${item.period}`} fill="none" stroke={item.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" points={points.map(point => `${x(point.index)},${y(point.value)}`).join(' ')} /> : null;
        })}
        {active && <line x1={x(activeIndex)} x2={x(activeIndex)} y1={pad.top} y2={height - pad.bottom} stroke="#475569" strokeDasharray="4 4" />}
        <text x={pad.left} y={height - 12} fontSize="11" fill="#64748b">{safeRows[0].date}</text><text x={width - pad.right} y={height - 12} textAnchor="end" fontSize="11" fill="#64748b">{safeRows[safeRows.length - 1].date}</text>
      </svg>
      {active && tooltipPosition && <div role="tooltip" style={tooltipPosition} className="pointer-events-none absolute z-10 whitespace-nowrap rounded-lg bg-slate-950 px-3 py-2 text-xs leading-5 text-white shadow-xl"><strong>{active.date}</strong><div>开 {formatNumber(active.open, 3)} · 高 {formatNumber(active.high, 3)} · 低 {formatNumber(active.low, 3)} · 收 {formatNumber(active.close, 3)}</div><div>成交量 {formatNumber(active.volume, 2)}</div><div>{MOVING_AVERAGES.map(item => `${item.label} ${isFiniteValue(active[item.key]) ? formatNumber(active[item.key], 3) : '—'}`).join(' · ')}</div></div>}
    </div>
  </div>;
};

const Segmented = ({ items, value, onChange }) => <div className="inline-flex rounded-full border border-slate-200 bg-white p-1 dark:border-slate-700 dark:bg-slate-900">{items.map(([key, label]) => <button key={key} type="button" aria-pressed={value === key} onClick={() => onChange(key)} className={`rounded-full px-3 py-1.5 text-xs font-bold ${value === key ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-950' : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'}`}>{label}</button>)}</div>;
const Metric = ({ label, value, tone = '' }) => <div className="rounded-[.875rem] border border-slate-200/70 bg-white p-3 dark:border-slate-700/60 dark:bg-slate-900"><div className="text-xs text-slate-500">{label}</div><strong className={`mt-1 block text-lg ${tone || 'text-slate-900 dark:text-white'}`}>{value}</strong></div>;

export const ArchiveTrendModal = ({
  trendState = {},
  onClose,
  onRefresh,
  triggerRect,
  speed = 1,
  openRequest = 0,
  onDatasetChange = () => {},
}) => {
  const [selectedCode, setSelectedCode] = useState('');
  const [period, setPeriod] = useState('day');
  const range = '60';
  const [klineRange, setKlineRange] = useState('all');
  const [canvasZoom, setCanvasZoom] = useState(1);
  const [klineZoom, setKlineZoom] = useState(1);
  const [intradayZoom, setIntradayZoom] = useState(1);
  const [intradayLimit, setIntradayLimit] = useState(1);
  const [intradayMode, setIntradayMode] = useState('absolute');
  const [selectedSector, setSelectedSector] = useState('');
  const dataset = ARCHIVE_TREND_DATASET_OPTIONS.some(option => option.key === trendState.dataset) ? trendState.dataset : 'kline';
  const entries = useMemo(() => Array.isArray(trendState.entries) ? trendState.entries : [], [trendState.entries]);
  const trendData = useMemo(() => buildArchiveTrendData({ entries, selectedCode: selectedCode || trendState.selectedCode || '' }), [entries, selectedCode, trendState.selectedCode]);
  const activeSector = trendData.sectorSeries.find(series => String(series.code || series.name) === selectedSector) || trendData.sectorSeries[0];
  const activeZoom = dataset === 'kline' ? klineZoom : dataset === 'intraday' ? intradayZoom : canvasZoom;
  const setActiveZoom = updater => {
    if (dataset === 'kline') setKlineZoom(updater);
    else if (dataset === 'intraday') setIntradayZoom(updater);
    else setCanvasZoom(updater);
  };
  const resetCanvas = () => setActiveZoom(1);

  const renderKline = () => {
    const daily = trendData.kline.day || [];
    const persistedPeriod = trendData.kline[period] || [];
    const derived = period === 'day'
      ? daily
      : persistedPeriod.length > 0
        ? persistedPeriod
        : aggregateDailyBars(daily.map(row => ({ ...row, dayKey: row.date })), period).map(row => ({ ...row, date: row.periodKey }));
    const rows = limitRows(appendMovingAverages(derived), klineRange);
    const periodLabel = { day: '日K线', week: '周K线', month: '月K线' }[period];
    return <div className="space-y-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="text-lg font-black text-slate-900 dark:text-white">指数 K 线研究</h3><p className="mt-1 text-xs text-slate-500">新采集优先使用最多 120 根日、周、月 K 线；旧归档缺少周期事实时才由日线现场派生。</p></div><div className="flex flex-wrap gap-2"><Segmented items={[[ 'day', '日线' ], [ 'week', '周线' ], [ 'month', '月线' ]]} value={period} onChange={setPeriod} /><Segmented items={[[ '20', '近20根' ], [ '60', '近60根' ], [ 'all', '全部K线' ]]} value={klineRange} onChange={setKlineRange} /></div></div><CandleCanvas rows={rows} zoom={klineZoom} onZoomIn={() => setKlineZoom(value => Math.min(3, value + .25))} onZoomOut={() => setKlineZoom(value => Math.max(1, value - .25))} onReset={resetCanvas} /><EvidenceTable label={`${periodLabel}明细`} rows={rows} rowKey={row => row.date} columns={[{ key: 'date', label: '日期' }, { key: 'open', label: '开盘', render: row => formatNumber(row.open, 3) }, { key: 'close', label: '收盘', render: row => formatNumber(row.close, 3) }, { key: 'high', label: '最高', render: row => formatNumber(row.high, 3) }, { key: 'low', label: '最低', render: row => formatNumber(row.low, 3) }, { key: 'volume', label: '成交量', render: row => formatNumber(row.volume, 2) }]} /></div>;
  };

  const renderIntraday = () => {
    const normalizedDays = trendData.intraday.map(day => ({ ...day, points: (day.points || []).map(point => ({ ...point, price: Number(point.price ?? point.value) })) }));
    const segments = selectIntradaySegments(normalizedDays, { limit: intradayLimit, mode: intradayMode });
    return <div className="space-y-4"><div className="flex flex-wrap items-end justify-between gap-3"><div><h3 className="text-lg font-black text-slate-900 dark:text-white">一分钟连续分时</h3><p className="mt-1 text-xs text-slate-500">最多连接五个正式归档日；按日期从旧到新首尾相连，绝对价格保留隔夜跳空，归一化以整个可见区间首点为基准。</p></div><div className="space-y-2"><div className="flex items-center justify-end gap-2"><span className="text-xs font-bold text-slate-500">连续交易日</span><Segmented items={[[1, '连续 1 日'], [3, '连续 3 日'], [5, '连续 5 日']]} value={intradayLimit} onChange={setIntradayLimit} /></div><Segmented items={[[ 'absolute', '绝对价格' ], [ 'normalized', '归一化涨跌幅' ]]} value={intradayMode} onChange={setIntradayMode} /></div></div><div className="flex flex-wrap gap-3 text-xs text-slate-500">{segments.map(segment => <span key={segment.dayKey} className="inline-flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-full bg-blue-500" />{segment.dayKey}<StatusBadge status={segment.status} /></span>)}</div><ContinuousIntradayCanvas segments={segments} normalized={intradayMode === 'normalized'} scale={intradayZoom} /></div>;
  };

  const renderTurnover = () => { const rows = limitRows(trendData.turnover, range); const latest = latestOf(rows); return <div className="space-y-4"><h3 className="text-lg font-black text-slate-900 dark:text-white">成交额与VR趋势</h3><div className="grid gap-3 md:grid-cols-4"><Metric label="当日成交额（亿元）" value={formatNumber(latest.todayTurnoverYi)} /><Metric label="近5日均额（亿元）" value={formatNumber(latest.average5TurnoverYi ?? latest.fiveDayAverageTurnoverYi)} /><Metric label="近20日均额（亿元）" value={formatNumber(latest.average20TurnoverYi)} /><Metric label="VR" value={formatNumber(latest.vr, 4)} /></div><div className="grid gap-4 xl:grid-cols-2"><LineCanvas title="成交额" points={rows.map(row => ({ label: row.dayKey, value: row.todayTurnoverYi }))} scale={canvasZoom} /><LineCanvas title="VR" points={rows.map(row => ({ label: row.dayKey, value: row.vr }))} digits={4} color="#8b5cf6" scale={canvasZoom} /></div><EvidenceTable label="成交额与VR明细" rows={rows} rowKey={row => row.dayKey} columns={[{ key: 'dayKey', label: '归档日' }, { key: 'todayTurnoverYi', label: '成交额（亿元）', render: row => formatNumber(row.todayTurnoverYi) }, { key: 'vr', label: 'VR', render: row => formatNumber(row.vr, 4) }, { key: 'status', label: '状态', render: row => <StatusBadge status={row.status} /> }]} /></div>; };
  const renderMainFundFlow = () => { const rows = limitRows(trendData.mainFundFlow, range); return <div className="space-y-4"><div><h3 className="text-lg font-black text-slate-900 dark:text-white">{MAIN_FUND_FLOW_LABEL}</h3><p className="mt-1 text-xs text-slate-500">展示东方财富原始金额；单位待核验；旧语义记录不进入趋势。</p></div><EvidenceTable label="主力资金流金额明细" rows={rows} rowKey={row => row.dayKey} columns={[{ key: 'dayKey', label: '归档日' }, { key: 'mainInflow', label: '主力流入金额（原始值）', render: row => formatMainFundFlowAmount(row.mainInflow, 'inflow') }, { key: 'mainOutflow', label: '主力流出金额（原始值）', render: row => formatMainFundFlowAmount(row.mainOutflow, 'outflow') }, { key: 'mainNetInflow', label: '主力净流入金额（原始值）', render: row => formatMainFundFlowAmount(row.mainNetInflow) }, { key: 'superLargeInflow', label: '超大单流入金额（原始值）', render: row => formatMainFundFlowAmount(row.superLargeInflow, 'inflow') }, { key: 'superLargeOutflow', label: '超大单流出金额（原始值）', render: row => formatMainFundFlowAmount(row.superLargeOutflow, 'outflow') }, { key: 'superLargeNetInflow', label: '超大单净流入金额（原始值）', render: row => formatMainFundFlowAmount(row.superLargeNetInflow) }, { key: 'mainNetDirection', label: '主力净流向方向', render: row => formatMainFundFlowDirection(row.mainNetDirection) }, { key: 'superLargeNetDirection', label: '超大单净流向方向', render: row => formatMainFundFlowDirection(row.superLargeNetDirection) }, { key: 'status', label: '状态', render: row => <StatusBadge status={row.status} /> }]} /></div>; };
  const renderBreadth = () => { const rows = limitRows(trendData.breadth, range); const latest = latestOf(rows); const breadthTone = String(latest.breadthStatus || '').includes('上涨') ? 'positive-text' : String(latest.breadthStatus || '').includes('下跌') ? 'negative-text' : ''; return <div className="space-y-4"><h3 className="text-lg font-black text-slate-900 dark:text-white">涨跌家数与市场宽度趋势</h3><div className="grid gap-3 md:grid-cols-3 xl:grid-cols-6"><Metric label="上涨家数" value={formatNumber(latest.upCount, 0)} tone="positive-text" /><Metric label="下跌家数" value={formatNumber(latest.downCount, 0)} tone="negative-text" /><Metric label="平盘家数" value={formatNumber(latest.flatCount, 0)} /><Metric label="涨停家数" value={formatNumber(latest.limitUpCount, 0)} tone="positive-text" /><Metric label="跌停家数" value={formatNumber(latest.limitDownCount, 0)} tone="negative-text" /><Metric label="市场宽度" value={latest.breadthStatus || '—'} tone={breadthTone} /></div><div className="grid gap-4 xl:grid-cols-2"><LineCanvas title="上涨家数" points={rows.map(row => ({ label: row.dayKey, value: row.upCount }))} digits={0} color="#e05252" scale={canvasZoom} /><LineCanvas title="下跌家数" points={rows.map(row => ({ label: row.dayKey, value: row.downCount }))} digits={0} color="#34a853" scale={canvasZoom} /></div><div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-600 dark:bg-slate-950/60 dark:text-slate-300"><span>最新涨跌比 {formatRatio(latest.breadthRatio)}</span><span>·</span><span className="positive-text font-semibold">上涨占比 {formatRatio(latest.upRatio)}</span><span>·</span><span className="negative-text font-semibold">下跌占比 {formatRatio(latest.downRatio)}</span></div><EvidenceTable label="涨跌家数明细" rows={rows} rowKey={row => row.dayKey} columns={[{ key: 'dayKey', label: '归档日' }, { key: 'upCount', label: '上涨家数' }, { key: 'downCount', label: '下跌家数' }, { key: 'limitUpCount', label: '涨停家数' }, { key: 'limitDownCount', label: '跌停家数' }, { key: 'breadthStatus', label: '市场宽度' }]} /></div>; };
  const renderSector = () => { const series = activeSector; const rows = limitRows(series?.points || [], range); const latest = latestOf(trendData.sectorFlow); const latestRows = [...(latest.topInflow || []).map(row => ({ ...row, direction: '净流入' })), ...(latest.topOutflow || []).map(row => ({ ...row, direction: '净流出' }))]; return <div className="space-y-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="text-lg font-black text-slate-900 dark:text-white">行业资金流趋势</h3><p className="mt-1 text-xs text-slate-500">旧归档未保存完整行业时明确标记缺失，不用其他行业代替。</p></div>{trendData.sectorSeries.length > 0 && <AppleSelect id="archive-trend-sector" value={String(series?.code || series?.name || '')} onChange={setSelectedSector} centerLabel className="w-[190px]" triggerClassName="min-h-9 justify-center rounded-xl border border-slate-200 bg-white px-3 text-[13px] font-bold dark:border-slate-700 dark:bg-slate-900" options={trendData.sectorSeries.map(item => ({ value: String(item.code || item.name), label: item.name }))} />}</div>{series ? <LineCanvas title={`${series.name}主力净流入`} points={rows.map(row => ({ label: row.dayKey, value: row.value }))} digits={4} scale={canvasZoom} height={340} /> : <EmptyCanvas />}<EvidenceTable label="最近归档行业明细" rows={latestRows} rowKey={(row, index) => `${row.direction}-${row.code || index}`} columns={[{ key: 'direction', label: '方向' }, { key: 'name', label: '行业' }, { key: 'mainNetInflowYi', label: '主力净流入（亿元）', render: row => <span className={flowClass(row.mainNetInflowYi)}>{formatNumber(row.mainNetInflowYi, 4)}</span> }, { key: 'changePct', label: '行业涨跌幅', render: row => isFiniteValue(row.changePct) ? `${formatNumber(row.changePct)}%` : '—' }]} /></div>; };
  const renderMacro = () => { const rows = limitRows(projectMacroSteps(trendData.macro.map(row => ({ ...row, publishedAt: row.publishedAt || row.capturedAt || row.dayKey }))), range); return <div className="space-y-4"><div><h3 className="text-lg font-black text-slate-900 dark:text-white">宏观数据阶梯序列</h3><p className="mt-1 text-xs text-slate-500">按指标实际发布日期排序；发布日期缺失时只展示证据表，不推断生效日。</p></div><EvidenceTable label="宏观数据明细" rows={rows} rowKey={row => row.dayKey} columns={[{ key: 'dayKey', label: '归档日' }, ...MACRO_FIELDS.map(([key, label]) => ({ key, label, render: row => formatNumber(row[key], 4) })), { key: 'status', label: '状态', render: row => <StatusBadge status={row.status} /> }]} /></div>; };
  const renderDataset = () => ({ kline: renderKline, intraday: renderIntraday, turnover: renderTurnover, mainFundFlow: renderMainFundFlow, breadth: renderBreadth, sectorFlow: renderSector, macro: renderMacro }[dataset] || renderKline)();

  return <AnimatedModal onClose={onClose} triggerRect={triggerRect} speed={speed} openRequest={openRequest} zIndex={90} className="mx-4 flex h-[calc(100dvh-2rem)] max-h-[calc(100dvh-2rem)] w-full max-w-[1500px] flex-col overflow-hidden rounded-[1.25rem] border border-slate-200/60 bg-white shadow-apple-2xl dark:border-slate-700/40 dark:bg-slate-900">
    {(close) => <div role="dialog" aria-modal="true" aria-labelledby="archive-research-title" className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 items-center justify-between border-b border-slate-200/60 px-6 py-4 dark:border-slate-700/50"><div><h2 id="archive-research-title" className="text-xl font-black text-slate-950 dark:text-white">历史研究画布</h2><p className="mt-1 text-xs text-slate-500">仅使用已发布且未作废的归档证据；所有缺失保留为空，不自动补猜。</p></div><div className="flex items-center gap-2"><button type="button" onClick={onRefresh} disabled={trendState.loading} className="inline-flex items-center gap-2 rounded-full border border-slate-200 px-3 py-2 text-xs font-bold text-slate-600 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300"><RefreshCw size={15} className={trendState.loading ? 'animate-spin' : ''} />刷新证据</button><button type="button" onClick={close} aria-label="关闭历史研究画布" className="rounded-full p-2 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"><X size={20} /></button></div></header>
      <div className="grid min-h-0 flex-1 grid-cols-[220px_minmax(0,1fr)]">
        <aside className="min-h-0 overflow-y-auto border-r border-slate-200/60 bg-slate-50/80 p-4 dark:border-slate-700/50 dark:bg-slate-950/50"><h3 className="px-2 text-xs font-black uppercase tracking-[.18em] text-slate-400">数据图层</h3><nav className="mt-3 space-y-1">{ARCHIVE_TREND_DATASET_OPTIONS.map(option => { const Icon = DATASET_ICONS[option.key]; return <button key={option.key} type="button" aria-pressed={dataset === option.key} onClick={() => onDatasetChange(option.key)} className={`flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-bold transition-colors ${dataset === option.key ? 'bg-slate-950 text-white shadow-lg dark:bg-white dark:text-slate-950' : 'text-slate-600 hover:bg-white dark:text-slate-300 dark:hover:bg-slate-900'}`}><Icon size={17} />{option.label}</button>; })}</nav><div className="mt-6 rounded-xl border border-slate-200 bg-white p-3 text-xs leading-5 text-slate-500 dark:border-slate-700 dark:bg-slate-900"><strong className="block text-slate-800 dark:text-slate-100">证据范围</strong>{trendData.dayKeys.length} 个归档日<br />{entries.reduce((sum, entry) => sum + (entry.records?.length || 0), 0)} 条记录</div></aside>
        <main data-testid="archive-trend-scroll" className="min-h-0 overflow-y-auto bg-slate-100/60 p-5 custom-scrollbar dark:bg-slate-950/70">
          {trendState.error && <div className="mb-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700"><AlertTriangle size={17} />{trendState.error}</div>}
          <section className="mb-4 flex flex-wrap items-center justify-between gap-4 rounded-[1rem] border border-slate-200/70 bg-white px-4 py-3 dark:border-slate-700/60 dark:bg-slate-900"><div>{(dataset === 'kline' || dataset === 'intraday') && <div data-testid="archive-trend-index-controls" className="flex justify-start gap-3"><span className="self-center text-xs font-bold text-slate-500">研究标的</span>{trendData.availableIndices.length > 0 ? <div data-testid="archive-trend-index-select" className="inline-flex w-[156px] justify-center"><AppleSelect id="archive-trend-index" value={trendData.selectedCode} onChange={setSelectedCode} centerLabel hideChevron className="w-full" triggerClassName="min-h-9 justify-center rounded-xl border border-slate-200 bg-white px-3 text-[13px] font-bold dark:border-slate-700 dark:bg-slate-900" options={trendData.availableIndices.map(index => ({ value: index.code, label: index.name }))} /></div> : <span className="self-center text-xs text-amber-600">暂无已归档标的</span>}</div>}</div><div><h3 className="mb-2 text-right text-xs font-black uppercase tracking-[.18em] text-slate-400">画布工具</h3><div className="flex gap-1.5"><button type="button" aria-label="缩小画布" onClick={() => setActiveZoom(value => Math.max(1, value - .25))} disabled={activeZoom <= 1} className="rounded-full border p-2 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700"><ZoomOut size={16} /></button><button type="button" aria-label="放大画布" onClick={() => setActiveZoom(value => Math.min(3, value + .25))} className="rounded-full border p-2 dark:border-slate-700"><ZoomIn size={16} /></button><button type="button" aria-label="适应画布" onClick={resetCanvas} className="inline-flex items-center gap-1.5 rounded-full border px-3 text-xs font-bold dark:border-slate-700"><Maximize2 size={15} />适应</button></div></div></section>
          <section className="rounded-[1.125rem] border border-slate-200/70 bg-white p-5 shadow-sm dark:border-slate-700/60 dark:bg-slate-900">{trendState.loading && entries.length === 0 ? <div className="grid min-h-72 place-items-center text-sm text-slate-400">正在读取正式归档证据…</div> : renderDataset()}</section>
        </main>
      </div>
    </div>}
  </AnimatedModal>;
};
