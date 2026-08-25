// 市场决策分析模式合同 — Provider 只读工具边界与运行时拒绝码

export const MARKET_DECISION_ANALYSIS = 'MARKET_DECISION_ANALYSIS';

export const MARKET_DECISION_ALLOWED_TOOL_NAMES = new Set([
  'get_market_historical_intraday',
  'get_index_valuation',
  'get_recent_scores',
  'get_archive_market_history',
  'get_macro_data',
  'get_cross_asset_data',
  'get_bond_market_data',
  'get_financial_news',
  'google_macro_search',
  'tavily_news_search',
  'exa_research',
  'get_market_microstructure',
  'get_market_opportunities',
  'get_realtime_fund_data',
  'get_batch_fund_data',
  'get_fund_history_data',
  'get_fund_comparison',
  'get_fund_transaction_history',
]);

export const MARKET_DECISION_WRITE_TOOL_NAMES = new Set([
  'update_ledger',
  'manage_plan_todo',
  'update_decision_memo',
  'store_scoring_snapshot',
  'upsert_market_opportunities',
]);

export const MARKET_DECISION_WRITE_TOOL_NOT_ALLOWED = 'MARKET_DECISION_WRITE_TOOL_NOT_ALLOWED';
export const MARKET_DECISION_TOOL_NOT_ALLOWED = 'MARKET_DECISION_TOOL_NOT_ALLOWED';

