// 累计收益目标与财富复盘领域函数 — DEC-01 统一领域合同
// 计算目标差距、本地日历剩余天数、月均目标及自然月分配桶

const AVERAGE_DAYS_PER_MONTH = 365.2425 / 12;

/**
 * 将 YYYY-MM-DD 字符串或 Date 对象归一化为本地日历年月日
 * @param {string|Date} dateInput 
 * @returns {{ year: number, month: number, day: number, dateObj: Date }}
 */
function parseLocalDate(dateInput) {
  if (!dateInput) {
    const now = new Date();
    return {
      year: now.getFullYear(),
      month: now.getMonth() + 1,
      day: now.getDate(),
      dateObj: new Date(now.getFullYear(), now.getMonth(), now.getDate()),
    };
  }
  if (typeof dateInput === 'string') {
    const match = dateInput.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (match) {
      const year = parseInt(match[1], 10);
      const month = parseInt(match[2], 10);
      const day = parseInt(match[3], 10);
      const dateObj = new Date(year, month - 1, day);
      if (
        dateObj.getFullYear() !== year
        || dateObj.getMonth() !== month - 1
        || dateObj.getDate() !== day
      ) {
        throw new RangeError('INVALID_CALENDAR_DATE');
      }
      return {
        year,
        month,
        day,
        dateObj,
      };
    }
  }
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) {
    throw new RangeError('INVALID_CALENDAR_DATE');
  }
  return {
    year: d.getFullYear(),
    month: d.getMonth() + 1,
    day: d.getDate(),
    dateObj: new Date(d.getFullYear(), d.getMonth(), d.getDate()),
  };
}

/**
 * 计算两个本地日历日期的自然日差距 (d2 - d1)
 * @param {Date} d1 
 * @param {Date} d2 
 * @returns {number}
 */
function calendarDayDifference(d1, d2) {
  const utc1 = Date.UTC(d1.getFullYear(), d1.getMonth(), d1.getDate());
  const utc2 = Date.UTC(d2.getFullYear(), d2.getMonth(), d2.getDate());
  return Math.round((utc2 - utc1) / (1000 * 60 * 60 * 24));
}

/**
 * 生成自然月切分桶（按日历月边界分割，天数与总体差值完全守恒）
 * @param {Date} fromDate 
 * @param {Date} toDate 
 * @param {number} totalGap 
 * @param {number} totalRemainingDays 
 * @returns {Array<{ monthKey: string, daysInBucket: number, targetAmount: number }>}
 */
function generateCalendarMonthBuckets(fromDate, toDate, totalGap, totalRemainingDays) {
  if (totalRemainingDays <= 0) return [];

  const buckets = [];
  const start = new Date(fromDate.getFullYear(), fromDate.getMonth(), fromDate.getDate());
  const end = new Date(toDate.getFullYear(), toDate.getMonth(), toDate.getDate());

  let cursor = new Date(start);

  while (cursor < end) {
    const curYear = cursor.getFullYear();
    const curMonth = cursor.getMonth(); // 0-indexed
    const lastDayOfCurMonth = new Date(curYear, curMonth + 1, 0);

    let monthEnd;
    let monthLabelYear = curYear;
    let monthLabelMonth = curMonth + 1;

    // 如果 cursor 刚好停在上个月最后一天（例如 8月31日），当前区间属于下一个月（9月）
    if (cursor.getDate() === lastDayOfCurMonth.getDate() && cursor.getMonth() === lastDayOfCurMonth.getMonth()) {
      const nextMonthLastDay = new Date(curYear, curMonth + 2, 0);
      monthEnd = nextMonthLastDay < end ? nextMonthLastDay : end;
      const nextMonthDate = new Date(curYear, curMonth + 1, 1);
      monthLabelYear = nextMonthDate.getFullYear();
      monthLabelMonth = nextMonthDate.getMonth() + 1;
    } else {
      monthEnd = lastDayOfCurMonth < end ? lastDayOfCurMonth : end;
    }

    const daysInThisBucket = calendarDayDifference(cursor, monthEnd);

    if (daysInThisBucket > 0) {
      const monthKey = `${monthLabelYear}-${String(monthLabelMonth).padStart(2, '0')}`;
      const targetAmount = totalRemainingDays > 0 ? (totalGap * daysInThisBucket) / totalRemainingDays : 0;
      buckets.push({
        monthKey,
        daysInBucket: daysInThisBucket,
        targetAmount: Math.round(targetAmount * 100) / 100,
      });
    }

    cursor = monthEnd;
  }

  return buckets;
}

/**
 * 累计收益目标计算与状态机核心导出
 * @param {Object} params
 * @param {number} params.targetCumulativeProfit 目标累计收益（元）
 * @param {number} params.currentCumulativeProfit 当前全盘累计收益（元）
 * @param {string|Date} params.targetDate 目标达成日期
 * @param {string|Date} [params.asOfDate] 观察基准日期（默认今天）
 * @param {boolean} [params.settledAtTargetClose] 是否已在目标日收盘或用户明确结算
 * @returns {Object} 收益目标计算与状态对象
 */
export function deriveWealthGoal({
  targetCumulativeProfit = 0,
  currentCumulativeProfit = 0,
  targetDate,
  asOfDate,
  settledAtTargetClose = false,
}) {
  const targetProfit = Number(targetCumulativeProfit) || 0;
  const currentProfit = Number(currentCumulativeProfit) || 0;
  const gap = Math.max(0, targetProfit - currentProfit);

  const startParsed = parseLocalDate(asOfDate);
  const targetParsed = parseLocalDate(targetDate);

  const dayDiff = calendarDayDifference(startParsed.dateObj, targetParsed.dateObj);
  const remainingDays = Math.max(0, dayDiff);
  const isPast = dayDiff < 0;

  const remainingMonthEquivalent = remainingDays / AVERAGE_DAYS_PER_MONTH;
  const monthlyAverageTarget = remainingDays > 0 ? gap / remainingMonthEquivalent : null;

  // 状态机判定
  let status = 'ACTIVE';
  if (isPast || settledAtTargetClose) {
    if (currentProfit >= targetProfit) {
      status = 'ACHIEVED';
    } else {
      status = 'OVERDUE';
    }
  } else {
    if (currentProfit >= targetProfit) {
      status = 'CURRENTLY_ACHIEVED';
    } else {
      status = 'ACTIVE';
    }
  }

  const calendarMonthBuckets = generateCalendarMonthBuckets(
    startParsed.dateObj,
    targetParsed.dateObj,
    gap,
    remainingDays
  );

  return {
    targetCumulativeProfit: targetProfit,
    currentCumulativeProfit: currentProfit,
    gap,
    targetDate: `${targetParsed.year}-${String(targetParsed.month).padStart(2, '0')}-${String(targetParsed.day).padStart(2, '0')}`,
    asOfDate: `${startParsed.year}-${String(startParsed.month).padStart(2, '0')}-${String(startParsed.day).padStart(2, '0')}`,
    remainingDays,
    averageMonthLength: AVERAGE_DAYS_PER_MONTH,
    remainingMonthEquivalent,
    monthlyAverageTarget,
    calendarMonthBuckets,
    status,
    isOverdue: status === 'OVERDUE',
    isAchieved: status === 'ACHIEVED',
    isCurrentlyAchieved: status === 'CURRENTLY_ACHIEVED',
    isActive: status === 'ACTIVE',
  };
}
