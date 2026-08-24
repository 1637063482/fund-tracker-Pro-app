// 轻量判断 — 仅问候/感谢/帮助类 → true，其余全部 false（走全量注入）
const LIGHT_PATTERNS = [
  /^(你好|hi|hello|谢谢|感谢|再见|拜拜|帮助|help|你能做什么|你会什么|功能|介绍一下)[！!。.]*$/i,
  /^(嗯|哦|好|ok|好的|知道了|明白了)[！!。.]*$/i,
];

export const isLightMessage = (message) => {
  if (!message || !message.trim()) return true;
  const msg = message.trim();
  for (const pattern of LIGHT_PATTERNS) {
    if (pattern.test(msg)) return true;
  }
  return false;
};

const LIGHT_MARKET_OUTLOOK_PATTERNS = [
  /^(?:近期|最近|当前|现在)?(?:的)?(?:市场|大盘|指数|行情|走势).*(?:怎么看|如何|看法|观点|趋势|怎么样)/i,
  /^(?:近期|最近|当前|现在).*(?:市场|大盘|指数|行情|走势)/i,
];
const PERSONALIZED_MARKET_REQUEST = /我(?:的)?(?:持仓|组合|基金|金额)|怎么操作/i;
const FORMAL_MARKET_REQUEST = /正式复核|收盘复核|更新市场历史|保存快照|生成待办|备忘录|精确交易|交易金额|仓位|风险许可|允许新增风险|买入|卖出|加仓|减仓/i;

export const isLightMarketOutlook = (message) => {
  const msg = String(message || '').trim();
  if (!msg || FORMAL_MARKET_REQUEST.test(msg) || PERSONALIZED_MARKET_REQUEST.test(msg)) return false;
  return LIGHT_MARKET_OUTLOOK_PATTERNS.some(pattern => pattern.test(msg));
};

// 已废弃 — 以前用于异步上下文分析，现在由 orchestrator 直接调用 isLightMessage
// 保留符号以维持 index.js 的导出兼容
export const analyzeContext = async () => ({ isLight: false });
export const fastPath = () => ({ isLight: false });
