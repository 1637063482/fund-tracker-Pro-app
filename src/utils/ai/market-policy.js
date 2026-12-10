// 市场风险许可边界：约束权益风险预算，不替代 LLM 的具体交易判断。
import { isTradingDayKey } from '../holidayCalendar';

export const EQUITY_RISK_PERMISSIONS = Object.freeze([
  Object.freeze({
    code: 'BLOCK',
    equityCeilingPct: 0,
    allowNewRisk: false,
    label: '暂停新增风险',
  }),
  Object.freeze({
    code: 'DEFENSIVE',
    equityCeilingPct: 5,
    allowNewRisk: false,
    label: '防守，维持不增',
  }),
  Object.freeze({
    code: 'NEUTRAL',
    equityCeilingPct: 8,
    allowNewRisk: true,
    label: '中性，允许有限再平衡',
  }),
  Object.freeze({
    code: 'OPPORTUNISTIC',
    equityCeilingPct: 10,
    allowNewRisk: true,
    label: '机会型，允许分批增加',
  }),
  Object.freeze({
    code: 'TREND_ALLOWED',
    equityCeilingPct: 12,
    allowNewRisk: true,
    label: '趋势许可，仍受硬上限约束',
  }),
]);

export const MARKET_REVIEW_TYPES = Object.freeze(['INTRADAY_ALERT', 'CLOSE_OFFICIAL']);
export const NO_PREVIOUS_PERMISSION = 'NONE';

export const getEquityRiskPermission = (code) => (
  EQUITY_RISK_PERMISSIONS.find(item => item.code === code) || null
);

const getPermissionRank = (code) => EQUITY_RISK_PERMISSIONS.findIndex(item => item.code === code);

const OUTLOOK_SCENARIOS = new Set(['RISK_ON', 'RANGE', 'RISK_OFF']);
const OUTLOOK_CONFIDENCE = new Set(['LOW', 'MEDIUM', 'HIGH']);
const EVIDENCE_SOURCE_ROLES = new Set(['SUPPORT', 'COUNTER', 'CONTEXT']);
const ENTRY_PLAYBOOK_POSTURES = new Set(['ACT_NOW', 'WAIT_FOR_TRIGGER', 'NO_CHASE', 'RISK_REDUCE']);
const ENTRY_PLAN_TARGET_TYPES = new Set(['MARKET']);
const ENTRY_PLAN_ACTIONS = new Set(['BUY', 'ADD', 'REENTER', 'WAIT', 'REDUCE', 'SELL', 'NO_CHASE']);
const FUTURE_ENTRY_ACTIONS = new Set(['BUY', 'ADD', 'REENTER', 'WAIT', 'NO_CHASE']);
const OPTIONAL_EVIDENCE_USES = new Set(['OPTIONAL', 'OPTIONAL_CONTEXT']);

const asText = (value) => (typeof value === 'string' ? value.trim() : '');

const isOptionalContextEvidence = entry => {
  const requiredFor = Array.isArray(entry?.requiredFor) ? entry.requiredFor : [];
  return requiredFor.length > 0
    && requiredFor.every(use => OPTIONAL_EVIDENCE_USES.has(asText(use).toUpperCase()));
};

const SHANGHAI_TIME_ZONE = 'Asia/Shanghai';
const DAY_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MARKET_OPEN_MINUTES = 9 * 60 + 30;
const MARKET_MORNING_CLOSE_MINUTES = 11 * 60 + 30;
const MARKET_AFTERNOON_OPEN_MINUTES = 13 * 60;
const MARKET_CLOSE_MINUTES = 15 * 60;

const toValidDate = value => {
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

const getShanghaiDateTimeParts = value => {
  const date = toValidDate(value);
  if (!date) return null;
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: SHANGHAI_TIME_ZONE,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date)
    .filter(part => part.type !== 'literal')
    .map(part => [part.type, part.value]));
  const year = Number(parts.year);
  const month = Number(parts.month);
  const day = Number(parts.day);
  const hour = Number(parts.hour);
  const minute = Number(parts.minute);
  if (![year, month, day, hour, minute].every(Number.isFinite)) return null;
  return {
    dayKey: `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    minutes: hour * 60 + minute,
  };
};

const toDayKey = value => {
  const text = asText(value);
  if (DAY_KEY_PATTERN.test(text)) return text;
  return getShanghaiDateTimeParts(value)?.dayKey || null;
};

const parseEvidenceCandidate = value => {
  const text = asText(value);
  if (!text) return null;
  if (DAY_KEY_PATTERN.test(text)) return {
    dayKey: text,
    timestampMs: null,
    closeEvidence: true,
  };
  const date = toValidDate(text);
  const parts = getShanghaiDateTimeParts(date);
  if (!parts) return null;
  return {
    dayKey: parts.dayKey,
    timestampMs: date.getTime(),
    closeEvidence: parts.minutes >= MARKET_CLOSE_MINUTES,
  };
};

const getEvidenceCandidateValues = entry => [
  entry?.tradingDate,
  entry?.date,
  entry?.asOfDate,
  entry?.asOf,
  entry?.observedAt,
  entry?.dataAsOf,
  entry?.data?.tradingDate,
  entry?.data?.date,
  entry?.data?.asOf,
].filter(Boolean);

const getReadyEvidenceEntries = review => [
  ...(Array.isArray(review?.evidenceTrace) ? review.evidenceTrace : []),
  ...(Array.isArray(review?.evidence) ? review.evidence : []),
].filter(entry => String(entry?.status || '').trim().toUpperCase() === 'READY');

const getReadyEvidenceCandidates = (review, readyEntries) => {
  const candidates = readyEntries.flatMap(entry => getEvidenceCandidateValues(entry)
    .map(parseEvidenceCandidate)
    .filter(Boolean));
  if (String(review?.evidenceStatus || '').trim().toUpperCase() === 'READY') {
    candidates.push(...[
      review?.marketAssessment?.dataAsOf,
      ...(Array.isArray(review?.marketAssessment?.evidenceSources)
        ? review.marketAssessment.evidenceSources.map(source => source?.asOf)
        : []),
    ].map(parseEvidenceCandidate).filter(Boolean));
  }
  return candidates;
};

const selectLatestEvidenceCandidate = (candidates, now, { closeOnly = false } = {}) => {
  const reference = getShanghaiDateTimeParts(now);
  if (!reference) return null;
  return candidates
    .filter(candidate => (
      isTradingDayKey(candidate.dayKey)
      && candidate.dayKey <= reference.dayKey
      && (candidate.timestampMs == null || candidate.timestampMs <= toValidDate(now).getTime())
      && (!closeOnly || candidate.closeEvidence)
    ))
    .sort((left, right) => (
      left.dayKey.localeCompare(right.dayKey)
      || (left.timestampMs == null ? Number.MAX_SAFE_INTEGER : left.timestampMs)
        - (right.timestampMs == null ? Number.MAX_SAFE_INTEGER : right.timestampMs)
    ))
    .at(-1) || null;
};

const hasReadyReviewEvidence = (review, readyEntries) => {
  const evidenceMode = asText(review?.evidenceMode).toUpperCase();
  const evidenceStatus = asText(review?.evidenceStatus).toUpperCase();
  if (evidenceMode === 'DATA_GAP' || ['DEGRADED', 'MISSING', 'STALE', 'ERROR', 'DISABLED'].includes(evidenceStatus)) return false;
  const entries = [
    ...(Array.isArray(review?.evidenceTrace) ? review.evidenceTrace : []),
    ...(Array.isArray(review?.evidence) ? review.evidence : []),
  ];
  const statuses = entries
    .filter(entry => !isOptionalContextEvidence(entry))
    .map(entry => asText(entry?.status).toUpperCase()).filter(Boolean);
  if (statuses.some(status => !['READY', 'DISABLED'].includes(status))) return false;
  if (evidenceStatus === 'READY') return true;
  return evidenceMode === 'READY_BACKED' && readyEntries.length > 0;
};

export const isActiveMarketSession = (now = new Date()) => {
  const parts = getShanghaiDateTimeParts(now);
  if (!parts || !isTradingDayKey(parts.dayKey)) return false;
  return (parts.minutes >= MARKET_OPEN_MINUTES && parts.minutes <= MARKET_MORNING_CLOSE_MINUTES)
    || (parts.minutes >= MARKET_AFTERNOON_OPEN_MINUTES && parts.minutes < MARKET_CLOSE_MINUTES);
};

export const normalizeMarketReviewTiming = (review, now = new Date()) => {
  if (!review || typeof review !== 'object') return review;
  if (!['INTRADAY_ALERT', 'CLOSE_OFFICIAL', 'DEGRADED_ATTEMPT'].includes(review.reviewType)) return review;

  const reference = getShanghaiDateTimeParts(now);
  const readyEntries = getReadyEvidenceEntries(review);
  const candidates = getReadyEvidenceCandidates(review, readyEntries);
  const latestEvidence = selectLatestEvidenceCandidate(candidates, now);
  const latestCloseEvidence = selectLatestEvidenceCandidate(candidates, now, { closeOnly: true });
  const evidenceReady = hasReadyReviewEvidence(review, readyEntries);
  const requestedReviewType = MARKET_REVIEW_TYPES.includes(review.requestedReviewType)
    ? review.requestedReviewType
    : MARKET_REVIEW_TYPES.includes(review.reviewType) ? review.reviewType : null;
  const actionDate = toDayKey(review.date);
  const activeSession = isActiveMarketSession(now);

  if (review.reviewType === 'DEGRADED_ATTEMPT' || !evidenceReady || !latestEvidence
    || (review.reviewType !== 'INTRADAY_ALERT' && !latestCloseEvidence)
    || (review.reviewType === 'INTRADAY_ALERT' && !activeSession && !latestCloseEvidence)) {
    return {
      ...review,
      date: latestCloseEvidence?.dayKey || latestEvidence?.dayKey || actionDate || reference?.dayKey || review.date,
      reviewType: 'DEGRADED_ATTEMPT',
      requestedReviewType,
    };
  }

  if (review.reviewType === 'INTRADAY_ALERT' && activeSession && reference?.dayKey) {
    return { ...review, date: reference.dayKey, reviewType: 'INTRADAY_ALERT' };
  }

  return {
    ...review,
    date: latestCloseEvidence.dayKey,
    reviewType: 'CLOSE_OFFICIAL',
  };
};

export const getDailyMarketReviewId = (date) => asText(date).replace(/\//g, '-');

export const selectLatestMarketReviews = (reviews) => {
  const latestByDate = new Map();
  // Prefer a formal review for a date, but keep a degraded attempt visible
  // when no formal review was successfully persisted for that date.
  for (const review of (Array.isArray(reviews) ? reviews : [])) {
    const date = asText(review?.date);
    if (!date) continue;
    const current = latestByDate.get(date);
    const reviewTime = Date.parse(review?.createdAt || '') || 0;
    const currentTime = Date.parse(current?.createdAt || '') || 0;
    const isFormal = review?.reviewType !== 'DEGRADED_ATTEMPT';
    const currentIsFormal = current?.reviewType !== 'DEGRADED_ATTEMPT';
    if (!current
      || (isFormal && !currentIsFormal)
      || (isFormal === currentIsFormal && reviewTime >= currentTime)) {
      latestByDate.set(date, review);
    }
  }
  return [...latestByDate.values()].sort((left, right) => {
    const rightTime = Date.parse(right?.createdAt || '') || 0;
    const leftTime = Date.parse(left?.createdAt || '') || 0;
    return rightTime - leftTime;
  });
};

const SUMMARY_TEXT_LIMIT = 180;
const SUMMARY_PLAN_LIMIT = 3;
const SUMMARY_SOURCE_LIMIT = 4;

const compactSummaryText = (value, limit = SUMMARY_TEXT_LIMIT) => {
  const text = asText(value);
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
};

const compactOutlook = (outlook) => (outlook && typeof outlook === 'object' ? {
  scenario: asText(outlook.scenario),
  confidence: asText(outlook.confidence),
  rationale: compactSummaryText(outlook.rationale),
  invalidation: compactSummaryText(outlook.invalidation),
} : null);

const compactPlan = (plan) => {
  if (!plan || typeof plan !== 'object') return null;
  return {
    ...(asText(plan.target) ? { target: compactSummaryText(plan.target, 80) } : {}),
    ...(asText(plan.targetType) ? { targetType: asText(plan.targetType) } : {}),
    ...(asText(plan.action) ? { action: asText(plan.action) } : {}),
    ...(asText(plan.entryWindow) ? { entryWindow: compactSummaryText(plan.entryWindow, 140) } : {}),
    ...(asText(plan.trigger) ? { trigger: compactSummaryText(plan.trigger, 140) } : {}),
    ...(asText(plan.amountPlan) ? { amountPlan: compactSummaryText(plan.amountPlan, 140) } : {}),
    ...(asText(plan.invalidation) ? { invalidation: compactSummaryText(plan.invalidation, 120) } : {}),
    ...(asText(plan.expiry) ? { expiry: compactSummaryText(plan.expiry, 100) } : {}),
  };
};

const isMarketOnlyPlan = (plan) => (
  plan?.targetType === 'MARKET'
  && !/\d{6}/.test(asText(plan.target))
);

const compactOutcome = (outcome) => (outcome && typeof outcome === 'object' ? {
  status: asText(outcome.status),
  ...(outcome.returnPct == null ? {} : { returnPct: outcome.returnPct }),
  ...(outcome.maxDrawdownPct == null ? {} : { maxDrawdownPct: outcome.maxDrawdownPct }),
  ...(outcome.asOfDate ? { asOfDate: asText(outcome.asOfDate) } : {}),
} : null);

const compactExistingDecisionSummary = (summary) => {
  const playbook = summary?.entryPlaybook;
  return {
    ...summary,
    ...(playbook && typeof playbook === 'object' ? {
      entryPlaybook: {
        ...playbook,
        plans: (Array.isArray(playbook.plans) ? playbook.plans : [])
          .filter(isMarketOnlyPlan)
          .slice(0, SUMMARY_PLAN_LIMIT)
          .map(compactPlan)
          .filter(Boolean),
      },
    } : {}),
    evidenceSources: (Array.isArray(summary?.evidenceSources) ? summary.evidenceSources : [])
      .slice(0, SUMMARY_SOURCE_LIMIT)
      .map(source => ({
        source: compactSummaryText(source?.source, 80),
        asOf: compactSummaryText(source?.asOf, 80),
        role: asText(source?.role),
      }))
      .filter(source => source.source && source.asOf && source.role),
  };
};

export const buildMarketReviewDigest = (review) => {
  if (!review || typeof review !== 'object') return null;
  if (review.decisionSummary && typeof review.decisionSummary === 'object') {
    return compactExistingDecisionSummary(review.decisionSummary);
  }

  if (review.reviewType === 'DEGRADED_ATTEMPT') {
    const context = review.assessmentContext && typeof review.assessmentContext === 'object'
      ? review.assessmentContext
      : {};
    return {
      summaryVersion: 1,
      date: asText(review.date),
      ...(review.createdAt ? { createdAt: asText(review.createdAt) } : {}),
      reviewType: 'DEGRADED_ATTEMPT',
      requestedReviewType: asText(review.requestedReviewType),
      evidenceStatus: 'DEGRADED',
      previousPermission: NO_PREVIOUS_PERMISSION,
      permissionChanged: false,
      changeReason: compactSummaryText(review.changeReason),
      dataAsOf: compactSummaryText(context.dataAsOf, 80),
      evidence: compactSummaryText(context.evidence),
      counterEvidence: compactSummaryText(context.counterEvidence),
      dataGaps: compactSummaryText(context.dataGaps),
      recommendedPace: compactSummaryText(context.recommendedPace),
      changeTriggers: compactSummaryText(context.changeTriggers),
      evidenceSources: [],
    };
  }

  const assessment = review.marketAssessment || review.audit?.marketAssessment;
  if (!assessment || typeof assessment !== 'object') return null;
  const playbook = assessment.entryPlaybook;
  const digest = {
    summaryVersion: 1,
    date: asText(review.date),
    ...(review.createdAt ? { createdAt: asText(review.createdAt) } : {}),
    reviewType: asText(review.reviewType),
    previousPermission: asText(review.previousPermission) || NO_PREVIOUS_PERMISSION,
    permissionChanged: review.permissionChanged === true,
    changeReason: compactSummaryText(review.changeReason),
    permission: asText(assessment.permission),
    equityCeilingPct: assessment.equityCeilingPct,
    ...(assessment.currentEquityPct == null ? {} : { currentEquityPct: assessment.currentEquityPct }),
    allowNewRisk: assessment.allowNewRisk === true,
    dataAsOf: compactSummaryText(assessment.dataAsOf, 80),
    outlook7d: compactOutlook(assessment.outlook7d),
    outlook20d: compactOutlook(assessment.outlook20d),
    evidence: compactSummaryText(assessment.evidence),
    counterEvidence: compactSummaryText(assessment.counterEvidence),
    dataGaps: compactSummaryText(assessment.dataGaps),
    recommendedPace: compactSummaryText(assessment.recommendedPace),
    changeTriggers: compactSummaryText(assessment.changeTriggers),
    ...(playbook && typeof playbook === 'object' ? {
      entryPlaybook: {
        posture: asText(playbook.posture),
        rationale: compactSummaryText(playbook.rationale),
        noChaseRule: compactSummaryText(playbook.noChaseRule),
        nextReviewTrigger: compactSummaryText(playbook.nextReviewTrigger),
        plans: (Array.isArray(playbook.plans) ? playbook.plans : [])
          .filter(isMarketOnlyPlan)
          .slice(0, SUMMARY_PLAN_LIMIT)
          .map(compactPlan)
          .filter(Boolean),
      },
    } : {}),
    evidenceSources: (Array.isArray(assessment.evidenceSources) ? assessment.evidenceSources : [])
      .slice(0, SUMMARY_SOURCE_LIMIT)
      .map(source => ({
        source: compactSummaryText(source?.source, 80),
        asOf: compactSummaryText(source?.asOf, 80),
        role: asText(source?.role),
      }))
      .filter(source => source.source && source.asOf && source.role),
    ...(review.outcomes ? { outcomes: {
      t7: compactOutcome(review.outcomes.t7),
      t20: compactOutcome(review.outcomes.t20),
    } } : {}),
  };

  return digest.date && digest.permission ? digest : null;
};

const asBoundedNumber = (value, upperBound) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  return Math.min(Math.max(number, 0), upperBound);
};

const normalizeOutlook = (outlook) => {
  if (!outlook || typeof outlook !== 'object') return null;
  if (!OUTLOOK_SCENARIOS.has(outlook.scenario) || !OUTLOOK_CONFIDENCE.has(outlook.confidence)) return null;
  return {
    scenario: outlook.scenario,
    confidence: outlook.confidence,
    rationale: asText(outlook.rationale),
    invalidation: asText(outlook.invalidation),
  };
};

const normalizeEvidenceSources = (sources) => {
  if (!Array.isArray(sources)) return [];
  return sources.flatMap((source) => {
    if (!source || typeof source !== 'object') return [];
    const normalized = {
      source: asText(source.source),
      asOf: asText(source.asOf),
      url: typeof source.url === 'string' ? source.url.trim() : '',
      role: source.role,
    };
    return normalized.source && normalized.asOf && EVIDENCE_SOURCE_ROLES.has(normalized.role)
      ? [normalized]
      : [];
  });
};

const normalizeEntryPlaybook = (playbook) => {
  if (!playbook || typeof playbook !== 'object' || !ENTRY_PLAYBOOK_POSTURES.has(playbook.posture)) return null;

  const requiredText = [
    playbook.rationale,
    playbook.noChaseRule,
    playbook.nextReviewTrigger,
  ].map(asText);
  if (requiredText.some(value => !value) || !Array.isArray(playbook.plans)) return null;

  const plans = playbook.plans.flatMap((plan) => {
    if (!plan || typeof plan !== 'object') return [];
    const normalized = {
      target: asText(plan.target),
      targetType: plan.targetType,
      action: plan.action,
      entryWindow: asText(plan.entryWindow),
      trigger: asText(plan.trigger),
      amountPlan: asText(plan.amountPlan),
      invalidation: asText(plan.invalidation),
      expiry: asText(plan.expiry),
    };
    return normalized.target
      && ENTRY_PLAN_TARGET_TYPES.has(normalized.targetType)
      && ENTRY_PLAN_ACTIONS.has(normalized.action)
      && normalized.entryWindow
      && normalized.trigger
      && normalized.amountPlan
      && normalized.invalidation
      && normalized.expiry
      ? [normalized]
      : [];
  });
  if (plans.length === 0 || !plans.some(plan => FUTURE_ENTRY_ACTIONS.has(plan.action))) return null;

  return {
    posture: playbook.posture,
    rationale: requiredText[0],
    noChaseRule: requiredText[1],
    nextReviewTrigger: requiredText[2],
    plans,
  };
};

// LLM 可选择市场许可，但持久化前必须守住该许可与全局风险上限。
export const normalizeMarketAssessment = (assessment) => {
  if (!assessment || typeof assessment !== 'object') return null;

  const permission = getEquityRiskPermission(assessment.permission);
  const outlook7d = normalizeOutlook(assessment.outlook7d);
  const outlook20d = normalizeOutlook(assessment.outlook20d);
  const evidenceSources = normalizeEvidenceSources(assessment.evidenceSources);
  const entryPlaybook = normalizeEntryPlaybook(assessment.entryPlaybook);
  const requiredText = [
    assessment.dataAsOf,
    assessment.evidence,
    assessment.counterEvidence,
    assessment.dataGaps,
    assessment.recommendedPace,
    assessment.changeTriggers,
  ].map(asText);
  if (!permission || !outlook7d || !outlook20d || !entryPlaybook || entryPlaybook.plans.some(plan => !isMarketOnlyPlan(plan)) || evidenceSources.length === 0 || requiredText.some(value => !value)) return null;

  const requestedCeiling = asBoundedNumber(assessment.equityCeilingPct, 12);
  const currentEquityPct = asBoundedNumber(assessment.currentEquityPct, 100);
  const equityCeilingPct = Math.min(
    requestedCeiling == null ? permission.equityCeilingPct : requestedCeiling,
    permission.equityCeilingPct,
    12,
  );

  return {
    schemaVersion: 2,
    permission: permission.code,
    equityCeilingPct,
    allowNewRisk: assessment.allowNewRisk === true && permission.allowNewRisk,
    ...(currentEquityPct == null ? {} : { currentEquityPct }),
    dataAsOf: asText(assessment.dataAsOf),
    outlook7d,
    outlook20d,
    evidence: asText(assessment.evidence),
    counterEvidence: asText(assessment.counterEvidence),
    dataGaps: asText(assessment.dataGaps),
    recommendedPace: asText(assessment.recommendedPace),
    changeTriggers: asText(assessment.changeTriggers),
    entryPlaybook,
    evidenceSources,
  };
};

export const normalizeMarketReview = (review, verifiedPreviousPermission) => {
  if (!review || typeof review !== 'object' || !MARKET_REVIEW_TYPES.includes(review.reviewType)) return null;

  const previousPermission = verifiedPreviousPermission || review.previousPermission || NO_PREVIOUS_PERMISSION;
  if (previousPermission !== NO_PREVIOUS_PERMISSION && !getEquityRiskPermission(previousPermission)) return null;

  const marketAssessment = normalizeMarketAssessment(review.marketAssessment);
  const changeReason = asText(review.changeReason);
  if (!marketAssessment || !changeReason) return null;

  const permissionChanged = previousPermission !== NO_PREVIOUS_PERMISSION
    && previousPermission !== marketAssessment.permission;
  if (review.permissionChanged !== permissionChanged) return null;

  if (review.reviewType === 'INTRADAY_ALERT' && previousPermission !== NO_PREVIOUS_PERMISSION) {
    if (getPermissionRank(marketAssessment.permission) > getPermissionRank(previousPermission)) return null;
  }

  return {
    reviewType: review.reviewType,
    previousPermission,
    permissionChanged,
    changeReason,
    marketAssessment,
  };
};

export const classifySnapshotForArchive = (snapshot) => {
  const assessment = snapshot?.marketAssessment;
  const isCompleteMarketReview = assessment
    && typeof assessment === 'object'
    && assessment.outlook7d
    && assessment.outlook20d
    && Array.isArray(assessment.evidenceSources);
  return isCompleteMarketReview ? 'market_assessments' : 'legacy_scoring_snapshots';
};

export const CIO_RISK_POLICY_PROMPT = `
============================================================
市场风险许可（CIO 边界，不是交易机器人）
============================================================
用户是稳健投资者：债券为核心，权益/含权风险资产仅用于增强收益。风险预算约束的是全部权益/含权风险资产合计占总金融资产的比例；纯债和货币基金不计入该上限。绝对硬上限为 12%。

先基于可追溯的当日数据给出一个市场风险许可，再由你结合具体基金的类型、重叠、回撤、申赎费用、持有期和现金流决定加仓、减仓、换仓或不动。许可不等于买卖指令，也不能凌驾于单基金的重大风险证据之上。

许可档位（所有百分比均为权益/含权风险资产合计占比上限）：
• BLOCK：0%，暂停新增风险；
• DEFENSIVE：5%，维持不增；
• NEUTRAL：8%，仅允许有限再平衡或小额分批；
• OPPORTUNISTIC：10%，允许分批增加；
• TREND_ALLOWED：12%，允许分批增加，但 12% 是不可突破的硬上限。

已有持仓高于某一状态上限时，不因上限本身自动卖出；是否降低风险必须另有组合、标的或流动性理由。BLOCK/DEFENSIVE 下可继续管理止损、止盈和风险暴露，但不得新增权益风险。

数据与判断规则：
1. 不再把主观 F1-F4 加总成 0-100 分，也不使用“缺数据=中性分”。逐项列出：估值、价格/趋势、全市场广度与成交额、信用/跨资产、事件风险；每项要写数据时间、来源、支持或反对的证据及缺口。
2. 估值低只能提高可研究性，估值高不能单独否决；日频趋势、广度和成交额只能提供条件性证据，不能承诺方向或胜率。
3. 没有时间戳、来源 URL、或相互独立来源交叉印证的新闻/异动，不得单独改变风险许可。实时微观结构定性文本只能作为人工复核线索，不能单独触发熔断或强制减仓。
4. 输出必须明确：市场风险许可、对应上限、当前实际权益占比与剩余空间（若数据缺失则明确缺失）、是否允许新增风险、建议的总量/节奏、反证与改变判断的触发条件。不要只写“持有/观望”。
5. 公募交易按 T+1 与赎回费用约束执行；若建议卖出，必须比较可预期风险与确定性费用/持有期成本。
6. 每次完成市场判断后保存 marketAssessment 快照：必须记录数据截至时间、未来 7 个交易日与未来 20 个交易日的情景（RISK_ON/RANGE/RISK_OFF）、置信度、证据、反证、数据缺口、失效条件、风险许可与建议节奏。调用参数的 evidenceSources 必须逐条保存来源、数据时点、URL（没有 URL 时为空字符串）和支持/反证角色。情景是可证伪假设，不是收益保证；不得把账户盈亏当作模型预测准确率。

复核节奏与防横跳规则：
1. INTRADAY_ALERT 是盘中预警：先读取最近一次 CLOSE_OFFICIAL 的许可。盘中预警不得提高该许可、不得因单条新闻、单一贴水或盘中反弹新增权益风险；只可维持、暂停新增风险或在可验证重大风险下降低许可。
2. CLOSE_OFFICIAL 是唯一可提高风险预算的收盘正式复核。必须先读取最近一次 CLOSE_OFFICIAL，逐项比较 previousPermission、本次许可、permissionChanged 与 changeReason；若没有新的可追溯证据，维持原许可，不为了给出新结论而横跳。
3. store_scoring_snapshot 必须传 reviewType、previousPermission、permissionChanged、changeReason 与完整 marketAssessment。首条正式记录 previousPermission=NONE、permissionChanged=false。
4. 已有基金计划不因盘中预警反复翻转；除非止损、止盈、费用窗口或明确的失效条件被触发，否则仅更新观察和触发条件。
`;
