// 数据归档中心完整体验契约：覆盖历史、认证、证据详情与趋势研究画布的全新中文设计
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../components/UI/AnimatedModal', () => ({
  AnimatedModal: ({ children, className }) => <div className={className}>{typeof children === 'function' ? children(() => {}) : children}</div>,
}));

import { ArchiveHistoryWorkspace } from '../components/DataArchive/ArchiveHistoryWorkspace';
import { ArchiveTrendModal } from '../components/DataArchive/ArchiveTrendModal';
import { MarketDataDetail } from '../components/DataArchive/MarketDataDetail';
import { SourceValidationWorkspace } from '../components/DataArchive/SourceValidationWorkspace';

const marketRecord = {
  recordId: 'market',
  kind: 'archive-market',
  status: 'READY',
  capturedAt: '2026-08-07T07:10:00.000Z',
  data: {
    assets: [{ code: 'sh000001', name: '上证指数', price: 3810, open: 3800, high: 3825, low: 3797 }],
    intraday: [{ code: 'sh000001', name: '上证指数', points: [{ time: '09:30', price: 3800 }, { time: '15:00', price: 3810 }] }],
    klines: { day: [{ code: 'sh000001', name: '上证指数', rows: [['2026-08-07', 3800, 3810, 3825, 3797, 1000]] }] },
  },
};

describe('数据归档中心 V2 完整界面', () => {
  it('用月度日历、选中日证据和不可变版本面板替换旧历史卡片列表', () => {
    const onLoadDay = vi.fn();
    const onOpenRecordDetail = vi.fn();
    const onOpenTrend = vi.fn();
    const onExport = vi.fn();
    render(<ArchiveHistoryWorkspace
      days={[
        { id: '2026-08-07', schemaVersion: 'data_archive.v2', activeLifecycleStatus: 'OFFICIAL_READY', activeOfficialVersionId: 'v2', versionCount: 2, summary: { domainStatuses: { market: 'READY', breadth: 'DEGRADED' } } },
        { id: '2026-08-06', schemaVersion: 'data_archive.v1', recordCount: 18 },
      ]}
      selectedDayKey="2026-08-07"
      records={[marketRecord]}
      versions={[{ versionId: 'v2', lifecycleStatus: 'OFFICIAL_READY', publishedAt: '2026-08-07T08:00:00.000Z' }]}
      onLoadDay={onLoadDay}
      onOpenRecordDetail={onOpenRecordDetail}
      onOpenTrend={onOpenTrend}
      onExport={onExport}
      onVoidVersion={vi.fn()}
    />);

    expect(screen.getByRole('heading', { name: '月度归档日历' })).toBeInTheDocument();
    expect(screen.getByTestId('archive-history-workspace').firstElementChild).toHaveAttribute('data-testid', 'history-research-primary-entry');
    expect(screen.getAllByRole('button', { name: '进入历史研究画布' })).toHaveLength(1);
    expect(screen.getByRole('heading', { name: '2026-08-07 证据概览' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '版本与审计轨迹' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '打开市场行情证据查看器' })).toBeInTheDocument();
    expect(screen.queryByText('查看证据')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '作废当前正式版本' })).toBeInTheDocument();
    expect(screen.queryByText('交易日版本')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '打开市场行情证据查看器' }));
    expect(onOpenRecordDetail).toHaveBeenCalledWith(marketRecord, expect.any(Object));
    fireEvent.click(screen.getByRole('button', { name: '进入历史研究画布' }));
    expect(onOpenTrend).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '导出所选日期证据包' }));
    expect(onExport).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '2026-08-06 旧版部分核验' }));
    expect(onLoadDay).toHaveBeenCalledWith('2026-08-06');
  });

  it('月历前后翻页以及版本作废确认都有明确状态结果', () => {
    const onVoidVersion = vi.fn();
    render(<ArchiveHistoryWorkspace
      days={[{ id: '2026-08-07', schemaVersion: 'data_archive.v2', activeLifecycleStatus: 'OFFICIAL_READY', activeOfficialVersionId: 'v2', summary: { domainStatuses: {} } }]}
      selectedDayKey="2026-08-07"
      records={[]}
      versions={[{ versionId: 'v2', lifecycleStatus: 'OFFICIAL_READY', publishedAt: '2026-08-07T08:00:00.000Z' }]}
      onVoidVersion={onVoidVersion}
    />);

    expect(screen.getByText('2026-08')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '上一个月' }));
    expect(screen.getByText('2026-07')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '下一个月' }));
    expect(screen.getByText('2026-08')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '作废当前正式版本' }));
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(screen.queryByRole('textbox', { name: '正式版本作废原因' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '作废当前正式版本' }));
    const reason = screen.getByRole('textbox', { name: '正式版本作废原因' });
    expect(screen.getByRole('button', { name: '确认作废' })).toBeDisabled();
    fireEvent.change(reason, { target: { value: '来源口径确认有误' } });
    fireEvent.click(screen.getByRole('button', { name: '确认作废' }));
    expect(onVoidVersion).toHaveBeenCalledWith({ dayKey: '2026-08-07', versionId: 'v2', reason: '来源口径确认有误' });
  });

  it('把数据源认证设计成中文配置台并显示可追溯证据', () => {
    render(<SourceValidationWorkspace profiles={[{
      profileId: 'intraday',
      label: '1 分钟分时',
      critical: true,
      status: 'OBSERVING',
      validObservedDays: ['2026-08-07'],
      retrievalObservedDays: ['1', '2', '3', '4', '5'],
      failureExerciseDays: [],
      versionKey: 'a1:p1:s1:web',
      lastValidatedAt: '2026-08-07',
    }]} />);

    expect(screen.getByRole('heading', { name: '采集配置认证' })).toBeInTheDocument();
    expect(screen.getByText('观察中')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '查看 1 分钟分时认证证据' }));
    expect(screen.getByRole('heading', { name: '认证证据' })).toBeInTheDocument();
    expect(screen.getByText('失败路径尚未演练')).toBeInTheDocument();
    expect(screen.queryByText('CANDIDATE')).not.toBeInTheDocument();
  });

  it('数据源筛选和已认证合同按钮只作用于选定配置', () => {
    const onCreatePromotionContract = vi.fn();
    render(<SourceValidationWorkspace profiles={[
      { profileId: 'intraday', label: '1 分钟分时', critical: true, status: 'CERTIFIED', validObservedDays: Array.from({ length: 10 }, (_, index) => String(index)), retrievalObservedDays: [], failureExerciseDays: ['x'], versionKey: 'a1:p1:s1:web' },
      { profileId: 'macro', label: '宏观数据', critical: false, status: 'OBSERVING', validObservedDays: [], retrievalObservedDays: [], failureExerciseDays: [], versionKey: 'a1:p1:s1:web' },
    ]} onCreatePromotionContract={onCreatePromotionContract} />);

    fireEvent.change(screen.getByRole('textbox', { name: '筛选采集配置' }), { target: { value: '宏观' } });
    expect(screen.queryByRole('button', { name: '查看 1 分钟分时认证证据' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '查看 宏观数据认证证据' })).toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: '筛选采集配置' }), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: '查看 1 分钟分时认证证据' }));
    fireEvent.click(screen.getByRole('button', { name: '生成技术合同' }));
    expect(onCreatePromotionContract).toHaveBeenCalledWith(expect.objectContaining({ profileId: 'intraday' }));
  });

  it('把历史趋势重构为带图层导航、画布工具和中文说明的研究画布', () => {
    const onRefresh = vi.fn();
    const onDatasetChange = vi.fn();
    render(<ArchiveTrendModal trendState={{ dataset: 'kline', entries: [{ dayKey: '2026-08-07', records: [marketRecord] }] }} onClose={vi.fn()} onRefresh={onRefresh} onDatasetChange={onDatasetChange} />);

    expect(screen.getByRole('heading', { name: '历史研究画布' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '数据图层' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '画布工具' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '放大画布' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '缩小画布' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '适应画布' })).toBeInTheDocument();
    expect(screen.queryByText('历史趋势')).not.toBeInTheDocument();
    const klineChart = screen.getByTestId('archive-trend-kline-chart');
    const axisX = klineChart.querySelector('line').getAttribute('x1');
    expect(klineChart).toHaveAttribute('viewBox', '0 0 760 420');
    fireEvent.click(screen.getByRole('button', { name: '放大画布' }));
    expect(klineChart).toHaveAttribute('viewBox', '0 0 950 420');
    expect(klineChart.querySelector('line')).toHaveAttribute('x1', axisX);
    fireEvent.click(screen.getByRole('button', { name: '缩小画布' }));
    expect(klineChart).toHaveAttribute('viewBox', '0 0 760 420');
    fireEvent.click(screen.getByRole('button', { name: '放大' }));
    expect(klineChart).toHaveAttribute('viewBox', '0 0 950 420');
    fireEvent.click(screen.getByRole('button', { name: '重置缩放' }));
    expect(klineChart).toHaveAttribute('viewBox', '0 0 760 420');
    for (const label of ['周线', '月线', '日线', '近20根', '近60根', '全部K线']) {
      fireEvent.click(screen.getByRole('button', { name: label }));
      expect(screen.getByRole('button', { name: label })).toHaveAttribute('aria-pressed', 'true');
    }
    fireEvent.click(screen.getByRole('button', { name: /展开日K线明细/ }));
    expect(screen.getByRole('button', { name: /收起日K线明细/ })).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(screen.getByRole('button', { name: '刷新证据' }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: '北向资金' })).not.toBeInTheDocument();
    for (const label of ['历史分时', '成交额与VR', '上证指数主力资金流（东方财富口径）', '涨跌家数与市场宽度', '行业资金流', '宏观数据']) fireEvent.click(screen.getByRole('button', { name: label }));
    expect(onDatasetChange.mock.calls.map(call => call[0])).toEqual(['intraday', 'turnover', 'mainFundFlow', 'breadth', 'sectorFlow', 'macro']);
  });

  it('历史分时把最多五个交易日按时间首尾相连并支持连续区间归一化', () => {
    const entries = Array.from({ length: 5 }, (_, index) => ({
      dayKey: `2026-08-0${index + 3}`,
      records: [{ ...marketRecord, data: { ...marketRecord.data, intraday: [{ code: 'sh000001', name: '上证指数', points: [{ time: '09:30', price: 100 + index }, { time: '15:00', price: 101 + index }] }] } }],
    }));
    render(<ArchiveTrendModal trendState={{ dataset: 'intraday', entries }} onClose={vi.fn()} onRefresh={vi.fn()} onDatasetChange={vi.fn()} />);

    expect(screen.getByText('连续交易日')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '连续 5 日' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '绝对价格' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: '连续 3 日' }));
    const chart = screen.getByRole('img', { name: '多日连续一分钟分时图' });
    expect(chart.querySelectorAll('polyline')).toHaveLength(1);
    expect(chart.querySelectorAll('[data-testid="archive-trend-intraday-segment"]')).toHaveLength(3);
    fireEvent.mouseMove(chart, { clientX: 700, clientY: 100 });
    expect(screen.getByRole('tooltip')).toHaveTextContent('2026-08-07 15:00');
    expect(screen.getByRole('tooltip')).toHaveTextContent('105');
    fireEvent.mouseLeave(chart);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '归一化涨跌幅' }));
    expect(screen.getByRole('button', { name: '归一化涨跌幅' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('把记录详情改为证据查看器，并将概览、图表和原始字段分层', () => {
    render(<MarketDataDetail records={[marketRecord]} />);

    expect(screen.getByRole('heading', { name: '证据查看器' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '数据概览' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: '图表画布' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '原始字段' })).toBeInTheDocument();
    expect(screen.queryByTestId('evidence-overview-selected-asset')).not.toBeInTheDocument();
    expect(screen.queryByTestId('evidence-line-chart')).not.toBeInTheDocument();
    expect(screen.queryByTestId('evidence-candle-chart')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /展开上证指数分时时间价格/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: '图表画布' }));
    expect(screen.getByRole('heading', { name: '图表画布' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '放大图表' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '缩小图表' })).toBeInTheDocument();
    expect(screen.getByTestId('evidence-charts-only')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByText('数据抓取时间')).not.toBeInTheDocument();
    const lineChart = screen.getAllByTestId('evidence-line-chart')[0];
    const axisLabelX = lineChart.querySelector('text').getAttribute('x');
    expect(lineChart).toHaveAttribute('viewBox', '0 0 820 300');
    expect(lineChart).toHaveAttribute('preserveAspectRatio', 'xMidYMid meet');
    expect(lineChart).toHaveStyle({ width: '820px', height: '300px' });
    fireEvent.click(screen.getByRole('button', { name: '放大图表' }));
    expect(lineChart).toHaveAttribute('viewBox', '0 0 984 300');
    expect(lineChart).toHaveStyle({ width: '984px', height: '300px' });
    expect(lineChart.querySelector('text')).toHaveAttribute('x', axisLabelX);
    fireEvent.click(screen.getByRole('button', { name: '缩小图表' }));
    expect(lineChart).toHaveAttribute('viewBox', '0 0 820 300');
    fireEvent.click(screen.getByRole('button', { name: '适应图表' }));
    expect(lineChart).toHaveAttribute('viewBox', '0 0 820 300');
    fireEvent.click(screen.getByRole('tab', { name: '原始字段' }));
    expect(screen.getByRole('tabpanel', { name: '原始字段' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: '数据概览' }));
    fireEvent.click(screen.getByRole('button', { name: /展开上证指数分时时间价格/ }));
    expect(screen.getAllByRole('table').length).toBeGreaterThan(1);
  });

  it('大盘指数图表画布按标的筛选分时和K线而不再纵向堆叠全部指数', () => {
    const multiAssetRecord = {
      ...marketRecord,
      data: {
        ...marketRecord.data,
        assets: [...marketRecord.data.assets, { code: 'sh511090', name: '30年期国债ETF', price: 118.7 }],
        intraday: [...marketRecord.data.intraday, { code: 'sh511090', name: '30年期国债ETF', points: [{ time: '09:30', price: 118.5 }, { time: '15:00', price: 118.7 }] }],
        klines: {
          ...marketRecord.data.klines,
          day: [...marketRecord.data.klines.day, { code: 'sh511090', name: '30年期国债ETF', rows: [['2026-08-07', 118.5, 118.7, 118.9, 118.4, 800]] }],
        },
      },
    };
    render(<MarketDataDetail records={[multiAssetRecord]} />);

    const overviewTable = screen.getAllByRole('table')[0];
    expect(screen.queryByTestId('evidence-overview-selected-asset')).not.toBeInTheDocument();
    expect(overviewTable).toHaveTextContent('上证指数');
    expect(overviewTable).toHaveTextContent('30年期国债ETF');
    expect(screen.getByRole('button', { name: /展开上证指数分时时间价格/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /展开30年期国债ETF分时时间价格/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /展开上证指数日K线数据/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /展开30年期国债ETF日K线数据/ })).toBeInTheDocument();
    expect(screen.queryByTestId('evidence-line-chart')).not.toBeInTheDocument();
    expect(screen.queryByTestId('evidence-candle-chart')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /展开上证指数日K线数据/ }));
    expect(screen.getByTestId('market-asset-detail-actions-sh000001')).toHaveClass('space-y-2');
    expect(screen.getAllByRole('table').length).toBeGreaterThan(1);
    expect(screen.getByTestId('market-detail-asset-filter')).toHaveTextContent('全部标的');
    fireEvent.click(screen.getByRole('button', { name: '全部标的' }));
    fireEvent.mouseDown(screen.getByRole('button', { name: '30年期国债ETF' }));
    expect(screen.getByTestId('market-asset-detail-sh511090')).toBeInTheDocument();
    expect(screen.queryByTestId('market-asset-detail-sh000001')).not.toBeInTheDocument();
    expect(overviewTable).toHaveTextContent('上证指数');
    expect(overviewTable).toHaveTextContent('30年期国债ETF');

    fireEvent.click(screen.getByRole('tab', { name: '图表画布' }));

    const chartCanvas = screen.getByTestId('evidence-charts-only');
    const selector = screen.getByRole('button', { name: '上证指数' });
    fireEvent.click(selector);
    fireEvent.mouseDown(screen.getByRole('button', { name: '30年期国债ETF' }));
    const selectedAsset = screen.getAllByRole('button', { name: '30年期国债ETF' }).find(button => button.id === 'evidence-chart-asset');
    expect(selectedAsset.querySelector('svg')).not.toBeInTheDocument();
    expect(chartCanvas.querySelectorAll('[data-chart-asset="sh000001"]')).toHaveLength(0);
    expect(chartCanvas.querySelectorAll('[data-chart-asset="sh511090"]').length).toBeGreaterThan(0);

    fireEvent.click(selectedAsset);
    fireEvent.mouseDown(screen.getAllByRole('button', { name: '上证指数' }).find(button => button.id !== 'evidence-chart-asset'));
    expect(screen.getAllByRole('button', { name: '上证指数' }).find(button => button.id === 'evidence-chart-asset')).toHaveTextContent('上证指数');
    expect(chartCanvas.querySelectorAll('[data-chart-asset="sh000001"]').length).toBeGreaterThan(0);
    expect(chartCanvas.querySelectorAll('[data-chart-asset="sh511090"]')).toHaveLength(0);
  });

  it('证据画布的K线同样绘制 MA5、MA20、MA60，并使用随鼠标移动的信息浮层', () => {
    const rows = Array.from({ length: 61 }, (_, index) => [
      new Date(Date.UTC(2026, 4, 1 + index)).toISOString().slice(0, 10),
      100 + index,
      101 + index,
      102 + index,
      99 + index,
      1000 + index,
    ]);
    const record = {
      ...marketRecord,
      data: {
        ...marketRecord.data,
        intraday: [],
        klines: { day: [{ code: 'sh000001', name: '上证指数', rows }], week: [], month: [] },
      },
    };
    render(<MarketDataDetail records={[record]} />);
    fireEvent.click(screen.getByRole('tab', { name: '图表画布' }));

    const chart = screen.getByRole('img', { name: 'K线图' });
    expect(chart).toHaveAttribute('viewBox', '0 0 820 360');
    expect(chart).toHaveAttribute('preserveAspectRatio', 'xMidYMid meet');
    expect(chart).toHaveStyle({ width: '820px', height: '360px' });
    expect(chart).toHaveClass('h-[360px]');
    expect(screen.getByTestId('evidence-kline-ma-5')).toBeInTheDocument();
    expect(screen.getByTestId('evidence-kline-ma-20')).toBeInTheDocument();
    expect(screen.getByTestId('evidence-kline-ma-60')).toBeInTheDocument();
    fireEvent.mouseMove(chart, { clientX: 810, clientY: 140 });
    const tooltip = screen.getByRole('tooltip');
    const firstLeft = tooltip.style.left;
    expect(tooltip).toHaveTextContent('MA60 131.5');
    fireEvent.mouseMove(chart, { clientX: 320, clientY: 210 });
    expect(tooltip.style.left).not.toBe(firstLeft);
    expect(tooltip.style.top).toBe('198px');
  });

  it('证据画布的分时横轴压缩午休区间并合并端点刻度', () => {
    const record = {
      ...marketRecord,
      data: {
        ...marketRecord.data,
        intraday: [{ code: 'sh000001', name: '上证指数', points: [
          { time: '09:30', price: 3800 },
          { time: '10:30', price: 3805 },
          { time: '11:30', price: 3802 },
          { time: '13:00', price: 3806 },
          { time: '13:30', price: 3810 },
          { time: '14:30', price: 3808 },
          { time: '15:00', price: 3810 },
        ] }],
      },
    };
    render(<MarketDataDetail records={[record]} />);
    fireEvent.click(screen.getByRole('tab', { name: '图表画布' }));

    const chart = screen.getByTestId('evidence-line-chart');
    const tickGroups = [...chart.querySelectorAll('[data-testid="market-detail-intraday-x-tick"]')];
    expect(tickGroups.map(group => group.textContent)).toEqual(expect.arrayContaining(['11:30/13:00', '13:30']));
    expect(tickGroups.filter(group => group.textContent === '11:30/13:00')).toHaveLength(1);
    expect(tickGroups.some(group => group.textContent === '13:00')).toBe(false);
    const points = chart.querySelector('polyline').getAttribute('points').split(' ');
    expect(points[2].split(',')[0]).toBe(points[3].split(',')[0]);
  });
});
