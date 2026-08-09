// 数据归档 V2 存储度量：量化每日容量、写入和数据域占比
export const summarizeStorageMetrics = (days = []) => {
  const totals = days.reduce((result, day) => {
    result.storageBytes += Number(day.storageBytes || 0);
    result.writeCount += Number(day.writeCount || 0);
    Object.entries(day.domainBytes || {}).forEach(([domainId, bytes]) => { result.domainBytes[domainId] = (result.domainBytes[domainId] || 0) + Number(bytes || 0); });
    return result;
  }, { storageBytes: 0, writeCount: 0, domainBytes: {} });
  return {
    observedTradingDays: days.length,
    ...totals,
    averageBytesPerDay: days.length ? Math.round(totals.storageBytes / days.length) : 0,
    domainShares: Object.fromEntries(Object.entries(totals.domainBytes).map(([domainId, bytes]) => [domainId, totals.storageBytes ? bytes / totals.storageBytes : 0])),
    r2Assessment: days.length >= 10 ? 'READY_FOR_REVIEW' : 'INSUFFICIENT_SAMPLE',
  };
};
