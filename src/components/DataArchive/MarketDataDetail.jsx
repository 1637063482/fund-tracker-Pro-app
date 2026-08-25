// 市场数据详情：只展示数据抓取时间和实际市场数据
import React, { useMemo, useState } from 'react';
import { Activity, BarChart3, CandlestickChart, CheckCircle2, ChevronDown, ChevronUp, Clock3, Code2, FileSearch, Layers3, Maximize2, TrendingDown, TrendingUp, ZoomIn, ZoomOut } from 'lucide-react';
import { AppleSelect } from '../UI/AppleSelect';
import { buildMarketDetailData } from './marketDetail';
import { useResponsiveChartWidth } from './chartLayout';
import { appendMovingAverages } from '../../services/dataArchiveV2/projections';

const MOVING_AVERAGES = [
  { period: 5, key: 'ma5', label: 'MA5', color: '#f59e0b' },
  { period: 20, key: 'ma20', label: 'MA20', color: '#8b5cf6' },
  { period: 60, key: 'ma60', label: 'MA60', color: '#0ea5e9' },
];

const formatDateTime = (value) => {
  if (!value) return '暂无';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString('zh-CN', { hour12: false });
};

const formatNumber = (value, digits = 2) => {
  if (value === null || value === undefined || value === '') return '—';
  const number = Number(value);
  return Number.isFinite(number) ? number.toLocaleString('zh-CN', { maximumFractionDigits: digits }) : String(value);
};

const formatPercent = (value) => {
  if (value === null || value === undefined || value === '') return '—';
  const number = Number(value);
  if (!Number.isFinite(number)) return String(value);
  const percent = number * 100;
  return `${percent >= 0 ? '+' : ''}${percent.toFixed(2)}%`;
};

const formatRawPercent = (value) => {
  if (value === null || value === undefined || value === '') return '—';
  const number = Number(value);
  return Number.isFinite(number) ? formatPercent(number / 100) : String(value);
};

const formatSignedNumber = (value, digits = 2) => {
  if (value === null || value === undefined || value === '') return '—';
  const number = Number(value);
  if (!Number.isFinite(number)) return String(value);
  const formatted = formatNumber(number, digits);
  return number > 0 ? `+${formatted}` : formatted;
};

const MAIN_FUND_FLOW_LABEL = '上证指数主力资金流（东方财富口径）';
const mainFundFlowTone = (value, flowType) => {
  if (value === null || value === undefined || value === '') return 'text-slate-500';
  const number = Number(value);
  if (!Number.isFinite(number) || number === 0) return 'text-slate-700 dark:text-slate-300';
  if (flowType === 'inflow') return 'positive-text font-semibold';
  if (flowType === 'outflow') return 'negative-text font-semibold';
  return number > 0 ? 'positive-text font-semibold' : 'negative-text font-semibold';
};
const MainFundFlowValue = ({ value, flowType = 'net' }) => {
  if (value === null || value === undefined || value === '') return <span className="text-slate-500">MISSING</span>;
  const number = Number(value);
  if (!Number.isFinite(number)) return <span className="text-slate-500">MISSING</span>;
  const formatted = flowType === 'net' ? formatSignedNumber(number) : formatNumber(number);
  return <span className={mainFundFlowTone(number, flowType)}>{formatted}</span>;
};
const MainFundFlowDirection = ({ value }) => {
  const tone = value === 'INFLOW' ? 'positive-text font-semibold' : value === 'OUTFLOW' ? 'negative-text font-semibold' : 'text-slate-500';
  return <span className={tone}>{value || 'MISSING'}</span>;
};

const getChartIndex = (event, width, pad, count) => {
  const rect = event.currentTarget.getBoundingClientRect();
  const localX = rect.width > 0
    ? ((event.clientX - rect.left) / rect.width) * width
    : Number(event.clientX ?? event.nativeEvent?.offsetX ?? pad.left);
  const plotWidth = width - pad.left - pad.right;
  const ratio = (localX - pad.left) / plotWidth;
  return Math.max(0, Math.min(count - 1, Math.round(ratio * (count - 1))));
};

const getPointerTooltipPosition = event => {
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
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
};

const isLunchBreakMinute = minutes => minutes >= 12 * 60 && minutes < 13 * 60;

const getIntradayTicks = points => {
  const minutes = points.map(point => timeToMinutes(point.label || point.time));
  const pointLabel = index => points[index].label || points[index].time;
  if (minutes.some(value => value === null)) {
    return [...new Set([0, points.length - 1])].map(index => ({ index, label: pointLabel(index) }));
  }
  const ticks = [];
  const addTick = (index, label = formatIntradayTime(minutes[index])) => {
    if (!ticks.some(tick => tick.index === index)) ticks.push({ index, label });
  };
  addTick(0);
  const boundaryIndex = minutes.findIndex(value => value === 11 * 60 + 30 || value === 13 * 60);
  minutes.forEach((minute, index) => {
    if (minute === 11 * 60 + 30 || minute === 13 * 60) {
      if (index === boundaryIndex) addTick(index, '11:30/13:00');
      return;
    }
    if (minute % 30 === 0 && !isLunchBreakMinute(minute)) addTick(index);
  });
  addTick(points.length - 1);
  return ticks.sort((left, right) => left.index - right.index);
};

const trendClass = (value) => {
  const number = Number(value);
  if (!Number.isFinite(number) || number === 0) return 'text-slate-700 dark:text-slate-300';
  return number > 0 ? 'text-red-500 font-semibold' : 'text-green-500 font-semibold';
};

const TrendValue = ({ value, digits = 2, percent = false, rawPercent = false }) => (
  <span className={trendClass(value)}>
    {percent ? (rawPercent ? formatRawPercent(value) : formatPercent(value)) : formatSignedNumber(value, digits)}
  </span>
);

const Section = ({ title, icon, children, empty = false }) => {
  const iconNode = icon ? React.createElement(icon, { size: 18, className: 'text-blue-500' }) : null;
  return (
    <section className="rounded-[1rem] border border-slate-200/70 bg-white p-4 shadow-apple-sm dark:border-slate-700/60 dark:bg-slate-900 sm:p-5">
      <div className="mb-4 flex items-center gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
        {iconNode}
        <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">{title}</h3>
      </div>
      {empty ? <div className="rounded-[0.75rem] bg-slate-50 px-4 py-6 text-center text-sm text-slate-400 dark:bg-slate-950/60">暂无数据</div> : children}
    </section>
  );
};

const DataTable = ({ columns, rows, rowKey }) => (
  <div className="w-full overflow-x-auto rounded-[0.75rem] border border-slate-200/70 dark:border-slate-700/60">
    <table className="w-full min-w-max text-sm">
      <thead className="bg-blue-50/80 dark:bg-blue-950/30">
        <tr>{columns.map(column => <th key={column.key} className="whitespace-nowrap px-3 py-2 text-left text-xs font-bold text-blue-700 dark:text-blue-300">{column.label}</th>)}</tr>
      </thead>
      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
        {rows.map((row, index) => <tr key={rowKey ? rowKey(row, index) : index} className="hover:bg-blue-50/30 dark:hover:bg-blue-950/20">{columns.map(column => <td key={column.key} className="whitespace-nowrap px-3 py-2 text-slate-700 dark:text-slate-300">{column.render ? column.render(row) : row[column.key] ?? '—'}</td>)}</tr>)}
      </tbody>
    </table>
  </div>
);

const CollapsibleDataTable = ({ label, columns, rows, rowKey, buttonClassName = 'self-end' }) => {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col items-stretch gap-2">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(value => !value)}
        className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 transition-colors hover:border-blue-300 hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-300 dark:hover:bg-blue-900/50 ${buttonClassName}`}
      >
        {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        {open ? `收起${label}` : `展开${label}`}
        <span className="font-normal text-blue-500">（{rows.length}条）</span>
      </button>
      {open && <DataTable columns={columns} rows={rows} rowKey={rowKey} />}
    </div>
  );
};

const LineChart = ({ points, color = '#4f7cff', valueDigits = 2, zoom = 1 }) => {
  const [activeIndex, setActiveIndex] = useState(null);
  const [tooltipPosition, setTooltipPosition] = useState(null);
  const chartPoints = points.filter(point => Number.isFinite(Number(point.value ?? point.price)));
  const values = chartPoints.map(point => Number(point.value ?? point.price));
  const baseWidth = 820;
  const [containerRef, viewportWidth] = useResponsiveChartWidth(baseWidth);
  if (values.length < 2) return null;
  const width = Math.round(viewportWidth * zoom);
  const height = 300;
  const pad = { top: 20, right: 18, bottom: 28, left: 78 };
  const intradayMinutes = chartPoints.map(point => timeToMinutes(point.label || point.time));
  const tradingAxisMinutes = intradayMinutes.map(toTradingAxisMinutes);
  const hasIntradayAxis = tradingAxisMinutes.every(value => value !== null) && tradingAxisMinutes.length > 1;
  const intradayStart = hasIntradayAxis ? tradingAxisMinutes[0] : 0;
  const intradayRange = hasIntradayAxis ? Math.max(1, tradingAxisMinutes.at(-1) - intradayStart) : 1;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || Math.max(Math.abs(max) * 0.01, 1);
  const x = index => {
    const ratio = hasIntradayAxis
      ? (tradingAxisMinutes[index] - intradayStart) / intradayRange
      : index / (values.length - 1);
    return pad.left + ratio * (width - pad.left - pad.right);
  };
  const y = value => pad.top + ((max - value) / range) * (height - pad.top - pad.bottom);
  const polyline = values.map((value, index) => `${x(index)},${y(value)}`).join(' ');
  const activePoint = activeIndex === null ? null : chartPoints[activeIndex];
  const activeValue = activePoint ? Number(activePoint.value ?? activePoint.price) : null;
  const activeX = activeIndex === null ? null : x(activeIndex);
  const activeLabel = activePoint?.label || activePoint?.time || '当前点';
  const activeLabelName = activePoint?.time ? '时间' : '区间';
  return (
    <div ref={containerRef} className="relative overflow-x-auto rounded-[0.75rem] border border-slate-200/70 bg-slate-50/70 p-2 dark:border-slate-700/60 dark:bg-slate-950/50">
      <svg
        data-testid="evidence-line-chart"
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="xMidYMid meet"
        className="h-[300px] max-w-none cursor-crosshair"
        style={{ width: `${width}px`, height: `${height}px`, aspectRatio: `${width} / ${height}` }}
        role="img"
        aria-label="数据折线图"
        onMouseMove={event => { setActiveIndex(getChartIndex(event, width, pad, chartPoints.length)); setTooltipPosition(getPointerTooltipPosition(event)); }}
        onMouseLeave={() => { setActiveIndex(null); setTooltipPosition(null); }}
      >
        {[0, 1, 2, 3].map(index => {
          const value = max - (range / 3) * index;
          const yPos = y(value);
          return <g key={index}><line x1={pad.left} x2={width - pad.right} y1={yPos} y2={yPos} stroke="#dbe4f0" strokeDasharray="4 4" /><text x={pad.left - 8} y={yPos + 4} textAnchor="end" fontSize="11" fill="#64748b">{formatNumber(value, valueDigits)}</text></g>;
        })}
        <polyline fill="none" stroke={color} strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" points={polyline} />
        <circle cx={x(values.length - 1)} cy={y(values[values.length - 1])} r="4" fill={color} />
        {getIntradayTicks(chartPoints).map(tick => <g key={`intraday-tick-${tick.label}-${tick.index}`} data-testid="market-detail-intraday-x-tick"><line x1={x(tick.index)} x2={x(tick.index)} y1={height - pad.bottom} y2={height - pad.bottom + 5} stroke="#94a3b8" /><text x={x(tick.index)} y={height - 8} textAnchor="middle" fontSize="10" fill="#64748b">{tick.label}</text></g>)}
        {activePoint && activeX !== null && (
          <g pointerEvents="none">
            <line x1={activeX} x2={activeX} y1={pad.top} y2={height - pad.bottom} stroke="#64748b" strokeWidth="1" strokeDasharray="4 4" />
            <circle cx={activeX} cy={y(activeValue)} r="5" fill={color} stroke="#fff" strokeWidth="2" />
          </g>
        )}
      </svg>
      {activePoint && tooltipPosition && <div role="tooltip" style={tooltipPosition} className="pointer-events-none absolute z-10 whitespace-nowrap rounded-lg bg-slate-950 px-3 py-2 text-xs leading-5 text-white shadow-xl"><div>{activeLabelName}：{activeLabel}</div><strong>{activePoint.time ? '价格' : '数值'}：{formatNumber(activeValue, valueDigits)}</strong></div>}
    </div>
  );
};

const CandleChart = ({ rows, zoom = 1 }) => {
  const [activeIndex, setActiveIndex] = useState(null);
  const [tooltipPosition, setTooltipPosition] = useState(null);
  const baseWidth = 820;
  const [containerRef, viewportWidth] = useResponsiveChartWidth(baseWidth);
  if (!rows || rows.length === 0) return null;
  const chartRows = appendMovingAverages(rows);
  const height = 360;
  const pad = { top: 20, right: 18, bottom: 34, left: 78 };
  const densityWidth = Math.ceil(pad.left + pad.right + chartRows.length * 8);
  const width = Math.round(Math.max(viewportWidth, densityWidth) * zoom);
  const prices = chartRows.flatMap(row => [row.high, row.low, ...MOVING_AVERAGES.map(item => row[item.key])]).filter(Number.isFinite);
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const range = max - min || Math.max(Math.abs(max) * 0.01, 1);
  const x = index => pad.left + (index + 0.5) * ((width - pad.left - pad.right) / chartRows.length);
  const y = value => pad.top + ((max - value) / range) * (height - pad.top - pad.bottom);
  const candleWidth = Math.max(2, Math.min(12, ((width - pad.left - pad.right) / chartRows.length) * 0.58));
  const activeRow = activeIndex === null ? null : chartRows[activeIndex];
  const activeX = activeIndex === null ? null : x(activeIndex);
  const latestMovingAverages = MOVING_AVERAGES.map(item => ({ ...item, value: [...chartRows].reverse().find(row => Number.isFinite(Number(row[item.key])))?.[item.key] }));
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-semibold text-slate-600 dark:text-slate-300" aria-label="K线均线图例">
        {latestMovingAverages.map(item => <span key={item.key} className="inline-flex items-center gap-1.5"><i className="h-0.5 w-4 rounded-full" style={{ backgroundColor: item.color }} />{item.label} {Number.isFinite(Number(item.value)) ? formatNumber(item.value, 3) : '样本不足'}</span>)}
      </div>
      <div ref={containerRef} className="relative overflow-x-auto rounded-[0.75rem] border border-slate-200/70 bg-slate-50/70 p-2 dark:border-slate-700/60 dark:bg-slate-950/50">
      <svg
        data-testid="evidence-candle-chart"
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="xMidYMid meet"
        className="h-[360px] max-w-none cursor-crosshair"
        style={{ width: `${width}px`, height: `${height}px`, aspectRatio: `${width} / ${height}` }}
        role="img"
        aria-label="K线图"
        onMouseMove={event => { setActiveIndex(getChartIndex(event, width, pad, chartRows.length)); setTooltipPosition(getPointerTooltipPosition(event)); }}
        onMouseLeave={() => { setActiveIndex(null); setTooltipPosition(null); }}
      >
        {[0, 1, 2, 3].map(index => {
          const value = max - (range / 3) * index;
          const yPos = y(value);
          return <g key={index}><line x1={pad.left} x2={width - pad.right} y1={yPos} y2={yPos} stroke="#dbe4f0" strokeDasharray="4 4" /><text x={pad.left - 8} y={yPos + 4} textAnchor="end" fontSize="11" fill="#64748b">{formatNumber(value)}</text></g>;
        })}
        {chartRows.map((row, index) => {
          const rising = row.close >= row.open;
          const color = rising ? '#e05252' : '#34a853';
          const top = y(Math.max(row.open, row.close));
          const bottom = y(Math.min(row.open, row.close));
          return <g key={`${row.date}-${index}`}><line x1={x(index)} x2={x(index)} y1={y(row.high)} y2={y(row.low)} stroke={color} strokeWidth="1.5" /><rect x={x(index) - candleWidth / 2} y={top} width={candleWidth} height={Math.max(2, bottom - top)} fill={color} rx="1" /></g>;
        })}
        {MOVING_AVERAGES.map(item => {
          const points = chartRows.map((row, index) => ({ index, value: Number(row[item.key]) })).filter(point => Number.isFinite(point.value));
          return points.length > 1 ? <polyline key={item.key} data-testid={`evidence-kline-ma-${item.period}`} fill="none" stroke={item.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" points={points.map(point => `${x(point.index)},${y(point.value)}`).join(' ')} /> : null;
        })}
        <text x={pad.left} y={height - 8} fontSize="11" fill="#64748b">{chartRows[0].date}</text>
        <text x={width - pad.right} y={height - 8} textAnchor="end" fontSize="11" fill="#64748b">{chartRows[chartRows.length - 1].date}</text>
        {activeRow && activeX !== null && (
          <g pointerEvents="none">
            <line x1={activeX} x2={activeX} y1={pad.top} y2={height - pad.bottom} stroke="#64748b" strokeWidth="1" strokeDasharray="4 4" />
            <circle cx={activeX} cy={y(activeRow.close)} r="5" fill={activeRow.close >= activeRow.open ? '#e05252' : '#34a853'} stroke="#fff" strokeWidth="2" />
          </g>
        )}
      </svg>
      {activeRow && tooltipPosition && <div role="tooltip" style={tooltipPosition} className="pointer-events-none absolute z-10 whitespace-nowrap rounded-lg bg-slate-950 px-3 py-2 text-xs leading-5 text-white shadow-xl"><strong>日期：{activeRow.date}</strong><div className="grid grid-cols-2 gap-x-4"><span>开盘：{formatNumber(activeRow.open, 3)}</span><span>最高：{formatNumber(activeRow.high, 3)}</span><span>最低：{formatNumber(activeRow.low, 3)}</span><span>收盘：{formatNumber(activeRow.close, 3)}</span></div><div>成交量：{formatNumber(activeRow.volume, 2)}</div><div>{MOVING_AVERAGES.map(item => `${item.label} ${Number.isFinite(Number(activeRow[item.key])) ? formatNumber(activeRow[item.key], 3) : '—'}`).join(' · ')}</div></div>}
      </div>
    </div>
  );
};

const groupKlineRows = (rows) => Array.from(rows.reduce((groups, row) => {
  const key = row.code || 'unknown';
  if (!groups.has(key)) groups.set(key, { code: key, name: row.name || key, rows: [] });
  groups.get(key).rows.push(row);
  return groups;
}, new Map()).values());

const toTurnoverPoints = (turnover) => {
  if (Array.isArray(turnover.turnoverSeries) && turnover.turnoverSeries.length > 1) {
    return turnover.turnoverSeries.map((item, index) => ({ label: item.date || `第${index + 1}日`, value: Number(item.value ?? item.turnoverYi) }));
  }
  const previous20 = Array.isArray(turnover.prior20TurnoverYi) ? turnover.prior20TurnoverYi : [];
  const previous5 = Array.isArray(turnover.prior5TurnoverYi) ? turnover.prior5TurnoverYi : [];
  const values = previous20.length > 0 ? previous20 : previous5;
  return values.slice().reverse().map((value, index) => ({ label: `前${values.length - index}日`, value: Number(value) })).concat(
    turnover.todayTurnoverYi !== undefined ? [{ label: '当日', value: Number(turnover.todayTurnoverYi) }] : [],
  ).filter(point => Number.isFinite(point.value));
};

const renderMissing = (message = '暂无数据') => <div className="rounded-[0.75rem] bg-slate-50 px-4 py-6 text-center text-sm text-slate-400 dark:bg-slate-950/60">{message}</div>;

const EvidenceOverview = ({ records = [], selectedCode = '' }) => {
  const data = useMemo(() => buildMarketDetailData(records), [records]);
  const matchesSelectedAsset = item => !selectedCode || String(item?.code || item?.marketCode || item?.id) === String(selectedCode);
  const selectedIndices = data.indices.filter(matchesSelectedAsset);
  const selectedIntraday = data.intraday.filter(matchesSelectedAsset);
  const turnoverPoints = toTurnoverPoints(data.turnover);
  const turnoverRows = turnoverPoints.map(point => ({ period: point.label, value: point.value }));
  const hasMainFundFlowRecord = records.some(record => ['quant-main-fund-flow', 'archive-main-fund-flow', 'worker-main-fund-flow'].includes(record?.kind));
  const mainFundFlowRows = [
    ['mainInflow', '主力流入金额', 'inflow'],
    ['mainOutflow', '主力流出金额', 'outflow'],
    ['mainNetInflow', '主力净流入金额', 'net'],
    ['superLargeInflow', '超大单流入金额', 'inflow'],
    ['superLargeOutflow', '超大单流出金额', 'outflow'],
    ['superLargeNetInflow', '超大单净流入金额', 'net'],
    ['mainNetDirection', '主力净流向方向', 'direction'],
    ['superLargeNetDirection', '超大单净流向方向', 'direction'],
  ].filter(([key]) => hasMainFundFlowRecord || Object.prototype.hasOwnProperty.call(data.mainFundFlow.fields, key)).map(([key, label, flowType]) => ({
    key,
    label,
    value: data.mainFundFlow.fields[key],
    flowType,
  }));
  const macroFields = {
    cpiYoY: 'CPI同比（%）',
    pmi: '制造业PMI',
    m2BalanceWanYi: 'M2余额（万亿元）',
    m2YoY: 'M2同比（%）',
    socialFinancingStockWanYi: '社融存量（万亿元）',
    socialFinancingStockYoY: '社融存量同比（%）',
    socialFinancingIncrementWanYi: '社融增量（万亿元）',
    lpr1Y: '1年期LPR（%）',
    lpr5Y: '5年期以上LPR（%）',
  };
  const hasMacroRecord = records.some(record => ['quant-macro', 'archive-macro', 'worker-macro'].includes(record?.kind));
  const macroRows = hasMacroRecord ? Object.entries(macroFields).map(([key, label]) => ({
    key,
    label,
    value: data.macro[key] ?? null,
    date: data.macro[`${key}ReportDate`] || data.macro.pbcReportDate || data.macro.lprReportDate || null,
  })) : [];
  const missingMacroRows = macroRows.filter(row => row.value === null);
  const sectorRows = [
    ...data.sectorFlow.topInflow.map(row => ({ direction: '净流入', ...row })),
    ...data.sectorFlow.topOutflow.map(row => ({ direction: '净流出', ...row })),
  ];
  const klineGroups = ['day', 'week', 'month'].flatMap(period => groupKlineRows(data.kline[period] || []).filter(matchesSelectedAsset));
  const hasBreadth = ['upCount', 'downCount', 'flatCount', 'limitUpCount', 'limitDownCount'].some(key => data.breadth[key] !== undefined);
  const hasActualData = selectedIndices.length > 0 || selectedIntraday.length > 0 || klineGroups.length > 0
    || turnoverRows.length > 0 || mainFundFlowRows.length > 0 || sectorRows.length > 0 || macroRows.length > 0 || hasBreadth;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-4 rounded-[1rem] border border-blue-200/70 bg-blue-50/70 px-4 py-3 dark:border-blue-800/50 dark:bg-blue-950/30 sm:px-5">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[0.75rem] bg-white/80 text-blue-500 dark:bg-blue-900/50 dark:text-blue-300"><Clock3 size={18} /></div>
          <div className="min-w-0">
            <div className="text-xs font-semibold text-blue-700 dark:text-blue-300">数据抓取时间</div>
            <div className="mt-1 truncate font-mono text-sm font-bold text-slate-900 dark:text-slate-100">{formatDateTime(data.capturedAt || data.asOf)}</div>
          </div>
        </div>
        <CheckCircle2 size={18} className="shrink-0 text-blue-500/70 dark:text-blue-300/70" aria-hidden="true" />
      </div>

      {selectedIndices.length > 0 && <Section title="大盘指数" icon={Activity}>
        <DataTable columns={[
          { key: 'name', label: '指数' },
          { key: 'price', label: '现价', render: row => formatNumber(row.price, 3) },
          { key: 'change', label: '涨跌', render: row => <TrendValue value={row.change} digits={3} /> },
          { key: 'percent', label: '涨跌幅', render: row => <TrendValue value={row.percent} percent /> },
          { key: 'previousClose', label: '昨收', render: row => formatNumber(row.previousClose, 3) },
          { key: 'open', label: '开盘', render: row => formatNumber(row.open, 3) },
          { key: 'high', label: '最高', render: row => formatNumber(row.high, 3) },
          { key: 'low', label: '最低', render: row => formatNumber(row.low, 3) },
          { key: 'amountWan', label: '成交额（万）', render: row => formatNumber(row.amountWan, 2) },
        ]} rows={selectedIndices} rowKey={row => row.code} />
      </Section>}

      {selectedIntraday.length > 0 && <Section title="分时走势" icon={TrendingUp}>
        <div className="space-y-5">{selectedIntraday.map(series => <div key={series.code || series.name} className="space-y-3"><h4 className="text-sm font-bold text-slate-800 dark:text-slate-100">{series.name}</h4><LineChart points={series.points} color="#4f7cff" /><CollapsibleDataTable label={`${series.name}分时时间价格`} columns={[{ key: 'time', label: '时间' }, { key: 'price', label: '价格', render: row => formatNumber(row.price, 3) }]} rows={series.points} rowKey={row => row.time} /></div>)}</div>
      </Section>}

      {['day', 'week', 'month'].map((period) => {
        const title = { day: '日K线', week: '周K线', month: '月K线' }[period];
        const groups = groupKlineRows(data.kline[period] || []).filter(matchesSelectedAsset);
        return groups.length > 0 ? <Section key={period} title={title} icon={CandlestickChart}><div className="space-y-5">{groups.map(group => <div key={group.code} className="space-y-3"><h4 className="text-sm font-bold text-slate-800 dark:text-slate-100">{group.name}</h4><CandleChart rows={group.rows} /><CollapsibleDataTable label={`${group.name}${title}数据`} columns={[{ key: 'date', label: '日期' }, { key: 'open', label: '开盘', render: row => formatNumber(row.open, 3) }, { key: 'close', label: '收盘', render: row => formatNumber(row.close, 3) }, { key: 'high', label: '最高', render: row => formatNumber(row.high, 3) }, { key: 'low', label: '最低', render: row => formatNumber(row.low, 3) }, { key: 'volume', label: '成交量', render: row => formatNumber(row.volume, 2) }]} rows={group.rows} rowKey={row => row.date} /></div>)}</div></Section> : null;
      })}

      {turnoverRows.length > 0 && <Section title="成交额与VR" icon={BarChart3}>
        <div className="space-y-4">
          {turnoverPoints.length >= 2 && <LineChart points={turnoverPoints} color="#8b5cf6" valueDigits={2} />}
          <div className="grid gap-3 sm:grid-cols-4"><div className="rounded-[0.75rem] bg-blue-50 p-3 dark:bg-blue-950/30"><div className="text-xs text-slate-500">当日成交额（亿元）</div><strong className="mt-1 block text-lg text-slate-900 dark:text-slate-100">{formatNumber(data.turnover.todayTurnoverYi)}</strong></div><div className="rounded-[0.75rem] bg-slate-50 p-3 dark:bg-slate-950/60"><div className="text-xs text-slate-500">近5日均额（亿元）</div><strong className="mt-1 block text-lg text-slate-900 dark:text-slate-100">{formatNumber(data.turnover.average5TurnoverYi ?? data.turnover.fiveDayAverageTurnoverYi)}</strong></div><div className="rounded-[0.75rem] bg-slate-50 p-3 dark:bg-slate-950/60"><div className="text-xs text-slate-500">近20日均额（亿元）</div><strong className="mt-1 block text-lg text-slate-900 dark:text-slate-100">{formatNumber(data.turnover.average20TurnoverYi)}</strong></div><div className="rounded-[0.75rem] bg-purple-50 p-3 dark:bg-purple-950/30"><div className="text-xs text-slate-500">VR</div><strong className="mt-1 block text-lg text-slate-900 dark:text-slate-100">{formatNumber(data.turnover.vr, 4)}</strong></div></div>
          {turnoverRows.length > 0 && <DataTable columns={[{ key: 'period', label: '时间范围' }, { key: 'value', label: '成交额（亿元）', render: row => formatNumber(row.value) }]} rows={turnoverRows} />}
          {data.turnover.reason && <div className="text-sm text-amber-600">{data.turnover.reason}</div>}
        </div>
      </Section>}

      {mainFundFlowRows.length > 0 && <Section title={MAIN_FUND_FLOW_LABEL} icon={TrendingUp}><p className="mb-3 text-xs text-slate-500">展示东方财富原始金额；单位待核验；旧归档缺少 f135 时显示 MISSING，缺失不视为 0。</p><DataTable columns={[{ key: 'label', label: '指标' }, { key: 'value', label: '数值/方向', render: row => row.flowType === 'direction' ? <MainFundFlowDirection value={row.value} /> : <MainFundFlowValue value={row.value} flowType={row.flowType} /> }]} rows={mainFundFlowRows} rowKey={row => row.key} /></Section>}

      {sectorRows.length > 0 && <Section title="行业资金流" icon={TrendingDown}><DataTable columns={[{ key: 'direction', label: '方向' }, { key: 'name', label: '行业' }, { key: 'mainNetInflowYi', label: '主力净流入（亿元）', render: row => <TrendValue value={row.mainNetInflowYi} digits={4} /> }, { key: 'mainNetInflowPct', label: '净流入占比', render: row => <TrendValue value={row.mainNetInflowPct} percent rawPercent /> }, { key: 'changePct', label: '行业涨跌幅', render: row => <TrendValue value={row.changePct} percent rawPercent /> }, { key: 'leaderName', label: '领涨股' }, { key: 'leaderCode', label: '领涨股代码' }]} rows={sectorRows} rowKey={(row, index) => `${row.direction}-${row.code || index}`} /></Section>}

      {macroRows.length > 0 && <Section title="宏观数据" icon={BarChart3}>
        <DataTable columns={[{ key: 'label', label: '指标' }, { key: 'value', label: '数值', render: row => formatNumber(row.value, 4) }, { key: 'date', label: '统计日期', render: row => row.date || '—' }]} rows={macroRows} rowKey={row => row.key} />
        {missingMacroRows.length > 0 && <div className="mt-3 text-sm text-amber-600">缺失数据：{missingMacroRows.map(row => row.label).join('、')}。缺失值不使用其他数据替代。</div>}
      </Section>}

      {hasBreadth && <Section title="涨跌家数与市场宽度" icon={Activity}>
        <div data-testid="breadth-metrics" className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          <div className="rounded-[0.75rem] bg-red-50 p-4 dark:bg-red-950/20"><div className="text-xs text-slate-500">上涨家数</div><strong className="mt-1 block text-xl text-red-600">{formatNumber(data.breadth.upCount, 0)}</strong></div>
          <div className="rounded-[0.75rem] bg-green-50 p-4 dark:bg-green-950/20"><div className="text-xs text-slate-500">下跌家数</div><strong className="mt-1 block text-xl text-green-600">{formatNumber(data.breadth.downCount, 0)}</strong></div>
          <div className="rounded-[0.75rem] bg-slate-50 p-4 dark:bg-slate-950/60"><div className="text-xs text-slate-500">平盘家数</div><strong className="mt-1 block text-xl text-slate-900 dark:text-slate-100">{formatNumber(data.breadth.flatCount, 0)}</strong></div>
          <div className="rounded-[0.75rem] bg-red-50 p-4 dark:bg-red-950/20"><div className="text-xs text-slate-500">涨停家数</div><strong className="mt-1 block text-xl text-red-600">{formatNumber(data.breadth.limitUpCount, 0)}</strong></div>
          <div className="rounded-[0.75rem] bg-green-50 p-4 dark:bg-green-950/20"><div className="text-xs text-slate-500">跌停家数</div><strong className="mt-1 block text-xl text-green-600">{formatNumber(data.breadth.limitDownCount, 0)}</strong></div>
          <div className="rounded-[0.75rem] bg-slate-50 p-4 dark:bg-slate-950/60"><div className="text-xs text-slate-500">市场总家数</div><strong className="mt-1 block text-xl text-slate-900 dark:text-slate-100">{formatNumber(data.breadth.totalCount, 0)}</strong></div>
        </div>
        <div data-testid="breadth-summary" className="mt-3 rounded-[0.875rem] bg-indigo-50 p-4 dark:bg-indigo-950/30"><div className="text-xs text-slate-500">市场宽度</div><strong className="mt-1 block text-xl text-slate-900 dark:text-slate-100">{data.breadth.breadthStatus || '—'}</strong><span className="mt-1 block text-xs text-slate-500">涨跌比 {formatPercent(data.breadth.breadthRatio)} · 上涨占比 {formatPercent(data.breadth.upRatio)} · 下跌占比 {formatPercent(data.breadth.downRatio)}</span></div>
        {(data.breadth.observedAt || data.breadth.breadthScope) && <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 rounded-[0.75rem] bg-slate-50 px-4 py-3 text-xs text-slate-500 dark:bg-slate-950/60 dark:text-slate-400">
          {data.breadth.observedAt && <span>统计时间：{formatDateTime(data.breadth.observedAt)}</span>}
          {data.breadth.breadthScope && <span>统计范围：{data.breadth.breadthScope}</span>}
        </div>}
      </Section>}
      {!hasActualData && renderMissing('该数据域暂无可用实际数据')}
    </div>
  );
};

const MarketEvidenceOverview = ({ records = [] }) => {
  const [selectedAssetCode, setSelectedAssetCode] = useState('');
  const data = useMemo(() => buildMarketDetailData(records), [records]);
  const assetDetails = data.indices.map(asset => ({
    ...asset,
    intraday: data.intraday.filter(series => series.code === asset.code),
    kline: Object.fromEntries(['day', 'week', 'month'].map(period => [
      period,
      groupKlineRows(data.kline[period] || []).filter(group => group.code === asset.code),
    ])),
  }));
  const hasActualData = data.indices.length > 0 || assetDetails.some(asset => (
    asset.intraday.length > 0 || Object.values(asset.kline).some(groups => groups.length > 0)
  ));
  const assetOptions = [{ value: '', label: '全部标的' }, ...assetDetails.map(asset => ({ value: asset.code, label: asset.name }))];
  const visibleAssetDetails = selectedAssetCode
    ? assetDetails.filter(asset => asset.code === selectedAssetCode)
    : assetDetails;

  return (
    <div className="space-y-4" data-testid="market-overview">
      {data.indices.length > 0 && <Section title="大盘指数" icon={Activity}>
        <DataTable columns={[
          { key: 'name', label: '指数' },
          { key: 'price', label: '现价', render: row => formatNumber(row.price, 3) },
          { key: 'change', label: '涨跌', render: row => <TrendValue value={row.change} digits={3} /> },
          { key: 'percent', label: '涨跌幅', render: row => <TrendValue value={row.percent} percent /> },
          { key: 'previousClose', label: '昨收', render: row => formatNumber(row.previousClose, 3) },
          { key: 'open', label: '开盘', render: row => formatNumber(row.open, 3) },
          { key: 'high', label: '最高', render: row => formatNumber(row.high, 3) },
          { key: 'low', label: '最低', render: row => formatNumber(row.low, 3) },
          { key: 'amountWan', label: '成交额（万）', render: row => formatNumber(row.amountWan, 2) },
        ]} rows={data.indices} rowKey={row => row.code} />
      </Section>}

      {assetDetails.length > 0 && <Section title="标的具体数据" icon={FileSearch}>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-[0.875rem] border border-blue-200/70 bg-blue-50/70 px-3 py-2.5 dark:border-blue-800/50 dark:bg-blue-950/30">
          <div><div className="text-xs font-bold text-slate-800 dark:text-slate-100">选择详情标的</div><div className="mt-0.5 text-[11px] text-slate-500">只筛选下方具体数据，不影响上方大盘指数表格</div></div>
          {assetOptions.length > 2 && <div data-testid="market-detail-asset-filter" className="w-full sm:w-[190px]"><AppleSelect id="market-detail-asset-filter-select" value={selectedAssetCode} onChange={setSelectedAssetCode} centerLabel hideChevron className="w-full" triggerClassName="min-h-9 justify-center rounded-xl border border-blue-200 bg-white px-3 text-[13px] font-bold text-slate-800 dark:border-blue-800 dark:bg-slate-900 dark:text-slate-100" options={assetOptions} /></div>}
        </div>
        <div className="grid gap-4">
          {visibleAssetDetails.map(asset => (
            <div key={asset.code || asset.name} data-testid={`market-asset-detail-${asset.code}`} className="rounded-[0.875rem] border border-slate-200/70 bg-slate-50/60 p-3 dark:border-slate-700/60 dark:bg-slate-950/40">
              <h4 className="mb-3 text-sm font-black text-slate-800 dark:text-slate-100">{asset.name}</h4>
              <div data-testid={`market-asset-detail-actions-${asset.code}`} className="space-y-2">
                {asset.intraday.map(series => <CollapsibleDataTable key={`intraday-${series.code || series.name}`} label={`${series.name}分时时间价格`} buttonClassName="w-full justify-start" columns={[{ key: 'time', label: '时间' }, { key: 'price', label: '价格', render: row => formatNumber(row.price, 3) }]} rows={series.points} rowKey={row => row.time} />)}
                {['day', 'week', 'month'].flatMap(period => (asset.kline[period] || []).map(group => {
                  const title = { day: '日K线', week: '周K线', month: '月K线' }[period];
                  return <CollapsibleDataTable key={`${period}-${group.code}`} label={`${group.name}${title}数据`} buttonClassName="w-full justify-start" columns={[{ key: 'date', label: '日期' }, { key: 'open', label: '开盘', render: row => formatNumber(row.open, 3) }, { key: 'close', label: '收盘', render: row => formatNumber(row.close, 3) }, { key: 'high', label: '最高', render: row => formatNumber(row.high, 3) }, { key: 'low', label: '最低', render: row => formatNumber(row.low, 3) }, { key: 'volume', label: '成交量', render: row => formatNumber(row.volume, 2) }]} rows={group.rows} rowKey={row => row.date} />;
                }))}
              </div>
            </div>
          ))}
        </div>
      </Section>}

      {!hasActualData && renderMissing('该数据域暂无可用实际数据')}
    </div>
  );
};

const EvidenceCharts = ({ records = [], zoom = 1, selectedCode = '' }) => {
  const data = useMemo(() => buildMarketDetailData(records), [records]);
  const turnoverPoints = toTurnoverPoints(data.turnover);
  const intradaySeries = data.intraday.filter(series => (!selectedCode || String(series.code) === String(selectedCode)) && Array.isArray(series.points) && series.points.length > 1);
  const klinePeriods = ['day', 'week', 'month'].map(period => ({
    period,
    title: { day: '日 K 线', week: '周 K 线', month: '月 K 线' }[period],
    groups: groupKlineRows(data.kline[period] || []).filter(group => (!selectedCode || String(group.code) === String(selectedCode)) && group.rows.length > 0),
  })).filter(item => item.groups.length > 0);
  const hasCharts = intradaySeries.length > 0 || klinePeriods.length > 0 || turnoverPoints.length > 1;

  if (!hasCharts) {
    return renderMissing('当前数据域没有可绘制的时间序列；详细数值请在“数据概览”中查看。');
  }

  return (
    <div className="space-y-4" data-testid="evidence-charts-only">
      {intradaySeries.length > 0 && (
        <Section title="一分钟分时曲线" icon={TrendingUp}>
          <div className="space-y-5">
            {intradaySeries.map(series => (
              <figure key={series.code || series.name} data-chart-asset={series.code || series.name} className="space-y-3">
                <figcaption className="text-sm font-bold text-slate-800 dark:text-slate-100">{series.name}</figcaption>
                <LineChart points={series.points} color="#4f7cff" zoom={zoom} />
              </figure>
            ))}
          </div>
        </Section>
      )}

      {klinePeriods.map(({ period, title, groups }) => (
        <Section key={period} title={title} icon={CandlestickChart}>
          <div className="space-y-5">
            {groups.map(group => (
              <figure key={group.code} data-chart-asset={group.code} className="space-y-3">
                <figcaption className="text-sm font-bold text-slate-800 dark:text-slate-100">{group.name}</figcaption>
                <CandleChart rows={group.rows} zoom={zoom} />
              </figure>
            ))}
          </div>
        </Section>
      ))}

      {turnoverPoints.length > 1 && (
        <Section title="成交额曲线" icon={BarChart3}>
          <LineChart points={turnoverPoints} color="#8b5cf6" valueDigits={2} zoom={zoom} />
        </Section>
      )}
    </div>
  );
};

const DETAIL_TABS = [
  { id: 'overview', label: '数据概览', icon: FileSearch },
  { id: 'canvas', label: '图表画布', icon: Layers3 },
  { id: 'raw', label: '原始字段', icon: Code2 },
];

export const MarketDataDetail = ({ records = [] }) => {
  const [activeTab, setActiveTab] = useState('overview');
  const [chartZoom, setChartZoom] = useState(1);
  const [chartAssetCode, setChartAssetCode] = useState('');
  const chartData = useMemo(() => buildMarketDetailData(records), [records]);
  const chartAssetOptions = useMemo(() => {
    const assets = new Map();
    chartData.indices.forEach(asset => assets.set(String(asset.code || asset.marketCode || asset.name), asset.name || asset.code));
    chartData.intraday.forEach(series => assets.set(String(series.code || series.name), series.name || series.code));
    ['day', 'week', 'month'].forEach(period => groupKlineRows(chartData.kline[period] || []).forEach(group => assets.set(String(group.code), group.name || group.code)));
    return [...assets].map(([value, label]) => ({ value, label }));
  }, [chartData]);
  const selectedChartAssetCode = chartAssetOptions.some(option => option.value === chartAssetCode) ? chartAssetCode : chartAssetOptions[0]?.value || '';
  const capturedAt = records.find(record => record?.capturedAt || record?.asOf)?.capturedAt
    || records.find(record => record?.capturedAt || record?.asOf)?.asOf
    || null;
  const readyCount = records.filter(record => String(record?.status).toUpperCase() === 'READY').length;
  const issueCount = records.filter(record => String(record?.status).toUpperCase() !== 'READY').length;
  const isMarketRecord = records.some(record => record?.kind === 'archive-market');

  return (
    <div className="overflow-hidden rounded-[1.125rem] border border-slate-200/70 bg-white shadow-sm dark:border-slate-700/60 dark:bg-slate-900">
      <header className="border-b border-slate-200/70 bg-slate-950 px-5 py-5 text-white dark:border-slate-700/60">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-[11px] font-black uppercase tracking-[0.2em] text-blue-300">正式归档证据</p>
            <h2 className="mt-2 text-xl font-black">证据查看器</h2>
            <p className="mt-1 max-w-2xl text-xs leading-5 text-slate-300">将业务值、图形复核和原始字段分层呈现。这里展示的是归档证据，不会把缺失值推断为零。</p>
          </div>
          <dl className="grid grid-cols-3 gap-2 text-center text-xs">
            <div className="rounded-xl bg-white/10 px-3 py-2"><dt className="text-slate-400">记录</dt><dd className="mt-1 font-black text-white">{records.length}</dd></div>
            <div className="rounded-xl bg-white/10 px-3 py-2"><dt className="text-slate-400">可用</dt><dd className="mt-1 font-black text-emerald-300">{readyCount}</dd></div>
            <div className="rounded-xl bg-white/10 px-3 py-2"><dt className="text-slate-400">待复核</dt><dd className="mt-1 font-black text-amber-300">{issueCount}</dd></div>
          </dl>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-slate-300"><Clock3 size={14} /><span>采集时间：{formatDateTime(capturedAt)}</span><span className="text-slate-600">·</span><span>当前内容只读</span></div>
      </header>

      <div role="tablist" aria-label="证据查看方式" className="flex gap-1 border-b border-slate-200/70 bg-slate-50 px-4 pt-3 dark:border-slate-700/60 dark:bg-slate-950/60">
        {DETAIL_TABS.map(tab => {
          const Icon = tab.icon;
          const selected = activeTab === tab.id;
          return <button key={tab.id} type="button" role="tab" aria-selected={selected} onClick={() => setActiveTab(tab.id)} className={`inline-flex min-h-10 items-center gap-2 rounded-t-xl border-b-2 px-4 text-sm font-bold transition-colors ${selected ? 'border-blue-500 bg-white text-blue-600 dark:bg-slate-900 dark:text-blue-300' : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'}`}><Icon size={16} />{tab.label}</button>;
        })}
      </div>

      {activeTab === 'overview' && (
        <section role="tabpanel" aria-label="数据概览" className="space-y-4 bg-slate-100/60 p-5 dark:bg-slate-950/70">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200/70 bg-blue-50 px-4 py-3 text-xs leading-5 text-blue-800 dark:border-blue-800/50 dark:bg-blue-950/30"><span>概览优先回答“采到了什么、值是多少、哪里缺失”。完整图表和缩放工具放在“图表画布”页签中。</span>{!isMarketRecord && chartAssetOptions.length > 1 && <div data-testid="evidence-overview-selected-asset" className="inline-flex items-center gap-2"><span className="font-bold text-slate-500">查看标的</span><AppleSelect id="evidence-overview-asset" value={selectedChartAssetCode} onChange={setChartAssetCode} centerLabel hideChevron className="w-[156px]" triggerClassName="min-h-9 justify-center rounded-xl border border-slate-200 bg-white px-3 text-[13px] font-bold text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100" options={chartAssetOptions} /></div>}</div>
          {isMarketRecord ? <MarketEvidenceOverview records={records} /> : <EvidenceOverview records={records} selectedCode={selectedChartAssetCode} />}
        </section>
      )}

      {activeTab === 'canvas' && (
        <section role="tabpanel" aria-label="图表画布" className="bg-slate-100/60 p-5 dark:bg-slate-950/70">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div><h3 className="text-lg font-black text-slate-950 dark:text-white">图表画布</h3><p className="mt-1 text-xs text-slate-500">这里只显示可视化曲线；详细数值留在“数据概览”，缩放不会修改归档数据。</p></div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              {chartAssetOptions.length > 1 && <div className="mr-2 inline-flex items-center gap-2"><span className="text-xs font-bold text-slate-500">图表标的</span><AppleSelect id="evidence-chart-asset" value={selectedChartAssetCode} onChange={setChartAssetCode} centerLabel hideChevron className="w-[156px]" triggerClassName="min-h-9 justify-center rounded-xl border border-slate-200 bg-white px-3 text-[13px] font-bold dark:border-slate-700 dark:bg-slate-900" options={chartAssetOptions} /></div>}
              <span className="mr-1 text-xs font-bold text-slate-400">{Math.round(chartZoom * 100)}%</span>
              <button type="button" aria-label="缩小图表" onClick={() => setChartZoom(value => Math.max(.8, value - .2))} className="rounded-full border border-slate-200 bg-white p-2 text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"><ZoomOut size={16} /></button>
              <button type="button" aria-label="放大图表" onClick={() => setChartZoom(value => Math.min(2.4, value + .2))} className="rounded-full border border-slate-200 bg-white p-2 text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"><ZoomIn size={16} /></button>
              <button type="button" aria-label="适应图表" onClick={() => setChartZoom(1)} className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"><Maximize2 size={15} />适应</button>
            </div>
          </div>
          <div className="overflow-auto rounded-[1rem] border border-slate-200/70 bg-white p-4 dark:border-slate-700/60 dark:bg-slate-900">
            <EvidenceCharts records={records} zoom={chartZoom} selectedCode={selectedChartAssetCode} />
          </div>
        </section>
      )}

      {activeTab === 'raw' && (
        <section role="tabpanel" aria-label="原始字段" className="space-y-4 bg-slate-100/60 p-5 dark:bg-slate-950/70">
          <div><h3 className="text-lg font-black text-slate-950 dark:text-white">原始字段</h3><p className="mt-1 text-xs text-slate-500">保持采集对象原始层级，供字段级追溯和接口变更排查。</p></div>
          {records.length === 0 ? renderMissing('当前证据没有原始字段') : records.map((record, index) => <details key={record.recordId || `${record.kind}-${index}`} open={index === 0} className="overflow-hidden rounded-xl border border-slate-200/70 bg-white dark:border-slate-700/60 dark:bg-slate-900"><summary className="cursor-pointer px-4 py-3 text-sm font-bold text-slate-800 dark:text-slate-100">{record.kind || '未知数据域'} · {record.recordId || `记录 ${index + 1}`}</summary><pre className="max-h-[34rem] overflow-auto border-t border-slate-200/70 bg-slate-950 p-4 text-xs leading-5 text-slate-200 dark:border-slate-700/60">{JSON.stringify(record, null, 2)}</pre></details>)}
        </section>
      )}
    </div>
  );
};
