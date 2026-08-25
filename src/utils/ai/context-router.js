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
const FORMAL_MARKET_REQUEST = /正式复核|收盘复核|更新市场历史|保存快照|生成待办|备忘录|(?:更新|写入|添加|删除|修改).{0,6}(?:待办|记账)|记账|精确交易|交易金额|仓位|风险许可|允许新增风险/i;
const DIRECT_TRADE_REQUEST = /买入|卖出|加仓|减仓|建仓|调仓/i;
const NEGATED_TRADE_REQUEST = /(?:不|不要|无需|暂不|不建议|不宜|没有).{0,3}(?:买入|卖出|加仓|减仓|建仓|调仓|交易)/i;

const DECISION_ANALYSIS_VERBS = /分析|评价|研判|判断|评估|解读|推演|展望/i;
const DECISION_MARKET_CONTEXT = /(?:近期|最近|当前|现在|近来|这段时间).{0,5}(?:市场|行情|大盘|指数|走势)/i;
const DECISION_ACTION_CONTEXT = /(?:后续|接下来|下一步|应对|策略|操作|怎么做|怎么办|如何安排|行动)/i;

export const isFormalMarketRequest = (message) => {
  const msg = String(message || '').trim();
  if (!msg) return false;
  if (NEGATED_TRADE_REQUEST.test(msg) && !FORMAL_MARKET_REQUEST.test(msg)) return false;
  return FORMAL_MARKET_REQUEST.test(msg) || DIRECT_TRADE_REQUEST.test(msg);
};

export const isMarketDecisionAnalysis = (message) => {
  const msg = String(message || '').trim();
  if (!msg || isFormalMarketRequest(msg)) return false;
  return DECISION_ANALYSIS_VERBS.test(msg)
    && DECISION_MARKET_CONTEXT.test(msg)
    && DECISION_ACTION_CONTEXT.test(msg);
};

export const resolveContextMode = (message) => {
  if (isLightMessage(message)) return 'LIGHT';
  if (isFormalMarketRequest(message)) return 'FULL_REVIEW';
  if (isMarketDecisionAnalysis(message)) return 'MARKET_DECISION_ANALYSIS';
  if (isLightMarketOutlook(message)) return 'LIGHT_MARKET_OUTLOOK';
  return 'FULL_REVIEW';
};

export const isLightMarketOutlook = (message) => {
  const msg = String(message || '').trim();
  if (!msg || isFormalMarketRequest(msg) || isMarketDecisionAnalysis(msg) || PERSONALIZED_MARKET_REQUEST.test(msg)) return false;
  return LIGHT_MARKET_OUTLOOK_PATTERNS.some(pattern => pattern.test(msg));
};

// 已废弃 — 以前用于异步上下文分析，现在由 orchestrator 直接调用 isLightMessage
// 保留符号以维持 index.js 的导出兼容
export const analyzeContext = async () => ({ isLight: false });
export const fastPath = () => ({ isLight: false });
