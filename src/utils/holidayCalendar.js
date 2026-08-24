// 节假日日历工具：判定指定日期是否为 A 股非交易日（周末 + 法定节假日）
export function isHolidayToday(date = new Date()) {
  const day = date.getDay();
  if (day === 0 || day === 6) return true;

  try {
    const targetYear = date.getFullYear();
    const cacheKey = `HOLIDAY_CN_${targetYear}`;
    if (typeof localStorage !== 'undefined') {
      const cached = localStorage.getItem(cacheKey);
      if (cached) {
        const holidayData = JSON.parse(cached);
        const mm = String(date.getMonth() + 1).padStart(2, '0');
        const dd = String(date.getDate()).padStart(2, '0');
        const checkDateStr = `${targetYear}-${mm}-${dd}`;
        const holiday = holidayData.find(h => h.date === checkDateStr);
        if (holiday && holiday.isOffDay) return true;
      }
    }
  } catch (e) {
    console.warn("节假日校验失败", e);
  }

  return false;
}

const isDayKey = value => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''));

// 交易日合同：以项目节假日日历判定，而不是把自然日当作连续交易日。
export function isTradingDayKey(dayKey) {
  if (!isDayKey(dayKey)) return false;
  const date = new Date(`${dayKey}T12:00:00+08:00`);
  return !Number.isNaN(date.getTime()) && !isHolidayToday(date);
}

export function getPreviousTradingDayKeys(dayKey, count = 20, resolver = isTradingDayKey) {
  if (!isDayKey(dayKey) || !Number.isInteger(count) || count < 0) return [];
  const cursor = new Date(`${dayKey}T12:00:00+08:00`);
  if (Number.isNaN(cursor.getTime())) return [];
  const result = [];
  // Bound the calendar walk independently of how many matches the resolver returns.
  // A resolver that becomes permanently false must fail closed instead of walking
  // until the Date implementation eventually underflows.
  const maxScanDays = Math.max(31, count * 8);
  let scannedDays = 0;
  while (result.length < count && scannedDays < maxScanDays) {
    scannedDays += 1;
    cursor.setUTCDate(cursor.getUTCDate() - 1);
    const candidate = cursor.toISOString().slice(0, 10);
    if (resolver(candidate) === true) result.push(candidate);
  }
  // A partial window cannot safely represent the requested prior-day contract.
  return result.length === count ? result : [];
}
