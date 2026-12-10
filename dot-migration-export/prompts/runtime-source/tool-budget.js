// AI 工具调用预算：避免重复抓取和无止境横向对比，同时为候选基金保留独立核验链路。
export const MAX_TOOL_ROUNDS = 6;

const TOOL_CALL_LIMITS = Object.freeze({
  get_fund_comparison: 1,
  get_batch_fund_data: 1,
  get_financial_news: 1,
  google_macro_search: 1,
  tavily_news_search: 1,
  exa_research: 1,
  search_fund_products: 1,
  get_market_opportunities: 1,
  upsert_market_opportunities: 1,
  get_fund_history_data: 3,
  get_fund_risk_metrics: 3,
  get_realtime_fund_data: 3,
});

const OPPORTUNITY_TOOL_CALL_LIMITS = Object.freeze({
  get_batch_fund_data: 1,
  get_realtime_fund_data: 3,
  get_fund_history_data: 3,
  get_fund_risk_metrics: 3,
  get_fund_comparison: 1,
});

const stableSerialize = (value) => {
  if (Array.isArray(value)) return `[${value.map(stableSerialize).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableSerialize(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
};

export const getEffectiveToolLoopLimit = (configuredLimit) => {
  const parsedLimit = Number(configuredLimit);
  if (!Number.isFinite(parsedLimit) || parsedLimit <= 0) return MAX_TOOL_ROUNDS;
  return Math.min(Math.floor(parsedLimit), MAX_TOOL_ROUNDS);
};

export const createToolBudget = () => {
  const seenSignatures = new Set();
  const callsByName = new Map();
  const opportunityCallsByName = new Map();
  let opportunitySearchSeen = false;

  return {
    filter(toolCalls) {
      const allowed = [];
      const blocked = [];

      for (const toolCall of toolCalls || []) {
        const signature = `${toolCall.name}:${stableSerialize(toolCall.args || {})}`;
        const callLimit = TOOL_CALL_LIMITS[toolCall.name];
        const usedCount = callsByName.get(toolCall.name) || 0;
        const opportunityLimit = OPPORTUNITY_TOOL_CALL_LIMITS[toolCall.name];
        const opportunityUsedCount = opportunityCallsByName.get(toolCall.name) || 0;

        // execute_javascript 是 LLM 的探索性计算能力，不受本轮工具配额或重复签名去重限制。
        if (toolCall.name === 'execute_javascript') {
          allowed.push(toolCall);
          continue;
        }

        if (seenSignatures.has(signature)) {
          blocked.push({ ...toolCall, reason: '本轮已获取过相同数据，禁止重复调用；请基于已有结果给出结论。' });
          continue;
        }
        if (callLimit && usedCount >= callLimit) {
          if (!opportunitySearchSeen || !opportunityLimit || opportunityUsedCount >= opportunityLimit) {
            blocked.push({ ...toolCall, reason: `工具 ${toolCall.name} 已达到本轮调用上限；请基于已有结果给出结论。` });
            continue;
          }

          seenSignatures.add(signature);
          opportunityCallsByName.set(toolCall.name, opportunityUsedCount + 1);
          allowed.push(toolCall);
          continue;
        }

        seenSignatures.add(signature);
        callsByName.set(toolCall.name, usedCount + 1);
        if (toolCall.name === 'search_fund_products') opportunitySearchSeen = true;
        allowed.push(toolCall);
      }

      return { allowed, blocked };
    },
  };
};
