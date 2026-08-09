// 数据归档 V2 采集会话测试：失败重试不能清除同日已成功的预览数据
import { describe, expect, it } from 'vitest';
import { mergeCaptureRetry } from '../services/dataArchiveV2/captureSession';

describe('数据归档采集会话', () => {
  it('preserves a prior READY domain when the retry source fails', () => {
    const previous = { kind: 'archive-market', status: 'READY', data: { close: 3000 }, capturedAt: '2026-08-07T07:00:00.000Z' };
    const failed = { kind: 'archive-market', status: 'ERROR', data: null, missingReason: '代理超时' };
    const result = mergeCaptureRetry({ previousRecords: [previous], nextRecords: [failed], retriedAt: '2026-08-07T07:10:00.000Z' });
    expect(result.preservedCount).toBe(1);
    expect(result.records[0]).toMatchObject({ status: 'READY', data: { close: 3000 }, meta: { retryFailureReason: '代理超时' } });
  });

  it('uses a successful retry instead of keeping the older preview', () => {
    const result = mergeCaptureRetry({ previousRecords: [{ kind: 'archive-market', status: 'READY', data: { close: 3000 } }], nextRecords: [{ kind: 'archive-market', status: 'READY', data: { close: 3010 } }] });
    expect(result).toMatchObject({ preservedCount: 0, records: [{ data: { close: 3010 } }] });
  });
});
