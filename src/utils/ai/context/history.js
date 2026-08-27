// 历史消息降采样 — 今日全量 + 跨日摘要压缩
// 今日：保留最近 N 轮（默认 6 条消息 = 3 轮对话）
// 跨日：提取 [本轮摘要] 行 → 合并为单条 compact 消息
// 同时清洗掉雷达开关、thinking div 等噪音

import { splitLegacyThinking } from '../../conversationMeta';

const RADAR_PATTERNS = [
  /🚨\s*【[^】]*】?\s*大盘雷达[^\n]*\n?/g,
  /【系统指令：用户已手动关闭大盘雷达[^】]*】/g,
  /(?:纯净模式|雷达(?:状态|已(?:开启|关闭)))[^\n]*\n?/g,
];

const THINKING_PATTERN = /### 🧠 AI (?:深度多轮)?思考过程\n<div[^>]*>[\s\S]*?<\/div>\n\n/g;
const CURRENT_HISTORY_LABEL = '[MODEL_HISTORY_CONTEXT | REVALIDATE_CURRENT_DATA]';
const HISTORICAL_STRATEGY_LABEL = 'HISTORICAL_STRATEGY_CONTEXT | REVALIDATE_CURRENT_DATA';
const LEGACY_HISTORY_LABEL_PATTERN = /\[?HISTORICAL_MODEL_INFERENCE\s*\|\s*NOT_CURRENT_FACT\s*\|/g;
const LEGACY_CURRENT_LABEL_PATTERN = /\[MODEL_HISTORY_NOT_CURRENT_FACT\]/g;
const normalizeLegacyHistoryLabels = content => content
  .replace(LEGACY_HISTORY_LABEL_PATTERN, `[${HISTORICAL_STRATEGY_LABEL} |`)
  .replace(LEGACY_CURRENT_LABEL_PATTERN, CURRENT_HISTORY_LABEL)
  .replace(/\bHISTORICAL_MODEL_INFERENCE\b/g, 'HISTORICAL_STRATEGY_CONTEXT')
  .replace(/\bMODEL_HISTORY_NOT_CURRENT_FACT\b/g, 'MODEL_HISTORY_CONTEXT')
  .replace(/\bNOT_CURRENT_FACT\b/g, 'REVALIDATE_CURRENT_DATA');
const toProviderHistoryMessage = (role, content) => ({ role, content });

// 发送给编排器的历史只排除本轮刚追加的用户消息，欢迎语等旧消息交由配对逻辑处理。
export const selectPriorChatHistory = (messages) => {
  if (!Array.isArray(messages) || messages.length === 0) return [];
  return messages[messages.length - 1]?.role === 'user' ? messages.slice(0, -1) : messages;
};

const pairConversationTurns = (messages) => {
  const turns = [];
  let pendingUser = null;

  for (const message of Array.isArray(messages) ? messages : []) {
    if (message?.role === 'user') {
      // 连续 user 消息表示前一个问题没有对应回答；保留问题，但绝不把后续 assistant 当作它的回答。
      if (pendingUser) turns.push({ user: pendingUser, assistant: null });
      pendingUser = message;
      continue;
    }

    if (message?.role === 'assistant') {
      // 欢迎语、被删除问题遗留的回答、连续 assistant 消息都没有可配对的 user，直接跳过。
      if (!pendingUser) continue;
      turns.push({ user: pendingUser, assistant: message });
      pendingUser = null;
    }
  }

  if (pendingUser) turns.push({ user: pendingUser, assistant: null });
  return turns;
};

const flattenTurns = (turns) => turns.flatMap(({ user, assistant }) => (
  assistant ? [user, assistant] : [user]
));

export const downsampleHistory = (msgs, settings) => {
  if (!Array.isArray(msgs) || msgs.length === 0) return [];

  const todayStr = new Date().toDateString();
  const MAX_TODAY_ROUNDS = settings?.maxHistoryMessages || 6;
  const MAX_OLDER_ROUNDS = Math.max(1, Math.floor(MAX_TODAY_ROUNDS / 3));
  const MAX_SUMMARY_CHARS = 500; // 每条跨日摘要最大字符数

  // 先按真实 role 组装 user-assistant 回合，再按用户消息日期分组。
  // 不使用固定步长，避免欢迎语、删除消息或连续同角色消息造成角色错位。
  const todayTurns = [];
  const olderTurns = [];
  for (const turn of pairConversationTurns(msgs)) {
    const msgDate = turn.user?.timestamp ? new Date(turn.user.timestamp).toDateString() : null;
    if (msgDate === todayStr) todayTurns.push(turn);
    else olderTurns.push(turn);
  }

  // 今日：截断最近 N 轮
  const recentToday = flattenTurns(todayTurns.slice(-MAX_TODAY_ROUNDS));

  // 跨日：提取摘要 + 压缩
  const recentOlder = olderTurns.slice(-MAX_OLDER_ROUNDS);
  const olderCompressed = [];
  for (const { user: uMsg, assistant: aMsg } of recentOlder) {
    let aiSummary = '';
    if (aMsg?.content) {
      // 尝试多种摘要提取格式（兼容 AI 可能偏离格式的情况）
      const patterns = [
        /\[本轮摘要\]\s*([\s\S]*?)(?:\n\n|$)/,       // 标准格式
        /(?:摘要|总结|核心结论)[：:]\s*([\s\S]*?)(?:\n\n|$)/i, // 备用格式
      ];
      for (const pat of patterns) {
        const m = aMsg.content.match(pat);
        if (m?.[1]?.trim()) {
          aiSummary = m[1].trim();
          break;
        }
      }
      // 若无摘要，从 AI 回复开头提取前一句话作为兜底
      if (!aiSummary) {
        const firstPara = splitLegacyThinking(aMsg.content).content
          .replace(THINKING_PATTERN, '')
          .replace(/^#{1,4}\s.*\n/gm, '')
          .trim();
        const firstSentence = firstPara.match(/^([^。！？\n]{20,200})/);
        if (firstSentence?.[1]) {
          aiSummary = firstSentence[1] + '…';
        }
      }
    }

    const dateLabel = uMsg.timestamp ? new Date(uMsg.timestamp).toDateString() : '?';
    const userText = (uMsg.content || '').substring(0, 200); // 截断过长用户消息
    const summaryText = aiSummary ? aiSummary.substring(0, MAX_SUMMARY_CHARS) : '';

    olderCompressed.push({
      role: 'user',
      content: `[${HISTORICAL_STRATEGY_LABEL} | ${dateLabel}] 历史策略上下文（可继承策略框架、用户偏好、条件与未完成决策；当前行情、许可、净值、金额与执行状态必须重新核验） | 用户旧指令: ${userText}${summaryText ? ` | 模型当时推断: ${summaryText}` : ''}`
    });
  }

  // 合并 + 清洗
  const merged = [...olderCompressed, ...recentToday];

  return merged.map(msg => {
    let content = msg.content || '';
    // 清洗 assistant 消息，但保留可延续的策略上下文；当前事实必须由本轮证据重新确认。
    if (msg.role === 'assistant') {
      content = normalizeLegacyHistoryLabels(splitLegacyThinking(content).content.replace(THINKING_PATTERN, ''));
      if (!content.includes('MODEL_HISTORY_CONTEXT')) {
        content = `${CURRENT_HISTORY_LABEL} 这是模型先前回复，可继承策略框架、用户偏好、条件与未完成决策；当前行情、许可、净值、金额与执行状态必须重新核验，不能把旧文本当作已执行事实。\n${content}`;
      }
    }
    // 清洗雷达相关噪音
    for (const pat of RADAR_PATTERNS) {
      content = content.replace(pat, '');
    }
    return toProviderHistoryMessage(msg.role, content);
  });
};
