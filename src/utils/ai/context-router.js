// AI 请求上下文路由 — 默认完整复核，仅显式只读市场分析进入专用模式
const FORMAL_MARKET_REQUEST = /正式复核|收盘复核|更新市场历史|保存快照|生成待办|备忘录|(?:更新|写入|添加|删除|修改).{0,6}(?:待办|记账)|记账|精确交易|交易金额|仓位|风险许可|允许新增风险/i;
const DIRECT_TRADE_REQUEST = /买入|卖出|加仓|减仓|建仓|调仓/i;
const NEGATED_TRADE_REQUEST = /(?:不|不要|无需|暂不|不建议|不宜|没有).{0,3}(?:买入|卖出|加仓|减仓|建仓|调仓|交易)/i;
const NEGATED_WRITE_REQUEST = /(?:不|不要|无需|暂不|不需要|勿).{0,8}(?:保存|持久化|写入|记录|生成|创建|更新|修改|删除).{0,12}(?:待办|备忘录|卡片|记账|快照|机会池)?/i;
const DECISION_ANALYSIS_VERBS = /分析|评价|研判|判断|评估|解读|推演|展望/i;
const DECISION_MARKET_CONTEXT = /(?:近期|最近|当前|现在|近来|这段时间|本周|这周|本月).{0,8}(?:市场|行情|大盘|指数|走势)/i;
const DECISION_ACTION_CONTEXT = /(?:后续|接下来|下一步|应对|策略|操作|怎么做|怎么办|如何安排|行动)/i;

const MARKET_REVIEW_CONTEXT = /市场|行情|大盘|指数|走势|估值|广度|成交额|A股|上证|深证|创业板|科创板|沪深300/i;
const MARKET_REVIEW_INTENT = /分析|评价|研判|判断|评估|解读|推演|展望|怎么看|怎么样|看法|观点|后续|策略|操作|应对|复核|风险许可|保存快照/i;
const EXPLICIT_MARKET_REVIEW = /正式复核|收盘复核|更新市场历史|市场复核|保存快照|风险许可|允许新增风险/i;

export const isFormalMarketRequest = (message) => {
  const msg = String(message || '').trim();
  if (!msg) return false;
  if (NEGATED_TRADE_REQUEST.test(msg) && !FORMAL_MARKET_REQUEST.test(msg)) return false;
  if (NEGATED_WRITE_REQUEST.test(msg) && !/正式复核|收盘复核|更新市场历史/i.test(msg)) return false;
  return FORMAL_MARKET_REQUEST.test(msg) || DIRECT_TRADE_REQUEST.test(msg);
};

export const isMarketDecisionAnalysis = (message) => {
  const msg = String(message || '').trim();
  if (!msg || isFormalMarketRequest(msg)) return false;
  // 普通市场分析默认走完整取证但不持久化的决策分析模式；只有显式复核、保存或交易请求才进入 FULL_REVIEW。
  const hasMarketContext = MARKET_REVIEW_CONTEXT.test(msg) || DECISION_MARKET_CONTEXT.test(msg);
  const hasDecisionIntent = MARKET_REVIEW_INTENT.test(msg)
    || DECISION_ANALYSIS_VERBS.test(msg)
    || DECISION_ACTION_CONTEXT.test(msg)
    || /(?:如何|怎么|怎么办|怎么看|看法|影响)/i.test(msg);
  return hasMarketContext && hasDecisionIntent;
};

export const isSubstantiveMarketRequest = (message) => {
  const msg = String(message || '').trim();
  if (!msg || isMarketDecisionAnalysis(msg)) return false;
  if (!MARKET_REVIEW_CONTEXT.test(msg) && !EXPLICIT_MARKET_REVIEW.test(msg)) return false;
  return EXPLICIT_MARKET_REVIEW.test(msg) || MARKET_REVIEW_INTENT.test(msg);
};

export const resolveContextMode = (message) => {
  if (isFormalMarketRequest(message)) return 'FULL_REVIEW';
  if (isMarketDecisionAnalysis(message)) return 'MARKET_DECISION_ANALYSIS';
  return 'FULL_REVIEW';
};

// 已取消自动轻量路由；保留旧导出以避免外部调用方在升级时崩溃。
export const isLightMessage = () => false;
export const isLightMarketOutlook = () => false;

// 已废弃 — 以前用于异步上下文分析。
export const analyzeContext = async () => ({ isLight: false });
export const fastPath = () => ({ isLight: false });
