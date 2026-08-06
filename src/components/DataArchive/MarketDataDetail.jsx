// 市场数据详情：只展示数据抓取时间和实际市场数据
import React, { useMemo, useState } from 'react';
import { Activity, BarChart3, CandlestickChart, CheckCircle2, ChevronDown, ChevronUp, Clock3, TrendingDown, TrendingUp } from 'lucide-react';
import { buildMarketDetailData } from './marketDetail';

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

const getChartIndex = (event, width, pad, count) => {
  const rect = event.currentTarget.getBoundingClientRect();
  const localX = rect.width > 0
    ? ((event.clientX - rect.left) / rect.width) * width
    : Number(event.nativeEvent?.offsetX ?? pad.left);
  const plotWidth = width - pad.left - pad.right;
  const ratio = (localX - pad.left) / plotWidth;
  return Math.max(0, Math.min(count - 1, Math.round(ratio * (count - 1))));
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
  if (minutes.some(value => value === null)) return [0, points.length - 1].filter((value, index, list) => list.indexOf(value) === index);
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

const CollapsibleDataTable = ({ label, columns, rows, rowKey }) => {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col items-stretch gap-2">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(value => !value)}
        className="inline-flex min-h-9 self-end items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 transition-colors hover:border-blue-300 hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-300 dark:hover:bg-blue-900/50"
      >
        {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        {open ? `收起${label}` : `展开${label}`}
        <span className="font-normal text-blue-500">（{rows.length}条）</span>
      </button>
      {open && <DataTable columns={columns} rows={rows} rowKey={rowKey} />}
    </div>
  );
};

const LineChart = ({ points, color = '#4f7cff', valueDigits = 2 }) => {
  const [activeIndex, setActiveIndex] = useState(null);
  const chartPoints = points.filter(point => Number.isFinite(Number(point.value ?? point.price)));
  const values = chartPoints.map(point => Number(point.value ?? point.price));
  if (values.length < 2) return null;
  const width = 820;
  const height = 230;
  const pad = { top: 20, right: 18, bottom: 28, left: 78 };
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || Math.max(Math.abs(max) * 0.01, 1);
  const x = index => pad.left + (index / (values.length - 1)) * (width - pad.left - pad.right);
  const y = value => pad.top + ((max - value) / range) * (height - pad.top - pad.bottom);
  const polyline = values.map((value, index) => `${x(index)},${y(value)}`).join(' ');
  const activePoint = activeIndex === null ? null : chartPoints[activeIndex];
  const activeValue = activePoint ? Number(activePoint.value ?? activePoint.price) : null;
  const activeX = activeIndex === null ? null : x(activeIndex);
  const tooltipWidth = 172;
  const tooltipX = activeX === null
    ? 0
    : Math.max(pad.left + 4, Math.min(activeX + 10, width - pad.right - tooltipWidth - 4));
  const tooltipY = 14;
  const activeLabel = activePoint?.label || activePoint?.time || '当前点';
  const activeLabelName = activePoint?.time ? '时间' : '区间';
  return (
    <div className="overflow-x-auto rounded-[0.75rem] border border-slate-200/70 bg-slate-50/70 p-2 dark:border-slate-700/60 dark:bg-slate-950/50">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-56 min-w-[680px] w-full cursor-crosshair"
        role="img"
        aria-label="数据折线图"
        onMouseMove={event => setActiveIndex(getChartIndex(event, width, pad, chartPoints.length))}
        onMouseLeave={() => setActiveIndex(null)}
      >
        {[0, 1, 2, 3].map(index => {
          const value = max - (range / 3) * index;
          const yPos = y(value);
          return <g key={index}><line x1={pad.left} x2={width - pad.right} y1={yPos} y2={yPos} stroke="#dbe4f0" strokeDasharray="4 4" /><text x={pad.left - 8} y={yPos + 4} textAnchor="end" fontSize="11" fill="#64748b">{formatNumber(value, valueDigits)}</text></g>;
        })}
        <polyline fill="none" stroke={color} strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" points={polyline} />
        <circle cx={x(values.length - 1)} cy={y(values[values.length - 1])} r="4" fill={color} />
        {getIntradayTickIndices(chartPoints).map(index => <g key={`intraday-tick-${chartPoints[index].label || chartPoints[index].time}-${index}`} data-testid="market-detail-intraday-x-tick"><line x1={x(index)} x2={x(index)} y1={height - pad.bottom} y2={height - pad.bottom + 5} stroke="#94a3b8" /><text x={x(index)} y={height - 8} textAnchor="middle" fontSize="11" fill="#64748b">{chartPoints[index].label || chartPoints[index].time}</text></g>)}
        {activePoint && activeX !== null && (
          <g pointerEvents="none">
            <line x1={activeX} x2={activeX} y1={pad.top} y2={height - pad.bottom} stroke="#64748b" strokeWidth="1" strokeDasharray="4 4" />
            <circle cx={activeX} cy={y(activeValue)} r="5" fill={color} stroke="#fff" strokeWidth="2" />
            <rect x={tooltipX} y={tooltipY} width={tooltipWidth} height="52" rx="8" fill="#fff" fillOpacity="0.96" stroke="#cbd5e1" />
            <text x={tooltipX + 10} y={tooltipY + 20} fontSize="12" fill="#334155">{`${activeLabelName}：${activeLabel}`}</text>
            <text x={tooltipX + 10} y={tooltipY + 39} fontSize="12" fontWeight="600" fill="#0f172a">{`价格：${formatNumber(activeValue, valueDigits)}`}</text>
          </g>
        )}
      </svg>
    </div>
  );
};

const CandleChart = ({ rows }) => {
  const [activeIndex, setActiveIndex] = useState(null);
  if (!rows || rows.length === 0) return null;
  const width = Math.max(820, rows.length * 18);
  const height = 260;
  const pad = { top: 18, right: 18, bottom: 30, left: 78 };
  const prices = rows.flatMap(row => [row.high, row.low]).filter(Number.isFinite);
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const range = max - min || Math.max(Math.abs(max) * 0.01, 1);
  const x = index => pad.left + (index + 0.5) * ((width - pad.left - pad.right) / rows.length);
  const y = value => pad.top + ((max - value) / range) * (height - pad.top - pad.bottom);
  const candleWidth = Math.max(5, Math.min(12, ((width - pad.left - pad.right) / rows.length) * 0.58));
  const activeRow = activeIndex === null ? null : rows[activeIndex];
  const activeX = activeIndex === null ? null : x(activeIndex);
  const tooltipWidth = 202;
  const tooltipHeight = 126;
  const tooltipX = activeX === null
    ? 0
    : Math.max(pad.left + 4, Math.min(activeX + 10, width - pad.right - tooltipWidth - 4));
  const tooltipY = 12;
  return (
    <div className="overflow-x-auto rounded-[0.75rem] border border-slate-200/70 bg-slate-50/70 p-2 dark:border-slate-700/60 dark:bg-slate-950/50">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-64 min-w-[680px] w-full cursor-crosshair"
        role="img"
        aria-label="K线图"
        onMouseMove={event => setActiveIndex(getChartIndex(event, width, pad, rows.length))}
        onMouseLeave={() => setActiveIndex(null)}
      >
        {[0, 1, 2, 3].map(index => {
          const value = max - (range / 3) * index;
          const yPos = y(value);
          return <g key={index}><line x1={pad.left} x2={width - pad.right} y1={yPos} y2={yPos} stroke="#dbe4f0" strokeDasharray="4 4" /><text x={pad.left - 8} y={yPos + 4} textAnchor="end" fontSize="11" fill="#64748b">{formatNumber(value)}</text></g>;
        })}
        {rows.map((row, index) => {
          const rising = row.close >= row.open;
          const color = rising ? '#e05252' : '#34a853';
          const top = y(Math.max(row.open, row.close));
          const bottom = y(Math.min(row.open, row.close));
          return <g key={`${row.date}-${index}`}><line x1={x(index)} x2={x(index)} y1={y(row.high)} y2={y(row.low)} stroke={color} strokeWidth="1.5" /><rect x={x(index) - candleWidth / 2} y={top} width={candleWidth} height={Math.max(2, bottom - top)} fill={color} rx="1" /></g>;
        })}
        <text x={pad.left} y={height - 8} fontSize="11" fill="#64748b">{rows[0].date}</text>
        <text x={width - pad.right} y={height - 8} textAnchor="end" fontSize="11" fill="#64748b">{rows[rows.length - 1].date}</text>
        {activeRow && activeX !== null && (
          <g pointerEvents="none">
            <line x1={activeX} x2={activeX} y1={pad.top} y2={height - pad.bottom} stroke="#64748b" strokeWidth="1" strokeDasharray="4 4" />
            <circle cx={activeX} cy={y(activeRow.close)} r="5" fill={activeRow.close >= activeRow.open ? '#e05252' : '#34a853'} stroke="#fff" strokeWidth="2" />
            <rect x={tooltipX} y={tooltipY} width={tooltipWidth} height={tooltipHeight} rx="8" fill="#fff" fillOpacity="0.96" stroke="#cbd5e1" />
            <text x={tooltipX + 10} y={tooltipY + 20} fontSize="12" fontWeight="600" fill="#0f172a">{`日期：${activeRow.date}`}</text>
            <text x={tooltipX + 10} y={tooltipY + 39} fontSize="12" fill="#334155">{`开盘：${formatNumber(activeRow.open, 3)}`}</text>
            <text x={tooltipX + 10} y={tooltipY + 58} fontSize="12" fill="#334155">{`最高：${formatNumber(activeRow.high, 3)}`}</text>
            <text x={tooltipX + 10} y={tooltipY + 77} fontSize="12" fill="#334155">{`最低：${formatNumber(activeRow.low, 3)}`}</text>
            <text x={tooltipX + 10} y={tooltipY + 96} fontSize="12" fill="#334155">{`收盘：${formatNumber(activeRow.close, 3)}`}</text>
            <text x={tooltipX + 10} y={tooltipY + 115} fontSize="12" fill="#334155">{`成交量：${formatNumber(activeRow.volume, 2)}`}</text>
          </g>
        )}
      </svg>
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

export const MarketDataDetail = ({ records = [] }) => {
  const data = useMemo(() => buildMarketDetailData(records), [records]);
  const turnoverPoints = toTurnoverPoints(data.turnover);
  const turnoverRows = turnoverPoints.map(point => ({ period: point.label, value: point.value }));
  const northboundRows = Object.entries({
    totalCumulativeYi: '北向资金累计额（亿元）',
    shNetFlowYi: '沪股通净流入（亿元）',
    shCumulativeYi: '沪股通累计额（亿元）',
    szNetFlowYi: '深股通净流入（亿元）',
    szCumulativeYi: '深股通累计额（亿元）',
  }).filter(([key]) => data.northbound.fields[key] !== undefined).map(([key, label]) => ({
    key,
    label,
    value: data.northbound.fields[key],
    isFlow: key === 'shNetFlowYi' || key === 'szNetFlowYi',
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
  const klineGroups = ['day', 'week', 'month'].flatMap(period => groupKlineRows(data.kline[period] || []));
  const hasBreadth = ['upCount', 'downCount', 'flatCount', 'limitUpCount', 'limitDownCount'].some(key => data.breadth[key] !== undefined);
  const hasActualData = data.indices.length > 0 || data.intraday.length > 0 || klineGroups.length > 0
    || turnoverRows.length > 0 || northboundRows.length > 0 || sectorRows.length > 0 || macroRows.length > 0 || hasBreadth;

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

      {data.intraday.length > 0 && <Section title="分时走势" icon={TrendingUp}>
        <div className="space-y-5">{data.intraday.map(series => <div key={series.code || series.name} className="space-y-3"><h4 className="text-sm font-bold text-slate-800 dark:text-slate-100">{series.name}</h4><LineChart points={series.points} color="#4f7cff" /><CollapsibleDataTable label={`${series.name}分时时间价格`} columns={[{ key: 'time', label: '时间' }, { key: 'price', label: '价格', render: row => formatNumber(row.price, 3) }]} rows={series.points} rowKey={row => row.time} /></div>)}</div>
      </Section>}

      {['day', 'week', 'month'].map((period) => {
        const title = { day: '日K线', week: '周K线', month: '月K线' }[period];
        const groups = groupKlineRows(data.kline[period] || []);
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

      {northboundRows.length > 0 && <Section title="北向资金" icon={TrendingUp}><DataTable columns={[{ key: 'label', label: '指标' }, { key: 'value', label: '数值', render: row => row.isFlow ? <TrendValue value={row.value} digits={4} /> : formatNumber(row.value, 4) }]} rows={northboundRows} rowKey={row => row.key} /></Section>}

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
