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

const MARKET_DECISION_COMPLETION_SECTIONS = Object.freeze([
  { key: 'conclusion', label: '结论与当前姿态' },
  { key: 'evidence', label: '核心证据看板', requiresTable: true },
  { key: 'scenarios', label: '未来 7 / 20 个交易日情景', requiresTable: true },
  { key: 'portfolio', label: '对当前组合的含义与条件式行动' },
  { key: 'counterEvidence', label: '反证、盲区与下一次复核触发' },
]);

const normalizeHeading = line => line
  .replace(/^\s*#{1,6}\s*/, '')
  .replace(/\s+#+\s*$/, '')
  .replace(/\s+/g, '')
  .trim();

const isMatchingHeading = (line, label) => {
  const normalizedLine = normalizeHeading(line);
  const normalizedLabel = label.replace(/\s+/g, '');
  return normalizedLine === normalizedLabel
    || normalizedLine.startsWith(`${normalizedLabel}：`)
    || normalizedLine.startsWith(`${normalizedLabel}:`);
};

const getHeadingRanges = content => {
  const lines = content.split(/\r?\n/);
  const headings = lines.map((line, index) => {
    const match = line.match(/^\s*(#{1,6})(?:\s+|(?=\S))/);
    return match ? { line, index, level: match[1].length } : null;
  }).filter(Boolean);
  return { lines, headings };
};

const hasMarkdownTable = lines => {
  const isTableRow = line => {
    const trimmed = line.trim();
    if (!trimmed || !trimmed.includes('|')) return false;
    const cells = trimmed.replace(/^\|/, '').replace(/\|$/, '').split('|');
    return cells.length >= 2 && cells.some(cell => cell.trim());
  };
  const isTableDivider = line => {
    const trimmed = line.trim();
    if (!trimmed || !trimmed.includes('|')) return false;
    const cells = trimmed.replace(/^\|/, '').replace(/\|$/, '').split('|');
    return cells.length >= 2 && cells.every(cell => /^\s*:?-{3,}:?\s*$/.test(cell));
  };

  return lines.some((line, index) => isTableRow(line) && isTableDivider(lines[index + 1] || ''));
};

export const assessMarketDecisionCompleteness = content => {
  const source = typeof content === 'string' ? content : '';
  const { lines, headings } = getHeadingRanges(source);
  const missingSections = [];
  const presentSections = [];

  for (const section of MARKET_DECISION_COMPLETION_SECTIONS) {
    const heading = headings.find(({ line }) => isMatchingHeading(line, section.label));
    if (!heading) {
      missingSections.push(section.label);
      continue;
    }

    const nextHeading = headings.find(({ index, level }) => (
      index > heading.index && level <= heading.level
    ));
    const sectionLines = lines.slice(heading.index + 1, nextHeading?.index || lines.length);
    const hasSectionContent = sectionLines.some(line => line.trim());
    const hasTable = section.requiresTable && hasMarkdownTable(sectionLines);
    if (!hasSectionContent || (section.requiresTable && !hasTable)) {
      missingSections.push(section.requiresTable && !hasTable
        ? `${section.label}（需 Markdown 表格）`
        : section.label);
      continue;
    }
    presentSections.push(section.label);
  }

  return {
    complete: missingSections.length === 0,
    missingSections,
    presentSections,
  };
};

export const isMarketDecisionComplete = content => assessMarketDecisionCompleteness(content).complete;

export const buildMarketDecisionCompletionPrompt = missingSections => {
  const sections = Array.isArray(missingSections) && missingSections.length > 0
    ? missingSections.join('、')
    : MARKET_DECISION_COMPLETION_SECTIONS.map(section => section.label).join('、');
  return [
    '请补全现有市场决策分析，当前正文缺少以下区块：',
    sections,
    '保留已有事实、来源、时间和证据边界；无法确认的内容明确写 DATA_GAP，不得编造或把缺失证据写成确定结论。',
    '只返回完整、可读的 Markdown 正文，不执行任何写动作；确有必要时只能继续调用现有只读工具。核心证据看板和未来 7 / 20 个交易日情景必须保留 Markdown 表格。',
  ].join('\n');
};

export const buildMarketReviewSnapshotCompletionPrompt = (evidenceRecords = []) => {
  const refs = (Array.isArray(evidenceRecords) ? evidenceRecords : [])
    .map(item => {
      if (typeof item === 'string') return item;
      const callId = String(item?.callId || '').trim();
      if (!callId) return '';
      const status = String(item?.status || 'UNKNOWN').trim().toUpperCase();
      const toolName = String(item?.toolName || '').trim();
      return `${callId} (${toolName || 'read_tool'}; ${status})`;
    })
    .filter(Boolean);
  return [
    '本轮已返回市场分析正文，但尚未形成市场复核记录。请在保留原正文和回答协议的前提下，基于本轮真实读取工具结果调用 store_scoring_snapshot。',
    refs.length > 0
      ? `本轮可引用的真实读取证据 call.id 及状态：${refs.join('、')}`
      : '本轮没有可确认的真实读取证据。此时不得伪造 evidenceRefs、评分、风险许可、金额或任何市场事实；不要创建市场复核记录。',
    '只可把上面列出的本轮读取工具 call.id 放入 evidenceRefs；READY 证据可形成正式记录，非 READY 证据由运行时降级为 DEGRADED_ATTEMPT。marketAssessment 与许可、金额字段必须由模型基于真实证据填写，代码不会代填。',
    '本次只补存 market review snapshot，不要为了补全强制新增待办或备忘录；待办/备忘录仍仅在实际计划或跨轮判断需要时由模型自行调用。不要再次调用已经产生 score_record 的快照。',
    '补全调用后，如需返回最终文本，保留原有面向用户正文，不要把工具字段、claims、proposedActions 或 evidenceRefs 混入正文。',
  ].join('\n');
};
