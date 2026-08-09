import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../components/UI/AnimatedModal', () => ({
  AnimatedModal: ({ children, className }) => <div className={className}>{typeof children === 'function' ? children(() => {}) : children}</div>,
}));

import { ArchiveTrendModal } from '../components/DataArchive/ArchiveTrendModal';

describe('ArchiveTrendModal', () => {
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
          { dayKey: '2026-08-04', records: [{ kind: 'archive-breadth', status: 'READY', data: { upCount: 3782, downCount: 1748, flatCount: 140, limitUpCount: 140, limitDownCount: 1, totalCount: 5670, breadthRatio: 0.3587, breadthStatus: '上涨占优' } }] },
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
    fireEvent.mouseMove(chart, { clientX: 700, clientY: 120 });

    expect(screen.getByRole('tooltip')).toHaveTextContent('上涨家数');
    expect(screen.getByRole('tooltip')).toHaveTextContent('2026-08-04');
    expect(chart).toHaveStyle({ aspectRatio: '600 / 300' });
  });

  it('短周期趋势图自适应容器宽度，五个交易日无需横向滚动', () => {
    render(<ArchiveTrendModal
      trendState={{
        dataset: 'northbound',
        entries: ['2026-08-03', '2026-08-04', '2026-08-05', '2026-08-06', '2026-08-07'].map((dayKey, index) => ({
          dayKey,
          records: [{ kind: 'archive-northbound', status: 'READY', data: {
            totalCumulativeYi: 3682.4 + index * 300,
            shNetFlowYi: 100,
            szNetFlowYi: 50,
          } }],
        })),
      }}
      onClose={vi.fn()}
      onRefresh={vi.fn()}
      onDatasetChange={vi.fn()}
    />);

    const chart = screen.getByRole('img', { name: '北向资金累计额趋势图' });
    expect(chart).toHaveAttribute('viewBox', '0 0 600 300');
    expect(chart).toHaveStyle({ aspectRatio: '600 / 300' });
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

  it('使用项目自建选择器，并让指数选择器按内容宽度居中', () => {
    render(<ArchiveTrendModal
      trendState={{
        dataset: 'kline',
        entries: [{ dayKey: '2026-08-04', records: [{ kind: 'archive-market', status: 'READY', data: {
          assets: [
            { code: 'sh000001', name: '上证指数' },
            { code: 'sh511260', name: '30年期国债ETF' },
          ],
          klines: { day: [{ code: 'sh000001', name: '上证指数', rows: [{ date: '2026-08-04', open: 10, close: 11, high: 12, low: 9 }] }], week: [], month: [] },
        } }] }],
      }}
      onClose={vi.fn()}
      onRefresh={vi.fn()}
      onDatasetChange={vi.fn()}
    />);

    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '上证指数' })).toBeInTheDocument();
    expect(screen.getByTestId('archive-trend-index-select')).toHaveClass('w-fit', 'justify-center');
    expect(screen.getByTestId('archive-trend-index-controls')).toHaveClass('justify-start');
    expect(screen.getByRole('button', { name: '上证指数' })).toHaveClass('justify-center');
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
    expect(screen.getByRole('img', { name: '历史K线图' })).toHaveAttribute('preserveAspectRatio', 'none');
    expect(screen.getByRole('img', { name: '历史K线图' })).toHaveClass('h-80');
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

    expect(screen.getByText('10:00')).toBeInTheDocument();
    expect(screen.getByTestId('archive-trend-chart-scroll-一分钟分时')).toHaveClass('overflow-x-auto');
    expect(screen.getAllByTestId('archive-trend-intraday-x-tick').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByRole('img', { name: '一分钟分时趋势图' })).toHaveAttribute('preserveAspectRatio', 'none');
    expect(screen.getByRole('img', { name: '一分钟分时趋势图' })).toHaveClass('h-72');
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
});
