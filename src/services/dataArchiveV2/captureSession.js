// 数据归档 V2 采集会话：重试失败数据域时保留同日已成功的预览证据
export const mergeCaptureRetry = ({ previousRecords = [], nextRecords = [], retriedAt } = {}) => {
  let preservedCount = 0;
  const records = nextRecords.map((record) => {
    const previous = previousRecords.find(item => item.kind === record.kind);
    const nextFailed = ['MISSING', 'ERROR'].includes(String(record.status || '').toUpperCase());
    if (!previous || String(previous.status || '').toUpperCase() !== 'READY' || !nextFailed) return record;
    preservedCount += 1;
    return {
      ...previous,
      meta: {
        ...(previous.meta || {}),
        retryPreservedAt: retriedAt || null,
        retryFailureReason: record.missingReason || null,
      },
    };
  });
  return { records, preservedCount };
};
