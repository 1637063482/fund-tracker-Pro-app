import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const animatedModalSpy = vi.hoisted(() => ({ calls: [] }));

vi.mock('../components/UI/AnimatedModal', () => ({
  AnimatedModal: (props) => {
    animatedModalSpy.calls.push(props);
    const { children, className } = props;
    return <div data-testid="animated-modal" className={className}>{typeof children === 'function' ? children(() => {}) : children}</div>;
  },
}));

import { DataArchiveModal } from '../components/DataArchive/DataArchiveModal';

beforeEach(() => {
  animatedModalSpy.calls.length = 0;
});

describe('DataArchiveModal capture flow', () => {
  const baseProps = {
    onClose: vi.fn(),
    onCloseStart: vi.fn(),
    onOpenComplete: vi.fn(),
    onFetch: vi.fn(),
    onSave: vi.fn(),
    onSaveDegraded: vi.fn(),
    onLoadDay: vi.fn(),
    onDeleteDay: vi.fn(),
    onExport: vi.fn(),
    onOpenTrend: vi.fn(),
    archiveState: {
      dayKey: '2026-08-03',
      selectedDayKey: '2026-08-03',
      days: [],
      records: [],
      previewRecords: [],
      manifest: null,
      previewManifest: null,
      fetching: false,
      saving: false,
      exporting: false,
    },
  };

  it('provides three desktop workspaces and uses the evidence-led purpose copy', () => {
    render(<DataArchiveModal {...baseProps} />);

    expect(screen.getByRole('tab', { name: '今日采集' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: '历史归档' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '数据源验证' })).toBeInTheDocument();
    expect(screen.getByText(/复盘、审计与研究数据积累/)).toBeInTheDocument();
    expect(screen.queryByText(/后训练/)).not.toBeInTheDocument();
  });

  it('opens history on a completeness dashboard rather than a kline chart', () => {
    render(<DataArchiveModal {...baseProps} archiveState={{
      ...baseProps.archiveState,
      days: [
        { id: '2026-08-07', activeLifecycleStatus: 'OFFICIAL_READY', recordCount: 6 },
        { id: '2026-08-06', activeLifecycleStatus: 'OFFICIAL_DEGRADED', recordCount: 6 },
      ],
    }} />);

    fireEvent.click(screen.getByRole('tab', { name: '历史归档' }));
    expect(screen.getByRole('heading', { name: '归档完整性' })).toBeInTheDocument();
    expect(screen.getByText('数据域矩阵')).toBeInTheDocument();
    expect(screen.queryByText('K 线图')).not.toBeInTheDocument();
  });

  it('shows certification progress separately from daily archive quality', () => {
    render(<DataArchiveModal {...baseProps} archiveState={{
      ...baseProps.archiveState,
      certificationProfiles: [{ profileId: 'intraday', label: '1 分钟分时', critical: true, status: 'OBSERVING', validObservedDays: ['1', '2', '3'], versionKey: 'a1:p1:s1:web' }],
    }} />);

    fireEvent.click(screen.getByRole('tab', { name: '数据源验证' }));
    expect(screen.getByText('1 分钟分时')).toBeInTheDocument();
    expect(screen.getByText('3 / 10 个有效交易日')).toBeInTheDocument();
    expect(screen.getByText('OBSERVING')).toBeInTheDocument();
  });

  it('blocks ordinary save for critical issues and exposes the degraded save path', () => {
    render(<DataArchiveModal {...baseProps} archiveState={{
      ...baseProps.archiveState,
      previewRecords: [{ recordId: 'breadth', kind: 'archive-breadth', status: 'MISSING', data: {} }],
      qualitySummary: {
        canSaveOfficial: false,
        canSaveDegraded: true,
        blockingIssues: [{ domainId: 'breadth', fieldId: 'limitUpCount', reason: '涨停数缺失' }],
        issues: [{ domainId: 'breadth', fieldId: 'limitUpCount', reason: '涨停数缺失' }],
      },
    }} />);

    expect(screen.getByRole('button', { name: '正式保存' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '降级保存' }));
    expect(screen.getByRole('dialog', { name: '确认降级保存' })).toBeInTheDocument();
  });

  it('uses the immediate shared FLIP lifecycle for the main archive panel', () => {
    render(<DataArchiveModal {...baseProps} />);

    expect(animatedModalSpy.calls[0].autoOpen ?? true).toBe(true);
    expect(animatedModalSpy.calls[0].onOpenComplete).toEqual(expect.any(Function));
    expect(animatedModalSpy.calls[0].onCloseStart).toEqual(expect.any(Function));
  });

  it('does not fetch or save when the archive modal is opened', () => {
    render(<DataArchiveModal {...baseProps} />);

    expect(baseProps.onFetch).not.toHaveBeenCalled();
    expect(baseProps.onSave).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /获取数据/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /确认保存/ })).toBeDisabled();
  });

  it('keeps the archive panel at a stable viewport height while records arrive', () => {
    render(<DataArchiveModal {...baseProps} />);

    expect(screen.getByTestId('animated-modal')).toHaveClass('h-[92dvh]');
  });

  it('keeps save disabled until preview data exists, then sends separate actions', () => {
    const { rerender } = render(<DataArchiveModal {...baseProps} />);
    fireEvent.click(screen.getByRole('button', { name: /获取数据/ }));
    expect(baseProps.onFetch).toHaveBeenCalledTimes(1);

    rerender(<DataArchiveModal {...baseProps} archiveState={{
      ...baseProps.archiveState,
      previewRecords: [{
        recordId: 'market-1',
        kind: 'market',
        source: 'Tencent',
        capturedAt: '2026-08-03T07:00:00.000Z',
        status: 'READY',
        data: { assets: [] },
      }],
      previewManifest: { statusCounts: { READY: 1 } },
    }} />);

    fireEvent.click(screen.getByRole('button', { name: /确认保存/ }));
    expect(baseProps.onSave).toHaveBeenCalledTimes(1);
  });

  it('renders the Chinese market detail with actual data and chart-ready sections', () => {
    render(<DataArchiveModal {...baseProps} archiveState={{
      ...baseProps.archiveState,
      previewRecords: [{
        recordId: 'market-1',
        kind: 'market',
        source: 'Tencent',
        capturedAt: '2026-08-03T07:00:00.000Z',
        status: 'READY',
        data: { assets: [{ id: 'sh000001', name: '上证指数', price: 3809.66 }] },
      }],
      previewManifest: { statusCounts: { READY: 1 } },
    }} />);

    fireEvent.click(screen.getByRole('button', { name: '查看' }));

    expect(screen.getByRole('dialog', { name: '上证指数' })).toBeInTheDocument();
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getAllByText('上证指数').length).toBeGreaterThan(0);
    expect(screen.getByText('数据抓取时间')).toBeInTheDocument();
    expect(screen.queryByText('数据截至')).not.toBeInTheDocument();
    expect(screen.queryByText(/来源|用途|记录ID|原始响应/)).not.toBeInTheDocument();
  });

  it('uses one logical preview count for an index bundle', () => {
    render(<DataArchiveModal {...baseProps} archiveState={{
      ...baseProps.archiveState,
      previewRecords: [{
        recordId: 'quant-market-1',
        kind: 'quant-market',
        source: 'Tencent',
        capturedAt: '2026-08-03T07:00:00.000Z',
        status: 'READY',
        data: {
          assets: [{ code: 'sh000001', name: '上证指数', price: 3809.66 }],
          intraday: [{ code: 'sh000001', points: [{ time: '09:30', price: 3809.66 }] }],
          klines: {
            day: [{ code: 'sh000001', rows: [['2026-08-01', 3800, 3810, 3820, 3790, 123]] }],
            week: [{ code: 'sh000001', rows: [['2026-07-27', 3790, 3810, 3820, 3770, 456]] }],
            month: [{ code: 'sh000001', rows: [['2026-07-01', 3700, 3810, 3850, 3650, 789]] }],
          },
        },
      }],
      previewManifest: { statusCounts: { READY: 1 } },
    }} />);

    expect(screen.getByText('预览数据：1 条，尚未写入云端数据库。')).toBeInTheDocument();
    expect(screen.getByText('1 条（预览）')).toBeInTheDocument();
  });

  it('counts visible logical records by available, degraded, and missing status', () => {
    render(<DataArchiveModal {...baseProps} archiveState={{
      ...baseProps.archiveState,
      previewRecords: [
        {
          recordId: 'quant-market-1',
          kind: 'quant-market',
          source: 'Tencent',
          capturedAt: '2026-08-03T07:00:00.000Z',
          status: 'READY',
          data: {
            assets: [
              { code: 'sh000001', name: '上证指数', price: 3809.66 },
              { code: 'sz399001', name: '深证成指', price: 12000 },
              { code: 'sz399006', name: '创业板指', price: 2500 },
              { code: 'sh511260', name: '10年期国债ETF', price: 100 },
              { code: 'sh511090', name: '30年期国债ETF', price: 100 },
            ],
            upCount: 3000,
            downCount: 2000,
            totalCount: 5000,
          },
        },
        { recordId: 'quant-turnover-1', kind: 'quant-turnover', status: 'MISSING', data: {} },
        { recordId: 'quant-northbound-1', kind: 'quant-northbound', status: 'READY', data: { totalCumulativeYi: 1 } },
        { recordId: 'quant-macro-1', kind: 'quant-macro', status: 'DEGRADED', data: { cpiYoY: 1 } },
        { recordId: 'quant-sector-flow-1', kind: 'quant-sector-flow', status: 'READY', data: { topInflow: [] } },
      ],
    }} />);

    expect(screen.getByText((_, element) => element?.textContent?.replace(/\s+/g, '') === '8/1/1')).toBeInTheDocument();
  });

  it('uses historical records after switching away from the current preview', () => {
    render(<DataArchiveModal {...baseProps} archiveState={{
      ...baseProps.archiveState,
      archiveViewMode: 'history',
      previewRecords: [{ recordId: 'preview', kind: 'archive-turnover', status: 'READY', data: { todayTurnoverYi: 1 } }],
      records: [{ recordId: 'history', kind: 'archive-northbound', status: 'READY', data: { totalCumulativeYi: 2 } }],
    }} />);

    const section = screen.getByText('数据记录').closest('section');
    expect(section.textContent).toContain('北向资金');
    expect(section.textContent).not.toContain('成交额与VR');
  });

  it('keeps all archive datasets alongside the expanded index records', () => {
    render(<DataArchiveModal {...baseProps} archiveState={{
      ...baseProps.archiveState,
      archiveViewMode: 'preview',
      previewRecords: [
        {
          recordId: 'archive-market',
          kind: 'archive-market',
          status: 'READY',
          data: { assets: Array.from({ length: 13 }, (_, index) => ({ code: `sh00000${index + 1}`, name: `指数${index + 1}` })) },
        },
        { recordId: 'archive-turnover', kind: 'archive-turnover', status: 'MISSING', data: {} },
        { recordId: 'archive-northbound', kind: 'archive-northbound', status: 'MISSING', data: {} },
        { recordId: 'archive-sectorflow', kind: 'archive-sectorflow', status: 'MISSING', data: {} },
        { recordId: 'archive-breadth', kind: 'archive-breadth', status: 'MISSING', data: {} },
        { recordId: 'archive-macro', kind: 'archive-macro', status: 'MISSING', data: {} },
      ],
    }} />);

    const recordSection = screen.getByText('数据记录').closest('section');
    expect(recordSection.textContent).toContain('成交额与VR');
    expect(recordSection.textContent).toContain('北向资金');
    expect(recordSection.textContent).toContain('行业资金流');
    expect(recordSection.textContent).toContain('涨跌家数与市场宽度');
    expect(recordSection.textContent).toContain('宏观数据');
    expect(recordSection.querySelectorAll('.divide-y > div')).toHaveLength(18);
  });

  it('按分类和重要程度展示归档记录', () => {
    render(<DataArchiveModal {...baseProps} archiveState={{
      ...baseProps.archiveState,
      previewRecords: [
        { recordId: 'macro', kind: 'quant-macro', status: 'DEGRADED', data: {} },
        { recordId: 'sector', kind: 'quant-sector-flow', status: 'READY', data: { topInflow: [] } },
        { recordId: 'turnover', kind: 'quant-turnover', status: 'MISSING', data: {} },
        { recordId: 'northbound', kind: 'quant-northbound', status: 'READY', data: {} },
        { recordId: 'breadth', kind: 'quant-breadth', status: 'READY', data: {} },
        {
          recordId: 'market',
          kind: 'quant-market',
          status: 'READY',
          data: {
            assets: [
              { code: 'sh511090', name: '30年期国债ETF' },
              { code: 'sh000001', name: '上证指数' },
              { code: 'sh511260', name: '10年期国债ETF' },
              { code: 'sz399006', name: '创业板指' },
              { code: 'sz399001', name: '深证成指' },
            ],
          },
        },
      ],
    }} />);

    const recordSection = screen.getByText('数据记录').closest('section');
    const rowTexts = Array.from(recordSection.querySelectorAll('.divide-y > div')).map(row => row.textContent);
    expect(rowTexts.map(text => text.replace(/可用|降级|缺失|查看/g, '').trim())).toEqual([
      expect.stringContaining('上证指数'),
      expect.stringContaining('深证成指'),
      expect.stringContaining('创业板指'),
      expect.stringContaining('成交额与VR'),
      expect.stringContaining('北向资金'),
      expect.stringContaining('行业资金流'),
      expect.stringContaining('涨跌家数与市场宽度'),
      expect.stringContaining('宏观数据'),
      expect.stringContaining('10年期国债ETF'),
      expect.stringContaining('30年期国债ETF'),
    ]);
  });

  it('does not expose physical deletion for a historical official archive day', () => {
    render(<DataArchiveModal {...baseProps} archiveState={{
      ...baseProps.archiveState,
      days: [{ id: '2026-08-02', recordCount: 3 }],
    }} />);

    expect(screen.queryByRole('button', { name: '删除归档日 2026-08-02' })).not.toBeInTheDocument();
    expect(baseProps.onDeleteDay).not.toHaveBeenCalled();
  });

  it('shows the expanded logical count in the history day list', () => {
    render(<DataArchiveModal {...baseProps} archiveState={{
      ...baseProps.archiveState,
      days: [{ id: '2026-08-04', recordCount: 6, displayRecordCount: 18 }],
    }} />);

    expect(screen.getByText('18 条')).toBeInTheDocument();
  });

  it('仅从工具栏打开历史趋势，不在每条数据记录重复显示趋势按钮', () => {
    render(<DataArchiveModal {...baseProps} archiveState={{
      ...baseProps.archiveState,
      previewRecords: [{
        recordId: 'northbound',
        kind: 'archive-northbound',
        status: 'READY',
        data: { totalCumulativeYi: 100 },
      }],
    }} />);

    fireEvent.click(screen.getByRole('button', { name: '历史趋势' }));
    expect(baseProps.onOpenTrend).toHaveBeenCalledWith(expect.any(Object));
    expect(screen.queryByRole('button', { name: '查看北向资金历史趋势' })).not.toBeInTheDocument();
  });
});
