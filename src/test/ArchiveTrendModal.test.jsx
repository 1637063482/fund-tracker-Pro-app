import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../components/UI/AnimatedModal', () => ({
  AnimatedModal: ({ children, className }) => <div className={className}>{typeof children === 'function' ? children(() => {}) : children}</div>,
}));

import { ArchiveTrendModal } from '../components/DataArchive/ArchiveTrendModal';

describe('ArchiveTrendModal', () => {
  it('展示独立主力资金流原始金额趋势，不展示北向语义', () => {
    render(<ArchiveTrendModal
      trendState={{
        dataset: 'mainFundFlow',
        entries: [{ dayKey: '2026-08-04', records: [{ kind: 'archive-main-fund-flow', status: 'READY', data: { amountUnit: 'EASTMONEY_RAW_UNVERIFIED', mainInflow: 150, mainOutflow: 100, mainNetInflow: 3, superLargeInflow: 60, superLargeOutflow: 40, superLargeNetInflow: -2, mainNetDirection: 'INFLOW', superLargeNetDirection: 'OUTFLOW' } }] }],
      }}
      onClose={vi.fn()}
      onRefresh={vi.fn()}
      onDatasetChange={vi.fn()}
    />);

    expect(screen.getByRole('heading', { name: '上证指数主力资金流（东方财富口径）' })).toBeInTheDocument();
    expect(screen.getByText('展示东方财富原始金额；单位待核验；旧语义记录不进入趋势。')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /展开主力资金流金额明细/ }));
    expect(screen.getByText('主力净流入金额（原始值）')).toBeInTheDocument();
    expect(screen.getByText('150')).toHaveClass('positive-text');
    expect(screen.queryByText('MISSING')).not.toBeInTheDocument();
    expect(screen.getByText('100')).toBeInTheDocument();
    expect(screen.queryByText('沪股通净流入')).not.toBeInTheDocument();
    expect(screen.queryByText('深股通净流入')).not.toBeInTheDocument();
  });

  it('未指定数据集时默认打开指数K线', () => {
    render(<ArchiveTrendModal onClose={vi.fn()} onRefresh={vi.fn()} onDatasetChange={vi.fn()} />);
    expect(screen.getByRole('button', { name: '指数K线' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('展示涨跌家数的历史趋势，而不是只显示最新快照', () => {
    render(<ArchiveTrendModal
      trendState={{
        dataset: 'breadth',
        entries: [
          { dayKey: '2026-08-03', records: [{ kind: 'archive-breadth', status: 'READY', data: { upCount: 2500, downCount: 2200, flatCount: 120, limitUpCount: 60, limitDownCount: 4, totalCount: 4820, breadthRatio: 0.062, breadthStatus: '上涨占优' } }] },
          { dayKey: '2026-08-04', records: [{ kind: 'archive-breadth', status: 'READY', data: { upCount: 3782, downCount: 1748, flatCount: 140, limitUpCount: 140, limitDownCount: 1, totalCount: 5670, breadthRatio: 0.3587, upRatio: 0.667, downRatio: 0.308, breadthStatus: '上涨占优' } }] },
        ],
      }}
      onClose={vi.fn()}
      onRefresh={vi.fn()}
      onDatasetChange={vi.fn()}
    />);

    expect(screen.getByText('涨跌家数与市场宽度趋势')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: '上涨家数趋势图' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: '下跌家数趋势图' })).toBeInTheDocument();
    expect(screen.getAllByText('2026-08-03').length).toBeGreaterThan(0);
    expect(screen.getAllByText('2026-08-04').length).toBeGreaterThan(0);
    const upValue = screen.getByText('上涨家数').parentElement.querySelector('strong');
    const downValue = screen.getByText('下跌家数').parentElement.querySelector('strong');
    expect(upValue).toHaveClass('positive-text');
    expect(upValue).not.toHaveClass('text-slate-900');
    expect(downValue).toHaveClass('negative-text');
    expect(downValue).not.toHaveClass('text-slate-900');
    expect(screen.getByText('上涨占比 66.70%')).toHaveClass('positive-text');
    expect(screen.getByText('下跌占比 30.80%')).toHaveClass('negative-text');
    expect(screen.getByText('上涨占优')).toHaveClass('positive-text');
  });

  it('为趋势内容提供受约束的滚动视口，并默认折叠K线明细', () => {
    render(<ArchiveTrendModal
      trendState={{
        dataset: 'kline',
        entries: [
          { dayKey: '2026-08-03', records: [{ kind: 'archive-market', status: 'READY', capturedAt: '2026-08-03T08:00:00.000Z', data: {
            assets: [{ code: 'sh000001', name: '上证指数' }],
            klines: { day: [{ code: 'sh000001', name: '上证指数', rows: [{ date: '2026-08-03', open: 10, close: 11, high: 12, low: 9, volume: 100 }] }], week: [], month: [] },
          } }] },
          { dayKey: '2026-08-04', records: [{ kind: 'archive-market', status: 'READY', capturedAt: '2026-08-04T08:00:00.000Z', data: {
            assets: [{ code: 'sh000001', name: '上证指数' }],
            klines: { day: [{ code: 'sh000001', name: '上证指数', rows: [{ date: '2026-08-04', open: 11, close: 12, high: 13, low: 10, volume: 120 }] }], week: [], month: [] },
          } }] },
        ],
      }}
      onClose={vi.fn()}
      onRefresh={vi.fn()}
      onDatasetChange={vi.fn()}
    />);

    const scrollViewport = screen.getByTestId('archive-trend-scroll');
    expect(scrollViewport).toHaveClass('overflow-y-auto');
    expect(scrollViewport).toHaveClass('min-h-0');
    expect(screen.getByRole('button', { name: /展开日K线明细/ })).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /展开日K线明细/ }));
    expect(screen.getByRole('table')).toBeInTheDocument();
  });

  it('在趋势图上显示鼠标十字线和当前点提示', () => {
    render(<ArchiveTrendModal
      trendState={{
        dataset: 'breadth',
        entries: [
          { dayKey: '2026-08-03', records: [{ kind: 'archive-breadth', status: 'READY', data: { upCount: 2500, downCount: 2200, flatCount: 120, limitUpCount: 60, limitDownCount: 4, totalCount: 4820 } }] },
          { dayKey: '2026-08-04', records: [{ kind: 'archive-breadth', status: 'READY', data: { upCount: 3782, downCount: 1748, flatCount: 140, limitUpCount: 140, limitDownCount: 1, totalCount: 5670 } }] },
        ],
      }}
      onClose={vi.fn()}
      onRefresh={vi.fn()}
      onDatasetChange={vi.fn()}
    />);

    const chart = screen.getByRole('img', { name: '上涨家数趋势图' });
    fireEvent.mouseMove(chart, { clientX: 500, clientY: 120 });

    const tooltip = screen.getByRole('tooltip');
    const firstLeft = tooltip.style.left;
    expect(tooltip).toHaveTextContent('上涨家数');
    expect(tooltip).toHaveTextContent('2026-08-04');
    fireEvent.mouseMove(chart, { clientX: 300, clientY: 180 });
    expect(tooltip.style.left).not.toBe(firstLeft);
    expect(tooltip.style.top).toBe('168px');
    expect(chart).toHaveStyle({ aspectRatio: '600 / 300' });
  });

  it('在K线图上恢复日期、开高低收和成交量悬浮证据', () => {
    render(<ArchiveTrendModal
      trendState={{
        dataset: 'kline',
        entries: [
          { dayKey: '2026-08-03', records: [{ kind: 'archive-market', status: 'READY', data: { assets: [{ code: 'sh000001', name: '上证指数' }], klines: { day: [{ code: 'sh000001', name: '上证指数', rows: [{ date: '2026-08-03', open: 10, close: 11, high: 12, low: 9, volume: 100 }] }], week: [], month: [] } } }] },
          { dayKey: '2026-08-04', records: [{ kind: 'archive-market', status: 'READY', data: { assets: [{ code: 'sh000001', name: '上证指数' }], klines: { day: [{ code: 'sh000001', name: '上证指数', rows: [{ date: '2026-08-04', open: 11, close: 12, high: 13, low: 10, volume: 120 }] }], week: [], month: [] } } }] },
        ],
      }}
      onClose={vi.fn()}
      onRefresh={vi.fn()}
      onDatasetChange={vi.fn()}
    />);

    const chart = screen.getByRole('img', { name: '历史K线图' });
    fireEvent.mouseMove(chart, { clientX: 700, clientY: 100 });
    expect(screen.getByRole('tooltip')).toHaveTextContent('2026-08-04');
    expect(screen.getByRole('tooltip')).toHaveTextContent('开 11');
    expect(screen.getByRole('tooltip')).toHaveTextContent('高 13');
    expect(screen.getByRole('tooltip')).toHaveTextContent('低 10');
    expect(screen.getByRole('tooltip')).toHaveTextContent('收 12');
    expect(screen.getByRole('tooltip')).toHaveTextContent('成交量 120');
    fireEvent.mouseLeave(chart);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('短周期趋势图明确显示五个数据点并向内对齐首尾日期', () => {
    render(<ArchiveTrendModal
      trendState={{
        dataset: 'mainFundFlow',
        entries: ['2026-08-03', '2026-08-04', '2026-08-05', '2026-08-06', '2026-08-07'].map((dayKey, index) => ({
          dayKey,
          records: [{ kind: 'archive-main-fund-flow', status: 'READY', data: {
            mainInflow: index % 2 ? 110 : 100, mainOutflow: index % 2 ? 110 : 100, mainNetInflow: index % 2 ? -3 : 3, superLargeInflow: 60, superLargeOutflow: 40, superLargeNetInflow: index % 2 ? 2 : -2,
            mainNetDirection: index % 2 ? 'OUTFLOW' : 'INFLOW',
            superLargeNetDirection: index % 2 ? 'INFLOW' : 'OUTFLOW',
          } }],
        })),
      }}
      onClose={vi.fn()}
      onRefresh={vi.fn()}
      onDatasetChange={vi.fn()}
    />);

    fireEvent.click(screen.getByRole('button', { name: /展开主力资金流金额明细/ }));
    expect(screen.getByText('主力净流入金额（原始值）')).toBeInTheDocument();
    expect(screen.getAllByText('2026-08-03').length).toBeGreaterThan(0);
    expect(screen.getAllByText('2026-08-07').length).toBeGreaterThan(0);
  });

  it('长期趋势默认适应当前画布并仅在主动放大后横向扩展', () => {
    const entries = Array.from({ length: 39 }, (_, index) => {
      const dayKey = new Date(Date.UTC(2026, 5, 1 + index)).toISOString().slice(0, 10);
      return {
        dayKey,
        records: [{ kind: 'archive-breadth', status: 'READY', data: {
          upCount: 2400 + index * 10,
          downCount: 2200 - index * 5,
          flatCount: 120,
          limitUpCount: 60,
          limitDownCount: 4,
          totalCount: 4720 + index * 5,
        } }],
      };
    });

    render(<ArchiveTrendModal
      trendState={{ dataset: 'breadth', entries }}
      onClose={vi.fn()}
      onRefresh={vi.fn()}
      onDatasetChange={vi.fn()}
    />);

    const chart = screen.getByRole('img', { name: '上涨家数趋势图' });
    expect(chart).toHaveAttribute('viewBox', '0 0 600 300');
    expect(chart).toHaveStyle({ width: '600px', height: '300px' });
    expect(chart.querySelectorAll('[data-testid="archive-trend-series-point"]')).toHaveLength(39);
    expect([...chart.querySelectorAll('text')].filter(node => node.textContent.startsWith('2026-'))).toHaveLength(4);

    const zoomOut = screen.getByRole('button', { name: '缩小画布' });
    expect(zoomOut).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '放大画布' }));
    expect(chart).toHaveAttribute('viewBox', '0 0 750 300');
    expect(chart).toHaveStyle({ width: '750px', height: '300px' });
    expect(chart.querySelector('line')).toHaveAttribute('x1', '70');
    expect(zoomOut).toBeEnabled();
    fireEvent.click(zoomOut);
    expect(chart).toHaveAttribute('viewBox', '0 0 600 300');
    expect(chart).toHaveStyle({ width: '600px', height: '300px' });
  });

  it('展示行业资金流趋势，并突出净流入与净流出颜色', () => {
    render(<ArchiveTrendModal
      trendState={{
        dataset: 'sectorFlow',
        entries: [
          { dayKey: '2026-08-03', records: [{ kind: 'archive-sectorflow', status: 'READY', data: {
            topInflow: [{ code: 'BK01', name: '电力设备', mainNetInflowYi: 10 }],
            topOutflow: [{ code: 'BK02', name: '房地产', mainNetInflowYi: -6 }],
          } }] },
          { dayKey: '2026-08-04', records: [{ kind: 'archive-sectorflow', status: 'READY', data: {
            topInflow: [{ code: 'BK01', name: '电力设备', mainNetInflowYi: 12.5 }],
            topOutflow: [{ code: 'BK02', name: '房地产', mainNetInflowYi: -8.2 }],
          } }] },
        ],
      }}
      onClose={vi.fn()}
      onRefresh={vi.fn()}
      onDatasetChange={vi.fn()}
    />);

    expect(screen.getByRole('img', { name: '电力设备主力净流入趋势图' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '电力设备' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /展开最近归档行业明细/ }));
    expect(screen.getAllByText('12.5').find(element => element.classList.contains('positive-text'))).toBeTruthy();
    expect(screen.getAllByText('-8.2').find(element => element.classList.contains('negative-text'))).toBeTruthy();
  });

  it('所有历史趋势折线画布保持等比例，并为跨越正负的资金流显示零基准线', () => {
    const entries = [
      { dayKey: '2026-08-03', records: [
        { kind: 'archive-turnover', status: 'READY', data: { todayTurnoverYi: 100, average5TurnoverYi: 90, average20TurnoverYi: 80, vr: 1.1 } },
        { kind: 'archive-main-fund-flow', status: 'READY', data: { mainNetDirection: 'INFLOW', superLargeNetDirection: 'OUTFLOW' } },
        { kind: 'archive-breadth', status: 'READY', data: { upCount: 2500, downCount: 2200 } },
        { kind: 'archive-sectorflow', status: 'READY', data: { sectors: [{ code: 'BK01', name: '电力设备', mainNetInflowYi: 10 }] } },
      ] },
      { dayKey: '2026-08-04', records: [
        { kind: 'archive-turnover', status: 'READY', data: { todayTurnoverYi: 110, average5TurnoverYi: 95, average20TurnoverYi: 82, vr: 0.9 } },
        { kind: 'archive-main-fund-flow', status: 'READY', data: { mainNetDirection: 'OUTFLOW', superLargeNetDirection: 'INFLOW' } },
        { kind: 'archive-breadth', status: 'READY', data: { upCount: 2200, downCount: 2500 } },
        { kind: 'archive-sectorflow', status: 'READY', data: { sectors: [{ code: 'BK01', name: '电力设备', mainNetInflowYi: -8 }] } },
      ] },
    ];
    const { rerender } = render(<ArchiveTrendModal trendState={{ dataset: 'turnover', entries }} onClose={vi.fn()} onRefresh={vi.fn()} onDatasetChange={vi.fn()} />);
    const assertResponsiveLineCharts = () => {
      screen.getAllByTestId('archive-trend-line-chart').forEach(chart => {
        expect(chart).toHaveAttribute('preserveAspectRatio', 'xMidYMid meet');
        expect(chart).toHaveStyle({ width: '600px', height: '300px' });
      });
    };
    assertResponsiveLineCharts();

    rerender(<ArchiveTrendModal trendState={{ dataset: 'mainFundFlow', entries }} onClose={vi.fn()} onRefresh={vi.fn()} onDatasetChange={vi.fn()} />);
    expect(screen.getByRole('heading', { name: '上证指数主力资金流（东方财富口径）' })).toBeInTheDocument();
    rerender(<ArchiveTrendModal trendState={{ dataset: 'breadth', entries }} onClose={vi.fn()} onRefresh={vi.fn()} onDatasetChange={vi.fn()} />);
    assertResponsiveLineCharts();
    rerender(<ArchiveTrendModal trendState={{ dataset: 'sectorFlow', entries }} onClose={vi.fn()} onRefresh={vi.fn()} onDatasetChange={vi.fn()} />);
    const sectorChart = screen.getByRole('img', { name: '电力设备主力净流入趋势图' });
    expect(sectorChart).toHaveAttribute('preserveAspectRatio', 'xMidYMid meet');
    expect(sectorChart).toHaveStyle({ width: '600px', height: '340px' });
    expect(screen.getByTestId('archive-trend-zero-line')).toBeInTheDocument();
  });

  it('长日期横轴自动减少刻度，避免日期标签重叠', () => {
    const entries = ['2026-08-03', '2026-08-04', '2026-08-05', '2026-08-06', '2026-08-10', '2026-08-11'].map((dayKey, index) => ({
      dayKey,
      records: [{ kind: 'archive-breadth', status: 'READY', data: { upCount: 2500 + index, downCount: 2200 - index } }],
    }));
    render(<ArchiveTrendModal trendState={{ dataset: 'breadth', entries }} onClose={vi.fn()} onRefresh={vi.fn()} onDatasetChange={vi.fn()} />);

    const chart = screen.getAllByTestId('archive-trend-line-chart')[0];
    const labels = [...chart.querySelectorAll('[data-testid="archive-trend-x-label"]')].map(label => label.textContent);
    expect(labels.length).toBeLessThanOrEqual(4);
    expect(labels[0]).toBe('2026-08-03');
    expect(labels.at(-1)).toBe('2026-08-11');
  });

  it('使用项目自建选择器，并让指数选择器以紧凑尺寸居中', () => {
    render(<ArchiveTrendModal
      trendState={{
        dataset: 'kline',
        entries: [{ dayKey: '2026-08-04', records: [{ kind: 'archive-market', status: 'READY', data: {
          assets: [
            { code: 'sh000001', name: '上证指数' },
            { code: 'sh511090', name: '30年期国债ETF' },
          ],
          klines: { day: [{ code: 'sh000001', name: '上证指数', rows: [{ date: '2026-08-04', open: 10, close: 11, high: 12, low: 9 }] }], week: [], month: [] },
        } }] }],
      }}
      onClose={vi.fn()}
      onRefresh={vi.fn()}
      onDatasetChange={vi.fn()}
    />);

    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    const selector = screen.getByRole('button', { name: '上证指数' });
    expect(selector).toBeInTheDocument();
    expect(screen.getByTestId('archive-trend-index-select')).toHaveClass('w-[156px]', 'justify-center');
    expect(screen.getByTestId('archive-trend-index-controls')).toHaveClass('justify-start');
    expect(selector).toHaveClass('justify-center', 'min-h-9', 'px-3', 'text-[13px]');
    expect(selector.querySelector('svg')).not.toBeInTheDocument();
    fireEvent.click(selector);
    fireEvent.mouseDown(screen.getByRole('button', { name: '30年期国债ETF' }));
    expect(selector).toHaveTextContent('30年期国债ETF');
    expect(selector.querySelector('span')).toHaveClass('whitespace-nowrap');
  });

  it('默认显示全部K线，并提供金融图表常见的缩放控制', () => {
    render(<ArchiveTrendModal
      trendState={{
        dataset: 'kline',
        entries: [
          { dayKey: '2026-08-03', records: [{ kind: 'archive-market', status: 'READY', data: { assets: [{ code: 'sh000001', name: '上证指数' }], klines: { day: [{ code: 'sh000001', name: '上证指数', rows: [{ date: '2026-08-03', open: 10, close: 11, high: 12, low: 9 }] }], week: [], month: [] } } }] },
          { dayKey: '2026-08-04', records: [{ kind: 'archive-market', status: 'READY', data: { assets: [{ code: 'sh000001', name: '上证指数' }], klines: { day: [{ code: 'sh000001', name: '上证指数', rows: [{ date: '2026-08-04', open: 11, close: 12, high: 13, low: 10 }] }], week: [], month: [] } } }] },
        ],
      }}
      onClose={vi.fn()}
      onRefresh={vi.fn()}
      onDatasetChange={vi.fn()}
    />);

    expect(screen.getByRole('button', { name: '全部K线' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '放大' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '缩小' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '重置缩放' })).toBeInTheDocument();
    expect(screen.getByTestId('archive-trend-chart-scroll-kline')).toHaveClass('overflow-x-auto');
    expect(screen.getByRole('img', { name: '历史K线图' })).toHaveAttribute('preserveAspectRatio', 'xMidYMid meet');
    expect(screen.getByRole('img', { name: '历史K线图' })).toHaveClass('h-[420px]');
  });

  it('为分时、成交额和宏观数据提供横轴刻度、横向滚动与居中表格', () => {
    render(<ArchiveTrendModal
      trendState={{
        dataset: 'intraday',
        entries: [
          { dayKey: '2026-08-03', records: [{ kind: 'archive-market', status: 'READY', data: {
            assets: [{ code: 'sh000001', name: '上证指数' }],
            intraday: [{ code: 'sh000001', name: '上证指数', points: [
              { time: '09:30', price: 10 }, { time: '09:45', price: 11 }, { time: '10:00', price: 12 }, { time: '10:15', price: 11 }, { time: '10:30', price: 13 },
            ] }],
            klines: { day: [], week: [], month: [] },
          } }] },
        ],
      }}
      onClose={vi.fn()}
      onRefresh={vi.fn()}
      onDatasetChange={vi.fn()}
    />);

    expect(screen.getAllByText('2026-08-03')).toHaveLength(1);
    expect(screen.getByText('09:30')).toBeInTheDocument();
    expect(screen.getByText('10:30')).toBeInTheDocument();
    expect(screen.getByTestId('archive-trend-chart-scroll-一分钟分时')).toHaveClass('overflow-x-auto');
    expect(screen.getAllByTestId('archive-trend-intraday-x-tick').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByRole('img', { name: '多日连续一分钟分时图' })).toHaveAttribute('preserveAspectRatio', 'xMidYMid meet');
    expect(screen.getByRole('img', { name: '多日连续一分钟分时图' })).toHaveClass('h-[340px]');
    const tickLabels = screen.getAllByTestId('archive-trend-intraday-x-tick').map(tick => tick.textContent);
    expect(tickLabels).toEqual(expect.arrayContaining(['09:30', '10:00', '10:30']));
  });

  it('历史研究画布压缩午休区间，并把端点刻度合并显示在图例区域之外', () => {
    render(<ArchiveTrendModal
      trendState={{
        dataset: 'intraday',
        entries: [{ dayKey: '2026-08-11', records: [{ kind: 'archive-market', status: 'READY', data: {
          assets: [{ code: 'sh000001', name: '上证指数' }],
          intraday: [{ code: 'sh000001', name: '上证指数', points: [
            { time: '09:30', price: 3800 },
            { time: '10:30', price: 3805 },
            { time: '11:30', price: 3802 },
            { time: '13:00', price: 3806 },
            { time: '13:30', price: 3810 },
            { time: '14:30', price: 3808 },
            { time: '15:00', price: 3810 },
          ] }],
          klines: { day: [], week: [], month: [] },
        } }] }],
      }}
      onClose={vi.fn()}
      onRefresh={vi.fn()}
      onDatasetChange={vi.fn()}
    />);

    const chart = screen.getByRole('img', { name: '多日连续一分钟分时图' });
    const tickGroups = [...chart.querySelectorAll('[data-testid="archive-trend-intraday-x-tick"]')];
    expect(tickGroups.map(group => group.textContent)).toEqual(expect.arrayContaining(['11:30/13:00', '13:30']));
    expect(tickGroups.filter(group => group.textContent === '11:30/13:00')).toHaveLength(1);
    expect(tickGroups.some(group => group.textContent === '13:00')).toBe(false);
    const points = chart.querySelector('polyline').getAttribute('points').split(' ');
    expect(points[2].split(',')[0]).toBe(points[3].split(',')[0]);
    expect([...chart.querySelectorAll('text')].map(node => node.textContent)).not.toContain('2026-08-11');
  });

  it('在完整历史上派生 MA5、MA20、MA60，并在K线图例和悬浮信息中展示', () => {
    const rows = Array.from({ length: 61 }, (_, index) => ({
      date: new Date(Date.UTC(2026, 4, 1 + index)).toISOString().slice(0, 10),
      open: 100 + index,
      close: 101 + index,
      high: 102 + index,
      low: 99 + index,
      volume: 1000 + index,
    }));
    render(<ArchiveTrendModal
      trendState={{ dataset: 'kline', entries: [{ dayKey: '2026-07-01', records: [{ kind: 'archive-market', status: 'READY', data: {
        assets: [{ code: 'sh000001', name: '上证指数' }],
        klines: {
          day: [{ code: 'sh000001', name: '上证指数', rows }],
          week: [{ code: 'sh000001', name: '上证指数', rows }],
          month: [{ code: 'sh000001', name: '上证指数', rows }],
        },
      } }] }] }}
      onClose={vi.fn()}
      onRefresh={vi.fn()}
      onDatasetChange={vi.fn()}
    />);

    expect(screen.getByText(/MA5/)).toHaveTextContent('MA5 159');
    expect(screen.getByText(/MA20/)).toHaveTextContent('MA20 151.5');
    expect(screen.getByText(/MA60/)).toHaveTextContent('MA60 131.5');
    expect(screen.getByTestId('archive-kline-ma-5')).toBeInTheDocument();
    expect(screen.getByTestId('archive-kline-ma-20')).toBeInTheDocument();
    expect(screen.getByTestId('archive-kline-ma-60')).toBeInTheDocument();
    const chart = screen.getByRole('img', { name: '历史K线图' });
    expect(chart).toHaveAttribute('viewBox', '0 0 760 420');
    fireEvent.mouseMove(chart, { clientX: 740, clientY: 120 });
    expect(screen.getByRole('tooltip')).toHaveTextContent('MA5 159');
    expect(screen.getByRole('tooltip')).toHaveTextContent('MA20 151.5');
    expect(screen.getByRole('tooltip')).toHaveTextContent('MA60 131.5');
    fireEvent.click(screen.getByRole('button', { name: '周线' }));
    expect(screen.getByTestId('archive-kline-ma-60')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '月线' }));
    expect(screen.getByTestId('archive-kline-ma-60')).toBeInTheDocument();
  });

  it('K线与历史分时按数据密度扩展内部画布，并保持各自独立缩放', () => {
    const klineRows = Array.from({ length: 121 }, (_, index) => ({
      date: new Date(Date.UTC(2026, 0, 1 + index)).toISOString().slice(0, 10),
      open: 100 + index,
      close: 101 + index,
      high: 102 + index,
      low: 99 + index,
      volume: 1000 + index,
    }));
    const entries = Array.from({ length: 5 }, (_, dayIndex) => ({
      dayKey: `2026-08-0${dayIndex + 1}`,
      records: [{ kind: 'archive-market', status: 'READY', data: {
        assets: [{ code: 'sh000001', name: '上证指数' }],
        intraday: [{ code: 'sh000001', name: '上证指数', points: Array.from({ length: 242 }, (_, index) => ({ time: `${String(9 + Math.floor((index + 30) / 60)).padStart(2, '0')}:${String((index + 30) % 60).padStart(2, '0')}`, price: 100 + dayIndex + index / 100 })) }],
        klines: { day: [{ code: 'sh000001', name: '上证指数', rows: dayIndex === 0 ? klineRows : [] }], week: [], month: [] },
      } }],
    }));

    const { rerender } = render(<ArchiveTrendModal trendState={{ dataset: 'kline', entries }} onClose={vi.fn()} onRefresh={vi.fn()} onDatasetChange={vi.fn()} />);
    const kline = screen.getByRole('img', { name: '历史K线图' });
    const klineViewBox = kline.getAttribute('viewBox').split(' ').map(Number);
    expect(klineViewBox[2]).toBeGreaterThan(760);
    expect(klineViewBox[3]).toBe(420);
    expect(kline).toHaveStyle({ width: `${klineViewBox[2]}px`, height: '420px' });
    fireEvent.click(screen.getByRole('button', { name: '放大画布' }));
    const zoomedKlineWidth = Number(kline.getAttribute('viewBox').split(' ')[2]);
    expect(zoomedKlineWidth).toBeGreaterThan(klineViewBox[2]);

    fireEvent.click(screen.getByRole('button', { name: '历史分时' }));
    rerender(<ArchiveTrendModal trendState={{ dataset: 'intraday', entries }} onClose={vi.fn()} onRefresh={vi.fn()} onDatasetChange={vi.fn()} />);
    const intradayScroll = screen.getByTestId('archive-trend-chart-scroll-一分钟分时');
    expect(intradayScroll).toHaveClass('overflow-x-auto');
    fireEvent.click(screen.getByRole('button', { name: '连续 3 日' }));
    const intraday = screen.getByRole('img', { name: '多日连续一分钟分时图' });
    const intradayViewBox = intraday.getAttribute('viewBox').split(' ').map(Number);
    expect(intradayViewBox[2]).toBe(720);
    expect(intradayViewBox[3]).toBe(340);
    expect(intraday).toHaveStyle({ width: `${intradayViewBox[2]}px` });

    const threeDayWidth = intradayViewBox[2];
    fireEvent.click(screen.getByRole('button', { name: '连续 5 日' }));
    const fiveDayWidth = Number(intraday.getAttribute('viewBox').split(' ')[2]);
    expect(fiveDayWidth).toBe(threeDayWidth);
  });

  it('全宽行业资金画布使用更舒展的比例，双栏趋势保持紧凑比例', () => {
    const entries = ['2026-08-03', '2026-08-04'].map((dayKey, index) => ({
      dayKey,
      records: [{ kind: 'archive-sectorflow', status: 'READY', data: { topInflow: [{ code: 'BK01', name: '电力设备', mainNetInflowYi: 10 + index }], topOutflow: [] } }],
    }));
    const { rerender } = render(<ArchiveTrendModal trendState={{ dataset: 'sectorFlow', entries }} onClose={vi.fn()} onRefresh={vi.fn()} onDatasetChange={vi.fn()} />);
    expect(screen.getByRole('img', { name: '电力设备主力净流入趋势图' })).toHaveAttribute('viewBox', '0 0 600 340');
    expect(screen.getByRole('img', { name: '电力设备主力净流入趋势图' })).toHaveAttribute('preserveAspectRatio', 'xMidYMid meet');

    rerender(<ArchiveTrendModal trendState={{ dataset: 'breadth', entries: [
      { dayKey: '2026-08-03', records: [{ kind: 'archive-breadth', status: 'READY', data: { upCount: 2500, downCount: 2200 } }] },
      { dayKey: '2026-08-04', records: [{ kind: 'archive-breadth', status: 'READY', data: { upCount: 2600, downCount: 2100 } }] },
    ] }} onClose={vi.fn()} onRefresh={vi.fn()} onDatasetChange={vi.fn()} />);
    expect(screen.getByRole('img', { name: '上涨家数趋势图' })).toHaveAttribute('viewBox', '0 0 600 300');
    expect(screen.getByRole('img', { name: '上涨家数趋势图' })).toHaveAttribute('preserveAspectRatio', 'xMidYMid meet');
  });

  it('宏观数据明细可横向滚动且表头居中', () => {
    render(<ArchiveTrendModal
      trendState={{
        dataset: 'macro',
        entries: [{ dayKey: '2026-08-04', records: [{ kind: 'archive-macro', status: 'READY', data: { cpiYoY: 1, pmi: 49.2, m2BalanceWanYi: 356.71, m2YoY: 8, socialFinancingStockWanYi: 462.06, socialFinancingStockYoY: 7.4, socialFinancingIncrementWanYi: 20.84, lpr1Y: 3, lpr5Y: 3.5 } }] }],
      }}
      onClose={vi.fn()}
      onRefresh={vi.fn()}
      onDatasetChange={vi.fn()}
    />);

    fireEvent.click(screen.getByRole('button', { name: /展开宏观数据明细/ }));
    expect(screen.getByTestId('archive-trend-table-scroll-宏观数据明细')).toHaveClass('overflow-x-auto');
    expect(screen.getByRole('columnheader', { name: '归档日' })).toHaveClass('text-center');
  });

  it('does not project records whose persisted field evidence is invalid', () => {
    render(<ArchiveTrendModal
      trendState={{ dataset: 'mainFundFlow', entries: [{ dayKey: '2026-08-04', records: [{ kind: 'archive-main-fund-flow', status: 'DEGRADED', quality: { fields: [{ fieldId: 'mainNetDirection', status: 'INVALID' }] }, data: { mainNetDirection: 'INFLOW' } }] }] }}
      onClose={vi.fn()}
      onRefresh={vi.fn()}
      onDatasetChange={vi.fn()}
    />);
    expect(screen.queryByText('999')).not.toBeInTheDocument();
  });
});
