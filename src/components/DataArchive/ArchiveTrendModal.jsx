// 历史趋势弹窗：只读取 Firestore 已保存归档，展示可复核的时序数据与图表
import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CandlestickChart,
  ChevronDown,
  ChevronUp,
  Clock3,
  RotateCcw,
  RefreshCw,
  TrendingDown,
  TrendingUp,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { AnimatedModal } from '../UI/AnimatedModal';
import { AppleSelect } from '../UI/AppleSelect';
import { buildArchiveTrendData, TREND_DATASET_OPTIONS } from '../../services/archiveTrend';

const STATUS_LABELS = {
  READY: '可用',
  DEGRADED: '降级',
  MISSING: '缺失',
  STALE: '过期',
  ERROR: '失败',
};

const STATUS_CLASSES = {
  READY: 'border-green-200 bg-green-50 text-green-700 dark:border-green-800/60 dark:bg-green-950/30 dark:text-green-300',
  DEGRADED: 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-300',
  MISSING: 'border-red-200 bg-red-50 text-red-700 dark:border-red-800/60 dark:bg-red-950/30 dark:text-red-300',
  STALE: 'border-orange-200 bg-orange-50 text-orange-700 dark:border-orange-800/60 dark:bg-orange-950/30 dark:text-orange-300',
  ERROR: 'border-red-200 bg-red-50 text-red-700 dark:border-red-800/60 dark:bg-red-950/30 dark:text-red-300',
};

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

const formatNumber = (value, digits = 2) => {
  if (value === null || value === undefined || value === '') return '—';
  const number = Number(value);
  return Number.isFinite(number) ? number.toLocaleString('zh-CN', { maximumFractionDigits: digits }) : String(value);
};

const formatRatio = value => {
  if (value === null || value === undefined || value === '') return '—';
  const number = Number(value);
  return Number.isFinite(number) ? `${(number * 100).toFixed(2)}%` : String(value);
};

const isFiniteValue = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));

const statusLabel = status => STATUS_LABELS[String(status || 'MISSING').toUpperCase()] || '未知';

const StatusBadge = ({ status }) => {
  const normalized = String(status || 'MISSING').toUpperCase();
  return <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${STATUS_CLASSES[normalized] || STATUS_CLASSES.MISSING}`}>{statusLabel(normalized)}</span>;
};

const EmptyTrend = ({ message = '暂无已保存数据' }) => <div className="rounded-[0.875rem] bg-slate-50 px-4 py-8 text-center text-sm text-slate-400 dark:bg-slate-950/60">{message}</div>;

const TrendTable = ({ columns, rows, rowKey }) => {
  if (!rows.length) return <EmptyTrend />;
  return (
    <div className="w-full overflow-x-auto rounded-[0.875rem] border border-slate-200/70 dark:border-slate-700/60">
      <table className="w-full min-w-max text-sm">
        <thead className="bg-blue-50/80 dark:bg-blue-950/30">
          <tr>{columns.map(column => <th key={column.key} className="whitespace-nowrap px-3 py-2 text-center text-xs font-bold text-blue-700 dark:text-blue-300">{column.label}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
          {rows.map((row, index) => <tr key={rowKey ? rowKey(row, index) : index} className="hover:bg-blue-50/30 dark:hover:bg-blue-950/20">{columns.map(column => <td key={column.key} className="whitespace-nowrap px-3 py-2 text-center text-slate-700 dark:text-slate-300">{column.render ? column.render(row) : row[column.key] ?? '—'}</td>)}</tr>)}
        </tbody>
      </table>
    </div>
  );
};

const CollapsibleTrendTable = ({ label, columns, rows, rowKey, defaultOpen = false }) => {
  const [open, setOpen] = useState(defaultOpen);
  if (!rows.length) return <EmptyTrend />;

  return (
    <div className="overflow-hidden rounded-[1rem] border border-slate-200/70 bg-white shadow-apple-sm dark:border-slate-700/60 dark:bg-slate-900">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(value => !value)}
        className="flex min-h-11 w-full items-center justify-between gap-3 px-4 py-3 text-left text-sm font-semibold text-slate-700 transition-colors hover:bg-blue-50/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-400 dark:text-slate-200 dark:hover:bg-blue-950/30"
      >
        <span>{open ? '收起' : '展开'}{label}（{rows.length}条）</span>
        {open ? <ChevronUp size={17} className="shrink-0 text-blue-500" /> : <ChevronDown size={17} className="shrink-0 text-slate-400" />}
      </button>
      {open && <div data-testid={`archive-trend-table-scroll-${label}`} className="overflow-x-auto border-t border-slate-100 p-2 dark:border-slate-800 sm:p-3"><TrendTable columns={columns} rows={rows} rowKey={rowKey} /></div>}
    </div>
  );
};

const chartIndexFromPointer = (event, svg, count, width, pad) => {
  const rect = svg.getBoundingClientRect();
  const clientX = Number(event.clientX);
  const fallbackX = Number.isFinite(clientX) ? clientX : pad.left;
  const viewBoxX = rect.width > 0
    ? ((fallbackX - rect.left) / rect.width) * width
    : fallbackX;
  const clampedX = Math.max(pad.left, Math.min(width - pad.right, viewBoxX));
  const ratio = (clampedX - pad.left) / (width - pad.left - pad.right);
  return Math.max(0, Math.min(count - 1, Math.round(ratio * (count - 1))));
};

const flowTextClass = value => {
  if (!isFiniteValue(value)) return 'text-slate-500';
  const number = Number(value);
  return number > 0 ? 'positive-text font-semibold' : number < 0 ? 'negative-text font-semibold' : 'text-slate-500';
};

const getTickIndices = count => {
  if (count <= 0) return [];
  if (count === 1) return [0];
  const tickCount = Math.min(7, count);
  return Array.from({ length: tickCount }, (_, index) => Math.round(index * (count - 1) / (tickCount - 1)));
};

const timeToMinutes = value => {
  const match = String(value || '').match(/^(\d{1,2}):(\d{2})/);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour >= 0 && hour < 24 && minute >= 0 && minute < 60 ? hour * 60 + minute : null;
};

const getIntradayTickIndices = points => {
  const minutes = points.map(point => timeToMinutes(point.label || point.time));
  if (minutes.some(value => value === null)) return getTickIndices(points.length);
  const start = minutes[0];
  const end = minutes[minutes.length - 1];
  const indices = [];
  for (let target = Math.ceil(start / 30) * 30; target <= end; target += 30) {
    let nearestIndex = 0;
    let nearestDistance = Infinity;
    minutes.forEach((minute, index) => {
      const distance = Math.abs(minute - target);
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearestIndex = index;
      }
    });
    if (!indices.includes(nearestIndex)) indices.push(nearestIndex);
  }
  if (!indices.includes(0)) indices.unshift(0);
  if (!indices.includes(points.length - 1)) indices.push(points.length - 1);
  return indices;
};

const ChartScrollFrame = ({ testId, contentWidth, children, onWheel, onWidthChange }) => {
  const frameRef = React.useRef(null);
  const dragRef = React.useRef(null);

  useEffect(() => {
    const element = frameRef.current;
    if (!element || typeof onWidthChange !== 'function' || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(entries => {
      const width = entries[0]?.contentRect?.width;
      if (Number.isFinite(width) && width > 0) onWidthChange(width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [onWidthChange]);

  const handlePointerDown = event => {
    if (event.button > 0 || !frameRef.current) return;
    dragRef.current = { startX: event.clientX, startScrollLeft: frameRef.current.scrollLeft };
    frameRef.current.classList.add('cursor-grabbing');
  };
  const handlePointerMove = event => {
    if (!dragRef.current || !frameRef.current) return;
    frameRef.current.scrollLeft = dragRef.current.startScrollLeft - (event.clientX - dragRef.current.startX);
  };
  const handlePointerUp = () => {
    dragRef.current = null;
    frameRef.current?.classList.remove('cursor-grabbing');
  };

  return <div
    ref={frameRef}
    data-testid={testId}
    className="relative max-w-full cursor-grab select-none overflow-x-auto rounded-[0.875rem] border border-slate-200/70 bg-slate-50/70 p-2 custom-scrollbar dark:border-slate-700/60 dark:bg-slate-950/50"
    onPointerDown={handlePointerDown}
    onPointerMove={handlePointerMove}
    onPointerUp={handlePointerUp}
    onPointerCancel={handlePointerUp}
    onPointerLeave={handlePointerUp}
    onWheel={onWheel}
  >
    <div className="relative" style={{ width: `${contentWidth}px`, minWidth: '100%' }}>{children}</div>
  </div>;
};

const TrendLineChart = ({ title, points, color = '#4f7cff', valueDigits = 2, percent = false }) => {
  const safePoints = points.filter(point => isFiniteValue(point.value));
  const [activeIndex, setActiveIndex] = useState(null);
  const [frameWidth, setFrameWidth] = useState(0);

  if (safePoints.length < 2) return <EmptyTrend message="已保存数据不足两个交易日，暂不能绘制趋势线" />;

  const values = safePoints.map(point => Number(point.value));
  const width = Math.max(frameWidth, safePoints.length * 72);
  const height = 300;
  const pad = { top: 26, right: 28, bottom: 48, left: 82 };
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || Math.max(Math.abs(max) * 0.01, 1);
  const x = index => pad.left + (index / (values.length - 1)) * (width - pad.left - pad.right);
  const y = value => pad.top + ((max - value) / range) * (height - pad.top - pad.bottom);
  const label = value => percent ? `${formatNumber(value, valueDigits)}%` : formatNumber(value, valueDigits);
  const polyline = values.map((value, index) => `${x(index)},${y(value)}`).join(' ');
  const activePoint = activeIndex === null ? null : safePoints[activeIndex];
  const activeValue = activePoint ? Number(activePoint.value) : null;
  const handlePointerMove = event => setActiveIndex(chartIndexFromPointer(event, event.currentTarget, safePoints.length, width, pad));
  const tickIndices = getTickIndices(safePoints.length);

  return <ChartScrollFrame testId={`archive-trend-chart-scroll-${title}`} contentWidth={width} onWidthChange={setFrameWidth}>
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full cursor-crosshair" style={{ aspectRatio: `${width} / ${height}` }} role="img" aria-label={`${title}趋势图`} onMouseMove={handlePointerMove} onMouseLeave={() => setActiveIndex(null)}>
      {[0, 1, 2, 3].map(index => {
        const value = max - (range / 3) * index;
        const yPos = y(value);
        return <g key={index}><line x1={pad.left} x2={width - pad.right} y1={yPos} y2={yPos} stroke="#dbe4f0" strokeDasharray="4 4" /><text x={pad.left - 8} y={yPos + 4} textAnchor="end" fontSize="11" fill="#64748b">{label(value)}</text></g>;
      })}
      <line x1={pad.left} x2={width - pad.right} y1={height - pad.bottom} y2={height - pad.bottom} stroke="#cbd5e1" />
      <polyline fill="none" stroke={color} strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" points={polyline} />
      {values.map((value, index) => <circle key={`${safePoints[index].label}-${index}`} cx={x(index)} cy={y(value)} r={index === values.length - 1 ? 4 : 2.5} fill={color} />)}
      {activePoint && <g pointerEvents="none"><line x1={x(activeIndex)} x2={x(activeIndex)} y1={pad.top} y2={height - pad.bottom} stroke="#64748b" strokeWidth="1" strokeDasharray="4 4" /><circle cx={x(activeIndex)} cy={y(activeValue)} r="5" fill="#fff" stroke={color} strokeWidth="2.5" /></g>}
      {tickIndices.map(index => <g key={`tick-${safePoints[index].label}-${index}`} data-testid="archive-trend-x-tick"><line x1={x(index)} x2={x(index)} y1={height - pad.bottom} y2={height - pad.bottom + 5} stroke="#94a3b8" /><text x={x(index)} y={height - 12} textAnchor="middle" fontSize="11" fill="#64748b">{safePoints[index].label}</text></g>)}
    </svg>
    {activePoint && <div role="tooltip" style={{ left: `${Math.min(86, Math.max(14, (x(activeIndex) / width) * 100))}%` }} className="pointer-events-none absolute top-3 z-10 min-w-36 -translate-x-1/2 rounded-[0.75rem] border border-slate-200/80 bg-slate-900/95 px-3 py-2 text-xs leading-5 text-white shadow-lg dark:border-slate-600/80"><div>{activePoint.label}</div><strong>{title}：{label(activeValue)}</strong></div>}
  </ChartScrollFrame>;
};

const IntradayLineChart = ({ points, color = '#4f7cff', valueDigits = 3 }) => {
  const safePoints = points.filter(point => isFiniteValue(point.value ?? point.price));
  const [activeIndex, setActiveIndex] = useState(null);
  if (safePoints.length < 2) return <EmptyTrend message="已保存数据不足两个分时点，暂不能绘制分时图" />;

  const values = safePoints.map(point => Number(point.value ?? point.price));
  const width = 820;
  const height = 280;
  const pad = { top: 20, right: 18, bottom: 40, left: 78 };
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || Math.max(Math.abs(max) * 0.01, 1);
  const x = index => pad.left + (index / (values.length - 1)) * (width - pad.left - pad.right);
  const y = value => pad.top + ((max - value) / range) * (height - pad.top - pad.bottom);
  const polyline = values.map((value, index) => `${x(index)},${y(value)}`).join(' ');
  const activePoint = activeIndex === null ? null : safePoints[activeIndex];
  const activeValue = activePoint ? Number(activePoint.value ?? activePoint.price) : null;
  const tickIndices = getIntradayTickIndices(safePoints);
  const handlePointerMove = event => setActiveIndex(chartIndexFromPointer(event, event.currentTarget, safePoints.length, width, pad));

  return <div data-testid="archive-trend-chart-scroll-一分钟分时" className="relative overflow-x-auto rounded-[0.75rem] border border-slate-200/70 bg-slate-50/70 p-2 dark:border-slate-700/60 dark:bg-slate-950/50">
    <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className="h-72 min-w-[680px] w-full cursor-crosshair" role="img" aria-label="一分钟分时趋势图" onMouseMove={handlePointerMove} onMouseLeave={() => setActiveIndex(null)}>
      {[0, 1, 2, 3].map(index => {
        const value = max - (range / 3) * index;
        const yPos = y(value);
        return <g key={index}><line x1={pad.left} x2={width - pad.right} y1={yPos} y2={yPos} stroke="#dbe4f0" strokeDasharray="4 4" /><text x={pad.left - 8} y={yPos + 4} textAnchor="end" fontSize="11" fill="#64748b">{formatNumber(value, valueDigits)}</text></g>;
      })}
      <polyline fill="none" stroke={color} strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" points={polyline} />
      <circle cx={x(values.length - 1)} cy={y(values[values.length - 1])} r="4" fill={color} />
      {tickIndices.map(index => <g key={`intraday-tick-${safePoints[index].label}-${index}`} data-testid="archive-trend-intraday-x-tick"><line x1={x(index)} x2={x(index)} y1={height - pad.bottom} y2={height - pad.bottom + 5} stroke="#94a3b8" /><text x={x(index)} y={height - 8} textAnchor="middle" fontSize="11" fill="#64748b">{safePoints[index].label}</text></g>)}
      {activePoint && <g pointerEvents="none"><line x1={x(activeIndex)} x2={x(activeIndex)} y1={pad.top} y2={height - pad.bottom} stroke="#64748b" strokeWidth="1" strokeDasharray="4 4" /><circle cx={x(activeIndex)} cy={y(activeValue)} r="5" fill={color} stroke="#fff" strokeWidth="2" /></g>}
    </svg>
    {activePoint && <div role="tooltip" className="pointer-events-none absolute top-3 z-10 min-w-36 -translate-x-1/2 rounded-[0.75rem] border border-slate-200/80 bg-slate-900/95 px-3 py-2 text-xs leading-5 text-white shadow-lg" style={{ left: `${Math.min(86, Math.max(14, (x(activeIndex) / width) * 100))}%` }}><div>时间：{activePoint.label || activePoint.time}</div><strong>价格：{formatNumber(activeValue, valueDigits)}</strong></div>}
  </div>;
};

const ZoomControls = ({ zoom, onZoomIn, onZoomOut, onReset }) => <div className="mb-2 flex items-center justify-end gap-1.5">
  <span className="mr-1 text-xs text-slate-400">缩放 {Math.round(zoom * 100)}%</span>
  <button type="button" aria-label="缩小" title="缩小" onClick={onZoomOut} className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 transition-colors hover:border-blue-300 hover:bg-blue-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"><ZoomOut size={15} /></button>
  <button type="button" aria-label="放大" title="放大" onClick={onZoomIn} className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 transition-colors hover:border-blue-300 hover:bg-blue-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"><ZoomIn size={15} /></button>
  <button type="button" aria-label="重置缩放" title="重置缩放" onClick={onReset} className="inline-flex h-8 items-center gap-1 rounded-full border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-600 transition-colors hover:border-blue-300 hover:bg-blue-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"><RotateCcw size={14} />重置</button>
</div>;

const CandleTrendChart = ({ rows }) => {
  const safeRows = rows.filter(row => [row.open, row.close, row.high, row.low].every(isFiniteValue));
  const [activeIndex, setActiveIndex] = useState(null);
  const [zoom, setZoom] = useState(1);
  if (!safeRows.length) return <EmptyTrend message="暂无已保存K线" />;
  const width = Math.max(860, safeRows.length * 24 * zoom);
  const height = 320;
  const pad = { top: 18, right: 24, bottom: 48, left: 82 };
  const prices = safeRows.flatMap(row => [Number(row.high), Number(row.low)]);
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const range = max - min || Math.max(Math.abs(max) * 0.01, 1);
  const x = index => pad.left + (index + 0.5) * ((width - pad.left - pad.right) / safeRows.length);
  const y = value => pad.top + ((max - value) / range) * (height - pad.top - pad.bottom);
  const candleWidth = Math.max(5, Math.min(18, ((width - pad.left - pad.right) / safeRows.length) * 0.58));
  const activeRow = activeIndex === null ? null : safeRows[activeIndex];
  const handlePointerMove = event => setActiveIndex(chartIndexFromPointer(event, event.currentTarget, safeRows.length, width, pad));
  const tickIndices = getTickIndices(safeRows.length);
  const setZoomBy = delta => setZoom(value => Math.min(3.5, Math.max(0.65, Number((value + delta).toFixed(2)))));
  const handleWheel = event => {
    if (!event.deltaY) return;
    event.preventDefault();
    setZoomBy(event.deltaY < 0 ? 0.15 : -0.15);
  };

  return <div>
    <ZoomControls zoom={zoom} onZoomIn={() => setZoomBy(0.25)} onZoomOut={() => setZoomBy(-0.25)} onReset={() => setZoom(1)} />
    <ChartScrollFrame testId="archive-trend-chart-scroll-kline" contentWidth={width} onWheel={handleWheel}>
      <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className="h-80 w-full cursor-crosshair" role="img" aria-label="历史K线图" onMouseMove={handlePointerMove} onMouseLeave={() => setActiveIndex(null)}>
        {[0, 1, 2, 3].map(index => {
          const value = max - (range / 3) * index;
          const yPos = y(value);
          return <g key={index}><line x1={pad.left} x2={width - pad.right} y1={yPos} y2={yPos} stroke="#dbe4f0" strokeDasharray="4 4" /><text x={pad.left - 8} y={yPos + 4} textAnchor="end" fontSize="11" fill="#64748b">{formatNumber(value, 2)}</text></g>;
        })}
        <line x1={pad.left} x2={width - pad.right} y1={height - pad.bottom} y2={height - pad.bottom} stroke="#cbd5e1" />
        {safeRows.map((row, index) => {
          const open = Number(row.open);
          const close = Number(row.close);
          const high = Number(row.high);
          const low = Number(row.low);
          const rising = close >= open;
          const color = rising ? '#e05252' : '#34a853';
          const top = y(Math.max(open, close));
          const bottom = y(Math.min(open, close));
          return <g key={`${row.date}-${index}`}><line x1={x(index)} x2={x(index)} y1={y(high)} y2={y(low)} stroke={color} strokeWidth="1.5" /><rect x={x(index) - candleWidth / 2} y={top} width={candleWidth} height={Math.max(2, bottom - top)} fill={color} rx="1" /></g>;
        })}
        {activeRow && <line pointerEvents="none" x1={x(activeIndex)} x2={x(activeIndex)} y1={pad.top} y2={height - pad.bottom} stroke="#64748b" strokeWidth="1" strokeDasharray="4 4" />}
        {tickIndices.map(index => <g key={`tick-${safeRows[index].date}-${index}`} data-testid="archive-trend-x-tick"><line x1={x(index)} x2={x(index)} y1={height - pad.bottom} y2={height - pad.bottom + 5} stroke="#94a3b8" /><text x={x(index)} y={height - 12} textAnchor="middle" fontSize="11" fill="#64748b">{safeRows[index].date}</text></g>)}
      </svg>
      {activeRow && <div role="tooltip" style={{ left: `${Math.min(86, Math.max(14, (x(activeIndex) / width) * 100))}%` }} className="pointer-events-none absolute top-3 z-10 -translate-x-1/2 rounded-[0.75rem] border border-slate-200/80 bg-slate-900/95 px-3 py-2 text-xs leading-5 text-white shadow-lg dark:border-slate-600/80"><div>{activeRow.date}</div><div>开盘：{formatNumber(activeRow.open, 3)}，收盘：{formatNumber(activeRow.close, 3)}</div><div>最高：{formatNumber(activeRow.high, 3)}，最低：{formatNumber(activeRow.low, 3)}</div></div>}
    </ChartScrollFrame>
  </div>;
};

const RangeButtons = ({ value, onChange, allLabel = '全部' }) => (
  <div className="inline-flex rounded-full border border-slate-200 bg-white p-1 dark:border-slate-700 dark:bg-slate-900">
    {[['5', '近5日'], ['20', '近20日'], ['all', allLabel]].map(([key, label]) => <button key={key} type="button" aria-pressed={value === key} onClick={() => onChange(key)} className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 ${value === key ? 'bg-blue-500 text-white shadow-apple-sm' : 'text-slate-500 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'}`}>{label}</button>)}
  </div>
);

const limitRows = (rows, range) => range === 'all' ? rows : rows.slice(-Number(range));

const TrendSection = ({ title, icon, children }) => {
  const iconNode = icon ? React.createElement(icon, { size: 18, className: 'text-blue-500' }) : null;
  return <section className="rounded-[1rem] border border-slate-200/70 bg-white p-4 shadow-apple-sm dark:border-slate-700/60 dark:bg-slate-900 sm:p-5">
    <div className="mb-4 flex items-center gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">{iconNode}<h3 className="text-base font-bold text-slate-900 dark:text-slate-100">{title}</h3></div>
    {children}
  </section>;
};

const MetricCard = ({ label, value, tone = 'slate' }) => {
  const tones = {
    red: 'bg-red-50 dark:bg-red-950/20',
    green: 'bg-green-50 dark:bg-green-950/20',
    blue: 'bg-blue-50 dark:bg-blue-950/30',
    purple: 'bg-purple-50 dark:bg-purple-950/30',
    slate: 'bg-slate-50 dark:bg-slate-950/60',
  };
  return <div className={`rounded-[0.875rem] p-3 ${tones[tone] || tones.slate}`}><div className="text-xs text-slate-500">{label}</div><strong className="mt-1 block text-lg text-slate-900 dark:text-slate-100">{value}</strong></div>;
};

const TrendStatusLine = ({ rows }) => {
  const latest = rows[rows.length - 1];
  if (!latest) return null;
  return <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-slate-500"><span>最新归档日：{latest.dayKey}</span><StatusBadge status={latest.status} />{latest.missingReason && <span className="text-amber-600 dark:text-amber-300">{latest.missingReason}</span>}</div>;
};

const getNorthboundNetFlow = row => {
  if (isFiniteValue(row.netFlowYi)) return Number(row.netFlowYi);
  const sh = Number(row.shNetFlowYi);
  const sz = Number(row.szNetFlowYi);
  return isFiniteValue(row.shNetFlowYi) && isFiniteValue(row.szNetFlowYi) ? sh + sz : null;
};

export const ArchiveTrendModal = ({
  trendState = {},
  onClose,
  onRefresh,
  triggerRect,
  speed = 1,
  openRequest = 0,
  onDatasetChange = () => {},
}) => {
  const [selectedCodeOverride, setSelectedCodeOverride] = useState('');
  const [period, setPeriod] = useState('day');
  const [range, setRange] = useState('20');
  const [klineRange, setKlineRange] = useState('all');
  const [intradayDayKeyOverride, setIntradayDayKeyOverride] = useState('');
  const [selectedSectorKeyOverride, setSelectedSectorKeyOverride] = useState('');
  const dataset = TREND_DATASET_OPTIONS.some(option => option.key === trendState.dataset)
    ? trendState.dataset
    : TREND_DATASET_OPTIONS[0].key;
  const entries = useMemo(() => (Array.isArray(trendState.entries) ? trendState.entries : []), [trendState.entries]);
  const selectedCode = selectedCodeOverride || trendState.selectedCode || '';
  const trendData = useMemo(() => buildArchiveTrendData({ entries, selectedCode }), [entries, selectedCode]);
  const intradaySeries = trendData.intraday;
  const intradayDayKey = intradaySeries.some(series => series.dayKey === intradayDayKeyOverride)
    ? intradayDayKeyOverride
    : intradaySeries[intradaySeries.length - 1]?.dayKey || '';
  const sectorSeries = trendData.sectorSeries || [];
  const selectedSectorKey = sectorSeries.some(series => String(series.code || series.name) === selectedSectorKeyOverride)
    ? selectedSectorKeyOverride
    : String(sectorSeries[0]?.code || sectorSeries[0]?.name || '');
  const selectedSector = sectorSeries.find(series => String(series.code || series.name) === selectedSectorKey) || sectorSeries[0] || null;

  const renderKline = () => {
    const rows = limitRows(trendData.kline[period] || [], klineRange);
    const title = { day: '日K线', week: '周K线', month: '月K线' }[period];
    return <TrendSection title={`${trendData.availableIndices.find(index => index.code === trendData.selectedCode)?.name || '指数'} · ${title}`} icon={CandlestickChart}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><div className="inline-flex rounded-full border border-slate-200 bg-white p-1 dark:border-slate-700 dark:bg-slate-900">{[['day', '日K线'], ['week', '周K线'], ['month', '月K线']].map(([key, label]) => <button key={key} type="button" aria-pressed={period === key} onClick={() => setPeriod(key)} className={`rounded-full px-3 py-1.5 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 ${period === key ? 'bg-blue-500 text-white' : 'text-slate-500 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'}`}>{label}</button>)}</div><RangeButtons value={klineRange} onChange={setKlineRange} allLabel="全部K线" /></div>
      {rows.length > 0 ? <><CandleTrendChart rows={rows} /><div className="mt-4"><CollapsibleTrendTable label={`${title}明细`} columns={[{ key: 'date', label: '日期' }, { key: 'open', label: '开盘', render: row => formatNumber(row.open, 3) }, { key: 'close', label: '收盘', render: row => formatNumber(row.close, 3) }, { key: 'high', label: '最高', render: row => formatNumber(row.high, 3) }, { key: 'low', label: '最低', render: row => formatNumber(row.low, 3) }, { key: 'volume', label: '成交量', render: row => formatNumber(row.volume, 2) }]} rows={rows} rowKey={row => row.date} /></div></> : <EmptyTrend message={`暂无已保存${title}`} />}
    </TrendSection>;
  };

  const renderIntraday = () => {
    const selectedSeries = intradaySeries.find(series => series.dayKey === intradayDayKey) || intradaySeries[intradaySeries.length - 1];
    const points = selectedSeries?.points || [];
    return <TrendSection title={`${selectedSeries?.name || '指数'} · 一分钟分时`} icon={TrendingUp}>
      <div className="mb-4 flex flex-wrap items-center justify-start gap-3"><span className="text-xs font-semibold text-slate-500">交易日</span>{intradaySeries.length > 0 && <AppleSelect id="archive-trend-intraday-day" value={selectedSeries?.dayKey || ''} onChange={setIntradayDayKeyOverride} fitContent centerLabel className="w-fit" triggerClassName="min-h-10 rounded-full border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 shadow-apple-sm transition-colors hover:border-blue-300 focus-visible:ring-2 focus-visible:ring-blue-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200" options={intradaySeries.map(series => ({ value: series.dayKey, label: series.dayKey }))} />}<StatusBadge status={selectedSeries?.status} /></div>
      {points.length > 0 ? <><IntradayLineChart points={points.map(point => ({ label: point.time, value: Number(point.value ?? point.price) }))} valueDigits={3} /><div className="mt-4"><CollapsibleTrendTable label="一分钟分时明细" columns={[{ key: 'time', label: '时间' }, { key: 'price', label: '价格', render: row => formatNumber(row.price ?? row.value, 3) }]} rows={points} rowKey={row => row.time} /></div></> : <EmptyTrend message="该交易日没有已保存的一分钟分时点" />}
    </TrendSection>;
  };

  const renderTurnover = () => {
    const rows = limitRows(trendData.turnover, range);
    const latest = trendData.turnover[trendData.turnover.length - 1] || {};
    return <TrendSection title="成交额与VR趋势" icon={BarChart3}>
      <div className="mb-4 flex justify-end"><RangeButtons value={range} onChange={setRange} /></div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><MetricCard label="当日成交额（亿元）" value={formatNumber(latest.todayTurnoverYi)} tone="blue" /><MetricCard label="近5日均额（亿元）" value={formatNumber(latest.average5TurnoverYi ?? latest.fiveDayAverageTurnoverYi)} /><MetricCard label="近20日均额（亿元）" value={formatNumber(latest.average20TurnoverYi)} /><MetricCard label="VR" value={formatNumber(latest.vr, 4)} tone="purple" /></div>
      <div className="mt-4 grid gap-4 xl:grid-cols-2"><div><h4 className="mb-2 text-sm font-bold text-slate-800 dark:text-slate-100">成交额趋势</h4><TrendLineChart title="成交额" points={rows.map(row => ({ label: row.dayKey, value: row.todayTurnoverYi }))} valueDigits={2} /></div><div><h4 className="mb-2 text-sm font-bold text-slate-800 dark:text-slate-100">VR趋势</h4><TrendLineChart title="VR" points={rows.map(row => ({ label: row.dayKey, value: row.vr }))} valueDigits={4} /></div></div>
      <div className="mt-4"><CollapsibleTrendTable label="成交额与VR明细" columns={[{ key: 'dayKey', label: '归档日' }, { key: 'todayTurnoverYi', label: '当日成交额（亿元）', render: row => formatNumber(row.todayTurnoverYi) }, { key: 'average5TurnoverYi', label: '近5日均额（亿元）', render: row => formatNumber(row.average5TurnoverYi ?? row.fiveDayAverageTurnoverYi) }, { key: 'average20TurnoverYi', label: '近20日均额（亿元）', render: row => formatNumber(row.average20TurnoverYi) }, { key: 'vr', label: 'VR', render: row => formatNumber(row.vr, 4) }, { key: 'status', label: '状态', render: row => <StatusBadge status={row.status} /> }]} rows={rows} rowKey={row => row.dayKey} /></div>
      <TrendStatusLine rows={trendData.turnover} />
    </TrendSection>;
  };

  const renderNorthbound = () => {
    const rows = limitRows(trendData.northbound, range);
    return <TrendSection title="北向资金趋势" icon={TrendingUp}>
      <div className="mb-4 flex justify-end"><RangeButtons value={range} onChange={setRange} /></div>
      <div className="grid gap-4 xl:grid-cols-2"><div><h4 className="mb-2 text-sm font-bold text-slate-800 dark:text-slate-100">累计额趋势</h4><TrendLineChart title="北向资金累计额" points={rows.map(row => ({ label: row.dayKey, value: row.totalCumulativeYi }))} valueDigits={4} /></div><div><h4 className="mb-2 text-sm font-bold text-slate-800 dark:text-slate-100">当日净流入趋势</h4><TrendLineChart title="北向资金当日净流入" points={rows.map(row => ({ label: row.dayKey, value: getNorthboundNetFlow(row) }))} valueDigits={4} /></div></div>
      <div className="mt-4"><CollapsibleTrendTable label="北向资金明细" columns={[{ key: 'dayKey', label: '归档日' }, { key: 'totalCumulativeYi', label: '北向资金累计额（亿元）', render: row => formatNumber(row.totalCumulativeYi, 4) }, { key: 'shNetFlowYi', label: '沪股通净流入（亿元）', render: row => <span className={flowTextClass(row.shNetFlowYi)}>{formatNumber(row.shNetFlowYi, 4)}</span> }, { key: 'szNetFlowYi', label: '深股通净流入（亿元）', render: row => <span className={flowTextClass(row.szNetFlowYi)}>{formatNumber(row.szNetFlowYi, 4)}</span> }, { key: 'status', label: '状态', render: row => <StatusBadge status={row.status} /> }]} rows={rows} rowKey={row => row.dayKey} /></div>
      <TrendStatusLine rows={trendData.northbound} />
    </TrendSection>;
  };

  const renderBreadth = () => {
    const rows = limitRows(trendData.breadth, range);
    const latest = trendData.breadth[trendData.breadth.length - 1] || {};
    return <TrendSection title="涨跌家数与市场宽度趋势" icon={Activity}>
      <div className="mb-4 flex justify-end"><RangeButtons value={range} onChange={setRange} /></div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6"><MetricCard label="上涨家数" value={formatNumber(latest.upCount, 0)} tone="red" /><MetricCard label="下跌家数" value={formatNumber(latest.downCount, 0)} tone="green" /><MetricCard label="平盘家数" value={formatNumber(latest.flatCount, 0)} /><MetricCard label="涨停家数" value={formatNumber(latest.limitUpCount, 0)} tone="red" /><MetricCard label="跌停家数" value={formatNumber(latest.limitDownCount, 0)} tone="green" /><MetricCard label="市场总家数" value={formatNumber(latest.totalCount, 0)} /></div>
      <div className="mt-3 rounded-[0.875rem] bg-indigo-50 p-4 dark:bg-indigo-950/30"><div className="text-xs text-slate-500">市场宽度</div><strong className="mt-1 block text-xl text-slate-900 dark:text-slate-100">{latest.breadthStatus || '—'}</strong><span className="mt-1 block text-xs text-slate-500">涨跌比 {formatRatio(latest.breadthRatio)} · 上涨占比 {formatRatio(latest.upRatio)} · 下跌占比 {formatRatio(latest.downRatio)}</span></div>
      <div className="mt-4 grid gap-4 xl:grid-cols-2"><div><h4 className="mb-2 text-sm font-bold text-slate-800 dark:text-slate-100">上涨与下跌家数趋势</h4><TrendLineChart title="上涨家数" points={rows.map(row => ({ label: row.dayKey, value: row.upCount }))} valueDigits={0} color="#e05252" /><div className="mt-3"><TrendLineChart title="下跌家数" points={rows.map(row => ({ label: row.dayKey, value: row.downCount }))} valueDigits={0} color="#34a853" /></div></div><div><h4 className="mb-2 text-sm font-bold text-slate-800 dark:text-slate-100">涨跌停家数趋势</h4><TrendLineChart title="涨停家数" points={rows.map(row => ({ label: row.dayKey, value: row.limitUpCount }))} valueDigits={0} color="#e05252" /><div className="mt-3"><TrendLineChart title="跌停家数" points={rows.map(row => ({ label: row.dayKey, value: row.limitDownCount }))} valueDigits={0} color="#34a853" /></div></div></div>
      <div className="mt-4"><CollapsibleTrendTable label="涨跌家数明细" columns={[{ key: 'dayKey', label: '归档日' }, { key: 'upCount', label: '上涨家数', render: row => formatNumber(row.upCount, 0) }, { key: 'downCount', label: '下跌家数', render: row => formatNumber(row.downCount, 0) }, { key: 'flatCount', label: '平盘家数', render: row => formatNumber(row.flatCount, 0) }, { key: 'limitUpCount', label: '涨停家数', render: row => formatNumber(row.limitUpCount, 0) }, { key: 'limitDownCount', label: '跌停家数', render: row => formatNumber(row.limitDownCount, 0) }, { key: 'breadthStatus', label: '市场宽度' }, { key: 'status', label: '状态', render: row => <StatusBadge status={row.status} /> }]} rows={rows} rowKey={row => row.dayKey} /></div>
      <TrendStatusLine rows={trendData.breadth} />
    </TrendSection>;
  };

  const renderSectorFlow = () => {
    const latest = trendData.sectorFlow[trendData.sectorFlow.length - 1];
    const latestSectors = latest ? [...(latest.topInflow || []).map(row => ({ ...row, direction: '净流入' })), ...(latest.topOutflow || []).map(row => ({ ...row, direction: '净流出' }))] : [];
    const sectorPoints = selectedSector ? limitRows(selectedSector.points, range) : [];
    return <TrendSection title="行业资金流趋势" icon={TrendingDown}>
      <div className="mb-4 flex flex-wrap items-center justify-start gap-3"><span className="text-xs font-semibold text-slate-500">行业</span>{sectorSeries.length > 0 ? <AppleSelect id="archive-trend-sector" value={selectedSectorKey} onChange={setSelectedSectorKeyOverride} fitContent centerLabel className="w-fit" triggerClassName="min-h-10 rounded-full border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 shadow-apple-sm transition-colors hover:border-blue-300 focus-visible:ring-2 focus-visible:ring-blue-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200" options={sectorSeries.map(series => ({ value: String(series.code || series.name), label: series.name }))} /> : <span className="text-xs text-amber-600">暂无可用行业序列</span>}<RangeButtons value={range} onChange={setRange} /></div>
      <p className="mb-4 rounded-[0.75rem] bg-slate-50 px-3 py-2 text-xs leading-5 text-slate-500 dark:bg-slate-950/60">按行业展示各归档日主力净流入变化。新归档保存完整行业列表；旧归档若只有排名样本，未出现的行业会显示为缺失，不用其他行业数据代替。</p>
      {selectedSector ? <><div className="mb-4"><h4 className="mb-2 text-sm font-bold text-slate-800 dark:text-slate-100">{selectedSector.name} · 主力净流入趋势</h4><TrendLineChart title={`${selectedSector.name}主力净流入`} points={sectorPoints.map(point => ({ label: point.dayKey, value: point.value }))} valueDigits={4} color="#4f7cff" /></div><CollapsibleTrendTable label={`${selectedSector.name}资金流明细`} columns={[{ key: 'dayKey', label: '归档日' }, { key: 'value', label: '主力净流入（亿元）', render: row => <span className={flowTextClass(row.value)}>{formatNumber(row.value, 4)}</span> }, { key: 'changePct', label: '行业涨跌幅', render: row => row.changePct === null || row.changePct === undefined ? '—' : `${formatNumber(row.changePct, 2)}%` }, { key: 'status', label: '状态', render: row => <StatusBadge status={row.status} /> }, { key: 'missingReason', label: '缺失说明', render: row => row.missingReason || '—' }]} rows={sectorPoints} rowKey={row => row.dayKey} /></> : <EmptyTrend message="暂无已保存行业资金流数据" />}
      {latest && <div className="mt-4"><div className="mb-3 text-sm font-bold text-slate-800 dark:text-slate-100">最近归档日：{latest.dayKey}</div><CollapsibleTrendTable label="最近归档行业明细" columns={[{ key: 'direction', label: '方向', render: row => <span className={row.direction === '净流入' ? 'positive-text font-semibold' : 'negative-text font-semibold'}>{row.direction}</span> }, { key: 'name', label: '行业' }, { key: 'mainNetInflowYi', label: '主力净流入（亿元）', render: row => <span className={flowTextClass(row.mainNetInflowYi)}>{formatNumber(row.mainNetInflowYi, 4)}</span> }, { key: 'mainNetInflowPct', label: '净流入占比', render: row => row.mainNetInflowPct === null || row.mainNetInflowPct === undefined ? '—' : `${formatNumber(row.mainNetInflowPct, 2)}%` }, { key: 'changePct', label: '行业涨跌幅', render: row => row.changePct === null || row.changePct === undefined ? '—' : `${formatNumber(row.changePct, 2)}%` }, { key: 'leaderName', label: '领涨股' }]} rows={latestSectors} rowKey={(row, index) => `${row.direction}-${row.code || index}`} /></div>}
      <TrendStatusLine rows={trendData.sectorFlow} />
    </TrendSection>;
  };

  const renderMacro = () => {
    const rows = limitRows(trendData.macro, range);
    return <TrendSection title="宏观数据趋势" icon={BarChart3}>
      <div className="mb-3 flex justify-end"><RangeButtons value={range} onChange={setRange} /></div>
      <CollapsibleTrendTable label="宏观数据明细" columns={[{ key: 'dayKey', label: '归档日' }, ...MACRO_FIELDS.map(([key, label]) => ({ key, label, render: row => formatNumber(row[key], 4) })), { key: 'status', label: '状态', render: row => <StatusBadge status={row.status} /> }]} rows={rows} rowKey={row => row.dayKey} />
      <TrendStatusLine rows={trendData.macro} />
    </TrendSection>;
  };

  const renderDataset = () => {
    if (dataset === 'kline') return renderKline();
    if (dataset === 'intraday') return renderIntraday();
    if (dataset === 'turnover') return renderTurnover();
    if (dataset === 'breadth') return renderBreadth();
    if (dataset === 'sectorFlow') return renderSectorFlow();
    if (dataset === 'macro') return renderMacro();
    return renderNorthbound();
  };

  return (
    <AnimatedModal
      onClose={onClose}
      triggerRect={triggerRect}
      speed={speed}
      openRequest={openRequest}
      zIndex={90}
      className="flex h-[calc(100dvh-2rem)] max-h-[calc(100dvh-2rem)] min-h-0 w-full max-w-6xl mx-3 flex-col overflow-hidden rounded-[1.25rem] border border-slate-200/60 bg-white shadow-apple-2xl dark:border-slate-700/40 dark:bg-slate-900 sm:mx-5 sm:h-[calc(100dvh-3rem)] sm:max-h-[calc(100dvh-3rem)]"
    >
      {(close) => (
        <div role="dialog" aria-modal="true" aria-labelledby="archive-trend-title" className="flex h-full min-h-0 flex-col">
          <div className="flex shrink-0 items-center justify-between border-b border-slate-200/60 bg-white/90 p-4 backdrop-blur-glass dark:border-slate-700/40 dark:bg-slate-900/90 sm:p-6">
            <div className="flex min-w-0 items-center gap-3"><div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[0.875rem] bg-blue-50 text-blue-500 dark:bg-blue-900/30 dark:text-blue-300"><TrendingUp size={21} /></div><div className="min-w-0"><h2 id="archive-trend-title" className="truncate text-lg font-bold tracking-tight text-slate-900 dark:text-white sm:text-xl">历史趋势</h2><p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">只读取已确认保存到云端的历史数据，供趋势复核</p></div></div>
            <button type="button" onClick={close} aria-label="关闭历史趋势" className="rounded-full p-2 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200"><X size={20} /></button>
          </div>
          <div data-testid="archive-trend-scroll" className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-slate-50/70 p-4 custom-scrollbar dark:bg-slate-950/40 sm:p-6">
            {trendState.error && <div className="mb-4 flex items-start gap-2 rounded-[0.875rem] border border-red-200/70 bg-red-50 p-3 text-sm text-red-700 dark:border-red-800/50 dark:bg-red-900/20 dark:text-red-300"><AlertTriangle size={17} className="mt-0.5 shrink-0" /><span>{trendState.error}</span></div>}
            <div className="mb-4 flex flex-col gap-3 rounded-[1rem] border border-blue-200/60 bg-blue-50/70 p-4 dark:border-blue-800/40 dark:bg-blue-950/30 sm:flex-row sm:items-center sm:justify-between"><div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-blue-700 dark:text-blue-300"><span className="inline-flex items-center gap-1.5"><Clock3 size={14} />已保存交易日：{trendData.dayKeys.length}</span><span>数据记录：{entries.reduce((sum, entry) => sum + (Array.isArray(entry.records) ? entry.records.length : 0), 0)} 条</span><span>数据来源：云端历史归档</span></div><button type="button" onClick={onRefresh} disabled={trendState.loading} className="inline-flex min-h-10 shrink-0 items-center justify-center gap-1.5 rounded-full border border-blue-200 bg-white px-3 py-2 text-xs font-semibold text-blue-700 transition-colors hover:bg-blue-100 disabled:cursor-wait disabled:opacity-50 dark:border-blue-800/60 dark:bg-slate-900 dark:text-blue-300"><RefreshCw size={14} className={trendState.loading ? 'animate-spin' : ''} />{trendState.loading ? '读取中…' : '刷新历史数据'}</button></div>
            <div className="sticky top-0 z-10 mb-4 flex gap-2 overflow-x-auto bg-slate-50/95 pb-2 pt-1 backdrop-blur-glass custom-scrollbar dark:bg-slate-950/95">{TREND_DATASET_OPTIONS.map(option => <button key={option.key} type="button" aria-pressed={dataset === option.key} onClick={() => onDatasetChange(option.key)} className={`shrink-0 rounded-full border px-3 py-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 ${dataset === option.key ? 'border-blue-500 bg-blue-500 text-white shadow-apple-sm' : 'border-slate-200 bg-white text-slate-600 hover:border-blue-200 hover:bg-blue-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-blue-800 dark:hover:bg-blue-950/30'}`}>{option.label}</button>)}</div>
            {(dataset === 'kline' || dataset === 'intraday') && <div data-testid="archive-trend-index-controls" className="mb-4 flex flex-wrap items-center justify-start gap-3 rounded-[0.875rem] border border-slate-200/70 bg-white p-3 dark:border-slate-700/60 dark:bg-slate-900"><span className="text-xs font-semibold text-slate-500">指数</span>{trendData.availableIndices.length > 0 ? <div data-testid="archive-trend-index-select" className="inline-flex w-fit justify-center"><AppleSelect id="archive-trend-index" value={trendData.selectedCode} onChange={setSelectedCodeOverride} fitContent centerLabel className="w-fit" triggerClassName="min-h-10 rounded-full border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 shadow-apple-sm transition-colors hover:border-blue-300 focus-visible:ring-2 focus-visible:ring-blue-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200" options={trendData.availableIndices.map(index => ({ value: index.code, label: index.name }))} /></div> : <span className="text-xs text-amber-600">暂无已保存指数数据</span>}</div>}
            {trendState.loading && entries.length === 0 ? <div className="flex min-h-48 items-center justify-center gap-2 text-sm text-slate-400"><RefreshCw size={18} className="animate-spin text-blue-500" />正在读取历史归档…</div> : renderDataset()}
          </div>
          <div className="flex shrink-0 items-center justify-between border-t border-slate-200/60 bg-white/90 px-4 py-3 text-xs text-slate-400 dark:border-slate-700/40 dark:bg-slate-900/90 sm:px-6"><span className="inline-flex items-center gap-1.5"><BarChart3 size={13} />趋势分析仅读历史归档</span><button type="button" onClick={close} className="rounded-full bg-blue-500 px-4 py-2 font-semibold text-white transition-colors hover:bg-blue-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400">完成</button></div>
        </div>
      )}
    </AnimatedModal>
  );
};
