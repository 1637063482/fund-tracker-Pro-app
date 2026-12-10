// 对话标题与最近活跃对话的元数据规则

const LEGACY_THINKING_PATTERN = /^###\s+[^\n]*\bAI\b[^\n]*(?:\r?\n)<div\b[^>]*>([\s\S]*?)<\/div>\s*/i;
const THINK_TAG_PATTERN = /<think>([\s\S]*?)<\/think>\s*/ig;
const INTERNAL_AUDIT_FIELDS = ['auditMetadata', 'internalAuditMetadata', 'evidenceIssues', 'terminationReason'];

export function splitLegacyThinking(content) {
  if (typeof content !== 'string' || !content) return { content, reasoning: null };

  let mainContent = content;
  const reasoningParts = [];
  const legacyMatch = mainContent.match(LEGACY_THINKING_PATTERN);
  if (legacyMatch) {
    reasoningParts.push(legacyMatch[1]);
    mainContent = mainContent.slice(legacyMatch[0].length);
  }

  mainContent = mainContent.replace(THINK_TAG_PATTERN, (_, embeddedReasoning) => {
    reasoningParts.push(embeddedReasoning);
    return '';
  });

  return {
    content: mainContent.trim(),
    reasoning: reasoningParts.length > 0 ? reasoningParts.join('\n\n').trim() : null,
  };
}

const serializeConversationMessage = message => {
  if (!message || typeof message !== 'object') return message;
  const serialized = { ...message };
  for (const field of INTERNAL_AUDIT_FIELDS) delete serialized[field];

  if (Object.prototype.hasOwnProperty.call(message, 'reasoning')) {
    serialized.reasoning = typeof message.reasoning === 'string' && message.reasoning.trim()
      ? message.reasoning.trim()
      : null;
  }
  if (Object.prototype.hasOwnProperty.call(message, 'pendingActions')) {
    serialized.pendingActions = Array.isArray(message.pendingActions) ? message.pendingActions : [];
  }
  return serialized;
};

const pad2 = value => String(value).padStart(2, '0');
const GENERATED_TITLE_PATTERN = /^新对话(?:\s+\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}|\s+\d{1,2}月\d{1,2}日\s+\d{2}:\d{2})$/;

export function formatNewConversationTitle(date = new Date()) {
  return `新对话 ${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

export function truncateConversationTitle(content, maxLength = 30) {
  const text = String(content || '').trim();
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength)}...`;
}

export function isGeneratedConversationTitle(title) {
  const text = String(title || '').trim();
  return !text || text === '新对话' || text === '默认对话' || GENERATED_TITLE_PATTERN.test(text);
}

export function getFirstUserMessage(messages = []) {
  return messages.find(message => message?.role === 'user' && String(message.content || '').trim());
}

export function getConversationTitle(messages = [], metadata = {}) {
  const existingTitle = String(metadata.title || '').trim();
  if (metadata.titleLocked === true) return existingTitle || '新对话';

  // 旧数据没有 titleLocked 时，非系统生成的标题按手动标题兼容处理。
  if (metadata.titleLocked === undefined && existingTitle && !isGeneratedConversationTitle(existingTitle)) {
    return existingTitle;
  }

  const firstUserMessage = getFirstUserMessage(messages);
  return firstUserMessage ? truncateConversationTitle(firstUserMessage.content) : (existingTitle || '新对话');
}

export function isConversationTitleLocked(metadata = {}) {
  const existingTitle = String(metadata.title || '').trim();
  return Boolean(metadata.titleLocked === true
    || (metadata.titleLocked === undefined && existingTitle && !isGeneratedConversationTitle(existingTitle)));
}

export function buildConversationPatch(messages = [], metadata = {}, now = new Date()) {
  const titleLocked = isConversationTitleLocked(metadata);
  const timestamp = now instanceof Date ? now.toISOString() : new Date(now).toISOString();

  return {
    messages: messages.map(serializeConversationMessage),
    title: getConversationTitle(messages, { ...metadata, titleLocked }),
    titleLocked,
    createdAt: metadata.createdAt || timestamp,
    lastActiveAt: timestamp,
  };
}

export function getConversationActivityTime(conversation = {}) {
  return conversation.lastActiveAt || conversation.updatedAt || conversation.createdAt || '';
}

export function sortConversationEntries(conversations = {}) {
  return Object.entries(conversations).sort(([, left], [, right]) => {
    const rightTime = new Date(getConversationActivityTime(right)).getTime() || 0;
    const leftTime = new Date(getConversationActivityTime(left)).getTime() || 0;
    return rightTime - leftTime;
  });
}

export function selectLastActiveConversation(conversations = {}, preferredId) {
  if (preferredId && conversations[preferredId]) return preferredId;

  const entries = Object.entries(conversations);
  if (entries.length === 0) return 'default';

  const [latestId] = entries.sort(([, left], [, right]) => {
    const rightTime = new Date(getConversationActivityTime(right)).getTime() || 0;
    const leftTime = new Date(getConversationActivityTime(left)).getTime() || 0;
    return rightTime - leftTime;
  })[0] || [];

  return latestId || 'default';
}
