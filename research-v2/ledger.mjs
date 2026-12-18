// 只读清点旧账本。按白名单提取数据，不载入配置或执行金额表达式。
export function dayNumber(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
  const time = Date.parse(date + 'T00:00:00Z')
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === date
    ? time / 86400000 : null
}

function toDate(day) {
  return new Date(day * 86400000).toISOString().slice(0, 10)
}

function decimal(value) {
  if (!['string', 'number'].includes(typeof value)) return null
  const s = String(value).trim()
  return /^-?\d{1,16}(\.\d{1,12})?$/.test(s) ? s : null
}

const TYPES = new Set(['buy', 'sell', 'fee', 'dividend_cash', 'dividend_reinvest'])
export function inspectBackup(input) {
  if (!Array.isArray(input?.funds)) throw new Error('INVALID_FUNDS')
  return input.funds.map((fund, i) => {
    if (!fund || typeof fund !== 'object' || Array.isArray(fund)) throw new Error('INVALID_FUND')
    const code = typeof fund.fundCode === 'string' && /^\d{6}$/.test(fund.fundCode) ? fund.fundCode : null
    const rows = Array.isArray(fund.transactions) ? fund.transactions : []
    const transactions = rows.map((row, j) => {
      const type = TYPES.has(row?.type) ? row.type : null
      const date = dayNumber(row?.date) === null ? null : row.date
      const confirmDate = dayNumber(row?.confirmDate) === null ? null : row.confirmDate
      const amount = decimal(row?.amountRaw)
      const sharesDelta = decimal(row?.sharesDelta)
      const gaps = []
      if (!type) gaps.push('TYPE')
      if (!date) gaps.push('DATE')
      if (amount === null) gaps.push('AMOUNT')
      if (!confirmDate || (date && confirmDate < date)) gaps.push('CONFIRM_DATE')
      if (['buy','sell','dividend_reinvest'].includes(type) &&
          (!sharesDelta || !(type === 'sell' ? Number(sharesDelta) < 0 : Number(sharesDelta) > 0))) gaps.push('SHARE_DELTA')
      return { line: j + 1, type, date, amount, confirmDate, sharesDelta, gaps }
    })
    return { row: i + 1, code, archived: fund.isArchived === true, shares: decimal(fund.shares),
      transactions, status: transactions.length ? 'UNRECONCILED' : 'NO_HISTORY', redeemableShares: null }
  })
}

// 以原确认日为锚，每期独立顺延。日历显式给出，缺失时保留未知。
export function maturity(anchor, periodDays, cycle, calendar) {
  const start = dayNumber(anchor)
  if (start === null || ![periodDays, cycle].every(n => Number.isInteger(n) && n >= 1 && n <= 10000))
    throw new Error('INVALID_TERM')
  const target = start + periodDays * cycle - 1
  if (target > dayNumber('9999-12-01')) throw new Error('TERM_OUT_OF_RANGE')
  const nominal = toDate(target)
  for (let offset = 0; offset <= 30; offset++) {
    const date = toDate(target + offset)
    const state = calendar && Object.hasOwn(calendar, date) ? calendar[date] : undefined
    if (state === true) return { nominal, date }
    if (state !== false) break
  }
  return { nominal, date: null }
}

// 仅给出候选到期日，绝不由金额或最新净值反推确切份额。
export function checkWindow({ anchor, estimatedAnchor, periodDays, cycle, calendar, asOf }) {
  if (dayNumber(asOf) === null) throw new Error('INVALID_DATE')
  if (anchor == null && estimatedAnchor == null) return { status: 'UNKNOWN_ANCHOR', redeemableShares: null }
  const { nominal, date } = maturity(anchor ?? estimatedAnchor, periodDays, cycle, calendar)
  const status = !date ? 'UNKNOWN_CALENDAR' : anchor == null ? 'ESTIMATE'
    : date === asOf ? 'DUE_REVIEW' : date < asOf ? 'PAST' : 'FUTURE'
  return { nominal, date, status, redeemableShares: null }
}

// 真实状态仅从独立对账服务的最新快照构建。待确认订单只占用资源。
export function realPosition(snapshot) {
  if (snapshot?.book !== 'REAL' || snapshot.reconciled !== true ||
      !Number.isSafeInteger(snapshot.revision) || snapshot.revision < 1) throw new Error('INVALID_BOOK')
  const { revision, cashFen, units, heldFen, frozenUnits } = snapshot
  if (![cashFen, units, heldFen, frozenUnits].every(n => Number.isSafeInteger(n) && n >= 0) ||
      heldFen > cashFen || frozenUnits > units) throw new Error('INVALID_BALANCE')
  return { revision, cashFen, units, availableFen: cashFen - heldFen, freeUnits: units - frozenUnits }
}
