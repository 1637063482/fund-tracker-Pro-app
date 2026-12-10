// 本地 JSON 备份导出与基金保存载荷构建工具
import { evaluateExpression } from './helpers';

const roundMoney = (val) => Math.round((Number(val) || 0) * 100) / 100;
const pad2 = (n) => String(n).padStart(2, '0');

/**
 * 生成包含本地年月日与时分秒的备份文件名，避免同日多次导出文件名碰撞。
 */
export function buildBackupFilename(now = new Date()) {
  const datePart = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
  const timePart = `${pad2(now.getHours())}${pad2(now.getMinutes())}${pad2(now.getSeconds())}`;
  return `fund-tracker-backup-${datePart}_${timePart}.json`;
}

function computeFundValuation(fund, fundNavs = {}, { useLatestNavForArchived = false } = {}) {
  const isAuto = fund.mode === 'auto';
  const navObj = isAuto ? fundNavs?.[fund.fundCode] : null;
  const shouldUseLiveNav = isAuto && (!fund.isArchived || useLatestNavForArchived);
  const latestNav = shouldUseLiveNav
    ? (Number(navObj?.nav) || Number(fund.lastNav) || 0)
    : (Number(fund.lastNav) || 0);
  const latestNavDate = shouldUseLiveNav
    ? (navObj?.date || fund.lastNavDate || '')
    : (fund.lastNavDate || '');

  const sharesNum = Number(fund.shares) || 0;
  let preArchiveValue = isAuto
    ? roundMoney(sharesNum * latestNav)
    : roundMoney(evaluateExpression(fund.currentValueRaw) || 0);

  if (isAuto && preArchiveValue === 0 && fund.currentValueRaw) {
    const fallback = evaluateExpression(fund.currentValueRaw);
    if (!Number.isNaN(fallback)) preArchiveValue = roundMoney(fallback);
  }

  const currentValue = fund.isArchived ? 0 : preArchiveValue;
  const currentValueRaw = isAuto && !fund.isArchived && currentValue > 0
    ? String(currentValue)
    : (fund.currentValueRaw || '0');

  const fetchedAt = !fund.isArchived ? navObj?.fetchedAt : null;
  const updatedAt = fetchedAt && (!fund.updatedAt || fetchedAt > fund.updatedAt)
    ? fetchedAt
    : fund.updatedAt;

  return {
    latestNav,
    latestNavDate,
    preArchiveValue,
    currentValue,
    currentValueRaw,
    updatedAt,
  };
}

/**
 * 合并最新确认净值与动态估值结果，构造用于本地 JSON 导出的最新账本快照。
 */
export function buildBackupPayload({ funds = [], fundNavs = {}, settings = {} } = {}) {
  const normalizedFunds = (funds || []).map((fund) => {
    const valuation = computeFundValuation(fund, fundNavs);
    return {
      ...fund,
      currentValue: valuation.currentValue,
      currentValueRaw: valuation.currentValueRaw,
      lastNav: valuation.latestNav,
      lastNavDate: valuation.latestNavDate,
      ...(valuation.updatedAt !== undefined ? { updatedAt: valuation.updatedAt } : {}),
    };
  });

  return { funds: normalizedFunds, settings };
}

/**
 * 构建写入 Firestore 的基金文档载荷，确保自动模式同步最新净值、市值及同步时间戳。
 */
export function buildFundSavePayload(fund, fundNavs = {}, now = new Date()) {
  const valuation = computeFundValuation(fund, fundNavs, { useLatestNavForArchived: true });
  return {
    name: fund.name || '未命名基金',
    transactions: fund.transactions || [],
    currentValueRaw: valuation.currentValueRaw,
    currentValue: valuation.currentValue,
    exitValue: fund.isArchived ? (fund.exitValue || valuation.preArchiveValue) : (fund.exitValue || 0),
    mode: fund.mode === 'auto' ? 'auto' : 'manual',
    fundCode: fund.fundCode || '',
    shares: fund.shares ? Number(fund.shares) : 0,
    isArchived: !!fund.isArchived,
    lastNav: valuation.latestNav,
    lastNavDate: valuation.latestNavDate,
    redemptionFees: fund.redemptionFees || {},
    assetAllocation: fund.assetAllocation || { stock: '', bond: '', cash: '', fund: '', other: '' },
    updatedAt: now.toISOString(),
  };
}

/**
 * 导出最新账本为本地 JSON 文件（使用 Blob URL 以避开 data URI 长度限制）。
 */
export function exportBackupJson({ funds = [], fundNavs = {}, settings = {}, now = new Date() } = {}) {
  const payload = buildBackupPayload({ funds, fundNavs, settings });
  const dataStr = JSON.stringify(payload, null, 2);
  const filename = buildBackupFilename(now);
  const linkElement = document.createElement('a');
  let objectUrl = null;

  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' && typeof Blob !== 'undefined') {
    const blob = new Blob([dataStr], { type: 'application/json;charset=utf-8' });
    objectUrl = URL.createObjectURL(blob);
    linkElement.href = objectUrl;
  } else {
    linkElement.setAttribute('href', 'data:application/json;charset=utf-8,' + encodeURIComponent(dataStr));
  }

  linkElement.download = filename;
  linkElement.style.display = 'none';
  document.body.appendChild(linkElement);
  linkElement.click();
  document.body.removeChild(linkElement);

  if (objectUrl && typeof URL.revokeObjectURL === 'function') {
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  }
  return { filename, payload };
}
