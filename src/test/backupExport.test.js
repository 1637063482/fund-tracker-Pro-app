// 本地 JSON 备份导出回归测试：验证实时净值合并、手切自动口径、AI 记账同步及文件名唯一性
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cwd } from 'node:process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildBackupFilename,
  buildBackupPayload,
  buildFundSavePayload,
  exportBackupJson,
} from '../utils/backupExport';

describe('backupExport', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('merges latest fundNavs into auto-mode funds instead of exporting stale initial snapshots', () => {
    const funds = [
      {
        id: 'f1',
        name: '易方达蓝筹精选',
        mode: 'auto',
        fundCode: '005827',
        shares: 2000,
        lastNav: 1.0,
        lastNavDate: '01-15',
        currentValue: 2000,
        currentValueRaw: '1500', // 最初手动录入时的旧值
        isArchived: false,
        transactions: [{ id: 't1', date: '2026-01-15', amountRaw: '2000', type: 'buy' }],
        updatedAt: '2026-01-15T08:00:00.000Z',
      },
    ];
    const fundNavs = {
      '005827': {
        nav: 1.85,
        date: '12-10',
        sourceDate: '2026-12-10',
        fetchedAt: '2026-12-10T02:00:00.000Z',
      },
    };
    const settings = { targetAmount: 100000 };

    const payload = buildBackupPayload({ funds, fundNavs, settings });

    expect(payload.settings).toEqual(settings);
    expect(payload.funds).toHaveLength(1);
    expect(payload.funds[0]).toMatchObject({
      id: 'f1',
      lastNav: 1.85,
      lastNavDate: '12-10',
      currentValue: 3700,
      currentValueRaw: '3700',
      updatedAt: '2026-12-10T02:00:00.000Z',
    });
  });

  it('computes auto-mode fund values from fundNavs even when initial Firestore doc started at 0', () => {
    const funds = [
      {
        id: 'f2',
        name: '沪深300联接',
        mode: 'auto',
        fundCode: '110020',
        shares: 1000,
        lastNav: 0,
        lastNavDate: '',
        currentValue: 0,
        currentValueRaw: '0',
        isArchived: false,
        transactions: [],
      },
    ];
    const fundNavs = {
      '110020': { nav: 1.5, date: '12-10', fetchedAt: '2026-12-10T02:00:00.000Z' },
    };

    const payload = buildBackupPayload({ funds, fundNavs, settings: {} });

    expect(payload.funds[0]).toMatchObject({
      lastNav: 1.5,
      lastNavDate: '12-10',
      currentValue: 1500,
      currentValueRaw: '1500',
    });
  });

  it('preserves manual-mode formulas and keeps evaluated currentValue in sync', () => {
    const funds = [
      {
        id: 'f3',
        name: '手动理财',
        mode: 'manual',
        currentValueRaw: '=1000+250',
        currentValue: 1000, // 过期缓存值
        isArchived: false,
        transactions: [],
      },
    ];

    const payload = buildBackupPayload({ funds, fundNavs: {}, settings: {} });

    expect(payload.funds[0]).toMatchObject({
      currentValueRaw: '=1000+250',
      currentValue: 1250,
    });
  });

  it('keeps archived fund currentValue at 0 and preserves exitValue', () => {
    const funds = [
      {
        id: 'f4',
        name: '已清仓基金',
        mode: 'auto',
        fundCode: '000001',
        shares: 0,
        lastNav: 1.2,
        lastNavDate: '05-01',
        currentValue: 999,
        exitValue: 5432.1,
        isArchived: true,
        transactions: [],
      },
    ];

    const payload = buildBackupPayload({ funds, fundNavs: { '000001': { nav: 1.5, date: '12-10' } }, settings: {} });

    expect(payload.funds[0]).toMatchObject({
      currentValue: 0,
      exitValue: 5432.1,
      lastNav: 1.2,
      lastNavDate: '05-01',
    });
  });

  it('generates distinct timestamped backup filenames for multiple exports on the same day', () => {
    const first = buildBackupFilename(new Date(2026, 11, 10, 9, 5, 1));
    const second = buildBackupFilename(new Date(2026, 11, 10, 14, 30, 45));

    expect(first).toBe('fund-tracker-backup-2026-12-10_090501.json');
    expect(second).toBe('fund-tracker-backup-2026-12-10_143045.json');
    expect(first).not.toBe(second);
  });

  it('updates currentValueRaw when saving an active auto-mode fund so stale manual text is cleared', () => {
    const payload = buildFundSavePayload(
      {
        id: 'f1',
        name: '中证500',
        mode: 'auto',
        fundCode: '000478',
        shares: 1000,
        currentValueRaw: '888', // 旧手动模式残留
        isArchived: false,
        transactions: [],
      },
      { '000478': { nav: 2.345, date: '12-10' } },
      new Date('2026-12-10T02:00:00.000Z'),
    );

    expect(payload).toMatchObject({
      currentValue: 2345,
      currentValueRaw: '2345',
      lastNav: 2.345,
      lastNavDate: '12-10',
    });
  });

  it('downloads serialized latest backup JSON via Blob URL and revokes it cleanly', () => {
    const createObjectURL = vi.fn(() => 'blob:backup-url');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
    const linkMock = { click: vi.fn(), style: {} };
    vi.spyOn(document, 'createElement').mockReturnValue(linkMock);
    const appendSpy = vi.spyOn(document.body, 'appendChild').mockImplementation(() => linkMock);
    const removeSpy = vi.spyOn(document.body, 'removeChild').mockImplementation(() => linkMock);

    const result = exportBackupJson({
      funds: [{
        id: 'f1',
        name: '基金甲',
        mode: 'auto',
        fundCode: '000001',
        shares: 100,
        lastNav: 1.0,
        lastNavDate: '01-01',
        currentValue: 100,
        currentValueRaw: '100',
        isArchived: false,
      }],
      fundNavs: { '000001': { nav: 1.5, date: '12-10', fetchedAt: '2026-12-10T02:00:00.000Z' } },
      settings: { targetAmount: 50000 },
      now: new Date(2026, 11, 10, 11, 0, 0),
    });

    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(linkMock.href).toBe('blob:backup-url');
    expect(linkMock.download).toBe('fund-tracker-backup-2026-12-10_110000.json');
    expect(linkMock.click).toHaveBeenCalledTimes(1);
    expect(appendSpy).toHaveBeenCalledWith(linkMock);
    expect(removeSpy).toHaveBeenCalledWith(linkMock);
    expect(result.payload.funds[0].currentValue).toBe(150);
  });

  it('wires App.jsx exportData to exportBackupJson with fundNavs', () => {
    const appSource = readFileSync(resolve(cwd(), 'src/App.jsx'), 'utf8');
    expect(appSource).toContain('exportBackupJson');
    expect(appSource).toMatch(/exportBackupJson\(\{\s*funds,\s*fundNavs,\s*settings\s*\}\)/);
  });
});
