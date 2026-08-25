// 数据归档中心 V2 界面测试：锁定全新三工作区和正式发布流程
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const animatedModalSpy = vi.hoisted(() => ({ calls: [] }));

vi.mock('../components/UI/AnimatedModal', () => ({
  AnimatedModal: (props) => {
    animatedModalSpy.calls.push(props);
    return <div data-testid="animated-modal" className={props.className}>{typeof props.children === 'function' ? props.children(props.onClose || (() => {})) : props.children}</div>;
  },
}));

import { DataArchiveModal } from '../components/DataArchive/DataArchiveModal';

const marketRecord = {
  recordId: 'market',
  kind: 'archive-market',
  status: 'READY',
  capturedAt: '2026-08-07T07:10:00.000Z',
  data: { assets: Array.from({ length: 13 }, (_, index) => ({ code: `code-${index}`, name: `资产${index + 1}`, price: 3000 + index })) },
};

const baseState = {
  dayKey: '2026-08-07',
  selectedDayKey: '2026-08-07',
  days: [],
  records: [],
  previewRecords: [],
  archiveViewMode: 'history',
  fetching: false,
  saving: false,
  exporting: false,
  captureAllowed: true,
};

const baseProps = {
  onClose: vi.fn(),
  onCloseStart: vi.fn(),
  onOpenComplete: vi.fn(),
  onFetch: vi.fn(),
  onDiscardDraft: vi.fn(),
  onSave: vi.fn(),
  onSaveDegraded: vi.fn(),
  onLoadDay: vi.fn(),
  onExport: vi.fn(),
  onOpenTrend: vi.fn(),
  archiveState: baseState,
};

describe('DataArchiveModal V2', () => {
  beforeEach(() => {
    animatedModalSpy.calls.length = 0;
    Object.values(baseProps).forEach(value => typeof value === 'function' && value.mockClear());
  });

  it('uses the shared FLIP lifecycle and a new wide desktop shell', () => {
    render(<DataArchiveModal {...baseProps} />);
    expect(animatedModalSpy.calls[0].onOpenComplete).toEqual(expect.any(Function));
    expect(animatedModalSpy.calls[0].onCloseStart).toEqual(expect.any(Function));
    expect(screen.getByTestId('animated-modal')).toHaveClass('max-w-6xl');
  });

  it('provides three independent workspaces with the evidence-led purpose copy', () => {
    render(<DataArchiveModal {...baseProps} />);
    expect(screen.getByRole('tab', { name: '今日采集' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: '历史归档' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '数据源验证' })).toBeInTheDocument();
    expect(screen.getByText(/复盘、审计与研究数据积累/)).toBeInTheDocument();
    expect(screen.queryByText(/后训练/)).not.toBeInTheDocument();
  });

  it('removes the legacy snapshot toolbar, metric strip, long record list, and history sidebar', () => {
    render(<DataArchiveModal {...baseProps} />);
    ['本轮数据快照', '当前显示记录', '数据记录', '历史归档日'].forEach(text => expect(screen.queryByText(text)).not.toBeInTheDocument());
  });

  it('shows a close-capture command center with six domain cards and 13-asset progress', () => {
    render(<DataArchiveModal {...baseProps} archiveState={{ ...baseState, previewRecords: [marketRecord], archiveViewMode: 'preview' }} />);
    expect(screen.getByRole('heading', { name: '今日收盘归档' })).toBeInTheDocument();
    expect(screen.getAllByTestId('archive-domain-card')).toHaveLength(6);
    expect(screen.getByText('13 / 13')).toBeInTheDocument();
    expect(screen.getByText('采集 → 校验 → 发布')).toBeInTheDocument();
  });

  it('does not auto-fetch and disables capture on non-trading days', () => {
    const { rerender } = render(<DataArchiveModal {...baseProps} />);
    expect(baseProps.onFetch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '开始收盘采集' }));
    expect(baseProps.onFetch).toHaveBeenCalledTimes(1);
    rerender(<DataArchiveModal {...baseProps} archiveState={{ ...baseState, captureAllowed: false }} />);
    expect(screen.getByRole('button', { name: '非交易日不采集' })).toBeDisabled();
  });

  it('enables formal publication only for a reviewed saveable preview', () => {
    const { rerender } = render(<DataArchiveModal {...baseProps} />);
    expect(screen.getByRole('button', { name: '发布正式版本' })).toBeDisabled();
    rerender(<DataArchiveModal {...baseProps} archiveState={{ ...baseState, archiveViewMode: 'preview', previewRecords: [marketRecord], qualitySummary: { canSaveDegraded: true, issues: [] } }} />);
    expect(screen.getByRole('button', { name: '发布正式版本' })).toBeDisabled();
    rerender(<DataArchiveModal {...baseProps} archiveState={{ ...baseState, archiveViewMode: 'preview', previewRecords: [marketRecord], qualitySummary: { canSaveOfficial: true, issues: [] } }} />);
    fireEvent.click(screen.getByRole('button', { name: '发布正式版本' }));
    expect(baseProps.onSave).toHaveBeenCalledTimes(1);
  });

  it('puts critical issues first and requires a reason for degraded publication', () => {
    render(<DataArchiveModal {...baseProps} archiveState={{
      ...baseState,
      archiveViewMode: 'preview',
      previewRecords: [{ recordId: 'breadth', kind: 'archive-breadth', status: 'MISSING', data: {} }],
      qualitySummary: { canSaveOfficial: false, canSaveDegraded: true, issues: [{ domainId: 'breadth', fieldId: 'limitUpCount', reason: '涨停数缺失' }] },
    }} />);
    expect(screen.getByRole('heading', { name: '发布前问题' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '发布正式版本' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '发布降级版本' }));
    const dialog = screen.getByRole('dialog', { name: '确认降级保存' });
    expect(dialog.getElementsByTagName('textarea')[0]).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '确认发布降级版本' })).toBeDisabled();
  });

  it('opens retained record detail from a domain card without restoring the old list UI', () => {
    render(<DataArchiveModal {...baseProps} archiveState={{ ...baseState, archiveViewMode: 'preview', previewRecords: [marketRecord] }} />);
    expect(screen.queryByText('查看详情')).not.toBeInTheDocument();
    expect(screen.queryByText('点击整卡查看')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '打开市场行情证据查看器' }));
    expect(screen.getByRole('dialog', { name: '大盘指数' })).toBeInTheDocument();
  });

  it('discards the local draft explicitly and completes degraded publication only after a reason', () => {
    render(<DataArchiveModal {...baseProps} archiveState={{ ...baseState, archiveViewMode: 'preview', previewRecords: [marketRecord], qualitySummary: { canSaveOfficial: false, canSaveDegraded: true, issues: [] } }} />);
    fireEvent.click(screen.getByRole('button', { name: '删除本地草稿' }));
    expect(baseProps.onDiscardDraft).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '发布降级版本' }));
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(screen.queryByRole('dialog', { name: '确认降级保存' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '发布降级版本' }));
    fireEvent.change(screen.getByRole('textbox', { name: /确认原因/ }), { target: { value: '关键字段已人工复核' } });
    fireEvent.click(screen.getByRole('button', { name: '确认发布降级版本' }));
    expect(baseProps.onSaveDegraded).toHaveBeenCalledWith('关键字段已人工复核');
  });

  it('exports the selected history evidence from the fixed footer', () => {
    render(<DataArchiveModal {...baseProps} archiveState={{ ...baseState, records: [marketRecord], days: [{ id: '2026-08-07', schemaVersion: 'data_archive.v1', recordCount: 1 }] }} />);
    fireEvent.click(screen.getByRole('tab', { name: '历史归档' }));
    fireEvent.click(screen.getByRole('button', { name: '导出当前日证据包' }));
    expect(baseProps.onExport).toHaveBeenCalledTimes(1);
  });

  it('opens history on completeness and labels V1 days as partially verified legacy evidence', () => {
    render(<DataArchiveModal {...baseProps} archiveState={{ ...baseState, days: [{ id: '2026-08-07', schemaVersion: 'data_archive.v1', recordCount: 18 }] }} />);
    fireEvent.click(screen.getByRole('tab', { name: '历史归档' }));
    expect(screen.getByRole('heading', { name: '月度归档日历' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '版本与审计轨迹' })).toBeInTheDocument();
    expect(screen.getAllByText(/旧版/).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /删除归档日/ })).not.toBeInTheDocument();
  });

  it('keeps source certification separate and gates promotion until certified', () => {
    render(<DataArchiveModal {...baseProps} archiveState={{ ...baseState, certificationProfiles: [{ profileId: 'intraday', label: '1 分钟分时', critical: true, status: 'OBSERVING', validObservedDays: ['1', '2', '3'], retrievalObservedDays: ['1', '2', '3', '4', '5'], versionKey: 'a1:p1:s1:web' }] }} />);
    fireEvent.click(screen.getByRole('tab', { name: '数据源验证' }));
    fireEvent.click(screen.getByRole('button', { name: '查看 1 分钟分时认证证据' }));
    expect(screen.getAllByText('3 / 10').length).toBeGreaterThan(0);
    expect(screen.getByText('抓取稳定 5 日')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '认证后可生成' })).toBeDisabled();
  });
});
