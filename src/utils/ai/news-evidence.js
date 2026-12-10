// 财经资讯证据契约：来源、时间、事件簇和可用于风险许可的最低门槛。

const PRIMARY_DOMAINS = new Set([
  'pbc.gov.cn', 'csrc.gov.cn', 'sse.com.cn', 'szse.cn', 'safe.gov.cn',
  'stats.gov.cn', 'mof.gov.cn', 'gov.cn', 'chinabond.com.cn', 'csindex.com.cn',
]);

const PROFESSIONAL_DOMAINS = new Set([
  'caixin.com', 'yicai.com', 'cls.cn', 'wallstreetcn.com', 'stcn.com',
  '21jingji.com', 'jin10.com', 'jrj.com.cn',
]);

const EXPIRY_HOURS = Object.freeze({ macro: 72, market: 24, bond: 48, fund: 48 });

export const classifyNewsSourceTier = (url) => {
  const domain = getNewsDomain(url);
  if (!domain) return 'context';
  if ([...PRIMARY_DOMAINS].some(candidate => domain === candidate || domain.endsWith(`.${candidate}`))) {
    return 'primary';
  }
  if ([...PROFESSIONAL_DOMAINS].some(candidate => domain === candidate || domain.endsWith(`.${candidate}`))) {
    return 'professional';
  }
  return 'context';
};

export const getNewsDomain = (url) => {
  if (typeof url !== 'string' || !url.trim()) return '';
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
};

export const buildNewsEvidencePacket = (items, topic = 'market', now = new Date().toISOString()) => {
  const nowDate = new Date(now);
  const nowIso = Number.isNaN(nowDate.getTime()) ? new Date().toISOString() : nowDate.toISOString();
  const enriched = (Array.isArray(items) ? items : []).map(item => normalizeNewsItem(item, topic, nowIso));
  const eligibleClusters = new Set();
  const groups = new Map();

  for (const item of enriched) {
    if (!groups.has(item.eventCluster)) groups.set(item.eventCluster, []);
    groups.get(item.eventCluster).push(item);
  }

  for (const [cluster, clusterItems] of groups) {
    const timely = clusterItems.filter(item => item.dataGaps.length === 0 && item.expiresAt >= nowIso);
    const hasPrimary = timely.some(item => item.sourceTier === 'primary' && item.evidenceForm === 'DIRECT_SOURCE_DOCUMENT');
    const professionalDomains = new Set(
      timely
        .filter(item => item.sourceTier === 'professional' && item.evidenceForm !== 'SEARCH_SUMMARY')
        .map(item => item.domain)
    );
    if (hasPrimary || professionalDomains.size >= 2) eligibleClusters.add(cluster);
  }

  const finalItems = enriched.map(item => ({
    ...item,
    evidenceEligible: eligibleClusters.has(item.eventCluster) && item.evidenceForm !== 'SEARCH_SUMMARY',
  }));
  return {
    items: finalItems,
    actionableClusters: [...eligibleClusters].sort(),
  };
};

const normalizeNewsItem = (item, topic, nowIso) => {
  const source = typeof item?.source === 'string' && item.source.trim() ? item.source.trim() : 'unknown';
  const url = typeof item?.url === 'string' ? item.url.trim() : '';
  const publication = normalizeTimestamp(item?.publishedAt || item?.time);
  const expiryHours = EXPIRY_HOURS[topic] || EXPIRY_HOURS.market;
  const gaps = [];
  if (!getNewsDomain(url)) gaps.push('missing_url');
  if (!publication) gaps.push('missing_publication_time');
  const title = typeof item?.title === 'string' ? item.title.trim() : '';
  const content = typeof item?.content === 'string' ? item.content.trim() : '';
  const eventCluster = typeof item?.eventCluster === 'string' && item.eventCluster.trim()
    ? item.eventCluster.trim()
    : makeEventCluster(title, content);
  return {
    title,
    content,
    source,
    url,
    domain: getNewsDomain(url),
    time: publication,
    publishedAt: publication,
    firstSeenAt: normalizeTimestamp(item?.firstSeenAt) || nowIso,
    expiresAt: publication ? new Date(new Date(publication).getTime() + expiryHours * 3600000).toISOString() : '',
    sourceTier: classifyNewsSourceTier(url),
    retrieval: item?.retrieval || 'unknown',
    evidenceForm: ['keyword_news', 'semantic_news', 'keyword_news_fallback'].includes(item?.retrieval)
      ? 'SEARCH_SUMMARY'
      : item?.retrieval === 'direct_source_document' ? 'DIRECT_SOURCE_DOCUMENT' : 'SYNDICATED_OR_UNKNOWN',
    qualityFlags: ['keyword_news', 'semantic_news', 'keyword_news_fallback'].includes(item?.retrieval)
      ? ['SEARCH_SUMMARY_NOT_ORIGINAL_DOCUMENT']
      : [],
    eventCluster,
    dataGaps: gaps,
  };
};

const normalizeTimestamp = (value) => {
  if (typeof value !== 'string' || !value.trim()) return '';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? '' : parsed.toISOString();
};

const makeEventCluster = (title, content) => {
  const text = `${title} ${content}`.toLowerCase().replace(/[^\u4e00-\u9fffa-z0-9]/g, '');
  return text.slice(0, 48) || 'unclassified';
};
