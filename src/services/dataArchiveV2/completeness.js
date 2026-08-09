// 数据归档 V2 完整性投影：区分政策范围、交易日和正式归档状态
import { ARCHIVE_POLICY_STARTED_AT } from './domain';

export const classifyArchiveCalendarDay = ({ dayKey, isTradingDay, lifecycleStatus } = {}) => {
  if (!dayKey || dayKey < ARCHIVE_POLICY_STARTED_AT) return 'NOT_IN_SCOPE';
  if (!isTradingDay) return 'NON_TRADING_DAY';
  if (lifecycleStatus === 'OFFICIAL_READY' || lifecycleStatus === 'OFFICIAL_DEGRADED' || lifecycleStatus === 'VOIDED') return lifecycleStatus;
  return 'MISSING_DAY';
};

export const summarizeArchiveCalendar = days => (days || []).reduce((summary, day) => {
  const status = classifyArchiveCalendarDay(day);
  summary[status] = Number(summary[status] || 0) + 1;
  return summary;
}, {});
