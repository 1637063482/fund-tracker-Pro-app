// 证据遥测：仅保存可审计的元数据，并提供日聚合与滚动 SLO 纯 reducer
import { evidenceTelemetryDao } from '../../../services/firestoreDao';

export const TELEMETRY_EVENT_FIELDS = Object.freeze([
  'route', 'toolName', 'domain', 'finalStatus', 'reasonCode', 'source',
  'durationMs', 'attemptCount', 'retried', 'fallbackUsed', 'recovered',
  'cancelled', 'createdAt', 'expiresAt',
]);

export const TELEMETRY_DAILY_FIELDS = Object.freeze([
  'dayKey', 'eventCount', 'readyCount', 'mixedCount', 'degradedCount',
  'missingCount', 'errorCount', 'disabledCount', 'cancelledCount',
  'nonTradingSkipCount', 'optionalUnreferencedCount', 'providerFormatErrorCount',
  'proxyErrorCount', 'coreEligibleCount', 'coreReadyMixedCount',
  'coreMissingErrorCount', 'unexpectedFailureCount', 'recoveryEligibleCount',
  'recoveredCount', 'retryCount', 'fallbackCount', 'durationMsP50',
  'durationMsP95', 'coreReadyMixedRate', 'coreMissingErrorRate',
  'recoverySuccessRate', 'cancellationRate', 'updatedAt', 'expiresAt',
]);

const EVENT_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const DAILY_RETENTION_MS = 180 * 24 * 60 * 60 * 1000;
const EVENT_STATUSES = new Set([
  'READY', 'MIXED', 'DEGRADED', 'STALE', 'MISSING', 'ERROR', 'DISABLED',
  'CANCELLED', 'SKIPPED',
]);
const IDENTIFIER_RE = /^[a-z0-9][a-z0-9._:-]{0,95}$/i;
const REASON_RE = /^[A-Z0-9][A-Z0-9._:-]{0,95}$/;
const RAW_REASON_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/;
const FUND_CODE_RE = /\b\d{6}\b/;
const SENSITIVE_KEY_RE = /prompt|question|answer|reasoning|claim|portfolio|amount|fund|code|raw|payload|url|api.?key|token|secret|password|authorization|credential|memo|todo|args?summary|text|message/i;
const SENSITIVE_VALUE_RE = /(?:https?:\/\/|data:|javascript:|api[_-]?key|access[_-]?token|bearer\s|-----begin)/i;

export class TelemetrySchemaError extends Error {
  constructor(code, message = code) {
    super(message);
    this.name = 'TelemetrySchemaError';
    this.code = code;
  }
}

const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);

const toIso = (value, field) => {
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(String(value));
  if (Number.isNaN(date.getTime())) throw new TelemetrySchemaError(`TELEMETRY_${field.toUpperCase()}_INVALID`);
  return date.toISOString();
};

const normalizeCode = (value, field, { nullable = false } = {}) => {
  if (value == null || value === '') {
    if (nullable) return null;
    throw new TelemetrySchemaError(`TELEMETRY_${field.toUpperCase()}_REQUIRED`);
  }
  if (typeof value !== 'string') throw new TelemetrySchemaError(`TELEMETRY_${field.toUpperCase()}_INVALID`);
  const raw = value.trim();
  if (!RAW_REASON_RE.test(raw) || FUND_CODE_RE.test(raw)) {
    throw new TelemetrySchemaError(`TELEMETRY_${field.toUpperCase()}_INVALID`);
  }
  const normalized = raw.toUpperCase();
  if (!REASON_RE.test(normalized)) throw new TelemetrySchemaError(`TELEMETRY_${field.toUpperCase()}_INVALID`);
  return normalized;
};

const normalizeIdentifier = (value, field, fallback = 'unknown') => {
  if (value == null || value === '') return fallback;
  if (typeof value !== 'string') throw new TelemetrySchemaError(`TELEMETRY_${field.toUpperCase()}_INVALID`);
  const raw = value.trim();
  if (!raw || /[\r\n]/.test(raw) || SENSITIVE_VALUE_RE.test(raw)) {
    throw new TelemetrySchemaError(`TELEMETRY_${field.toUpperCase()}_INVALID`);
  }
  if (FUND_CODE_RE.test(raw)) throw new TelemetrySchemaError(`TELEMETRY_${field.toUpperCase()}_INVALID`);
  const normalized = raw.toLowerCase();
  if (!IDENTIFIER_RE.test(normalized)) throw new TelemetrySchemaError(`TELEMETRY_${field.toUpperCase()}_INVALID`);
  return normalized;
};

/** Normalize a human source label to an identifier; URLs never survive the boundary. */
export const normalizeSourceId = value => {
  if (value == null || value === '') return 'unknown_source';
  if (typeof value !== 'string') throw new TelemetrySchemaError('TELEMETRY_SOURCE_INVALID');
  const raw = value.trim();
  if (!raw || /[\r\n]/.test(raw)) throw new TelemetrySchemaError('TELEMETRY_SOURCE_INVALID');
  if (FUND_CODE_RE.test(raw)) throw new TelemetrySchemaError('TELEMETRY_SOURCE_INVALID');

  let sourceText = raw;
  if (/^https?:\/\//i.test(raw)) {
    let parsed;
    try {
      parsed = new URL(raw);
    } catch {
      throw new TelemetrySchemaError('TELEMETRY_SOURCE_URL_INVALID');
    }
    if (parsed.username || parsed.password || parsed.search || parsed.hash) {
      throw new TelemetrySchemaError('TELEMETRY_SOURCE_URL_FORBIDDEN');
    }
    sourceText = parsed.hostname;
  } else if (/^[a-z][a-z\d+.-]*:\/\//i.test(raw)) {
    throw new TelemetrySchemaError('TELEMETRY_SOURCE_URL_FORBIDDEN');
  } else if (/[?#]/.test(raw)) {
    throw new TelemetrySchemaError('TELEMETRY_SOURCE_QUERY_FORBIDDEN');
  }

  if (FUND_CODE_RE.test(sourceText)) throw new TelemetrySchemaError('TELEMETRY_SOURCE_INVALID');
  const normalized = sourceText.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  if (!IDENTIFIER_RE.test(normalized)) throw new TelemetrySchemaError('TELEMETRY_SOURCE_INVALID');
  return normalized;
};

const normalizeStatus = value => {
  if (typeof value !== 'string') throw new TelemetrySchemaError('TELEMETRY_FINAL_STATUS_REQUIRED');
  const status = value.trim().toUpperCase();
  if (!EVENT_STATUSES.has(status)) throw new TelemetrySchemaError('TELEMETRY_FINAL_STATUS_INVALID');
  return status;
};

const finiteNumber = (value, field, { integer = false, minimum = 0 } = {}) => {
  const number = Number(value);
  if (!Number.isFinite(number) || number < minimum || (integer && !Number.isInteger(number))) {
    throw new TelemetrySchemaError(`TELEMETRY_${field.toUpperCase()}_INVALID`);
  }
  return number;
};

const percentile = (values, p) => {
  if (!values.length) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const rank = p * (sorted.length + 1);
  if (rank <= 1) return sorted[0];
  if (rank >= sorted.length) return sorted[sorted.length - 1];
  const lower = Math.floor(rank) - 1;
  const upper = lower + 1;
  return sorted[lower] + ((sorted[upper] - sorted[lower]) * (rank - Math.floor(rank)));
};

const dateKey = value => {
  const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) return null;
  return value;
};

const reasonMatches = (reasonCode, pattern) => pattern.test(String(reasonCode || '').toUpperCase());

export const classifyTelemetryEvent = event => {
  const status = String(event?.finalStatus || '').toUpperCase();
  const reasonCode = String(event?.reasonCode || '').toUpperCase();
  const optionalUnreferenced = reasonCode === 'OPTIONAL_UNREFERENCED';
  const nonTradingSkip = status === 'SKIPPED'
    || reasonMatches(reasonCode, /NON[_-]?TRADING|OUTSIDE[_-]?TRADING|TRADING[_-]?WINDOW[_-]?CLOSED/);
  const providerFormatError = reasonMatches(reasonCode, /PROVIDER[_-]?FORMAT|FORMAT[_-]?ERROR/);
  const proxyError = reasonMatches(reasonCode, /PROXY[_-]?ERROR|PROXY[_-]?EXCEPTION/);
  const cancelled = Boolean(event?.cancelled) || status === 'CANCELLED' || reasonMatches(reasonCode, /CANCELLED|ABORT/);
  const disabled = status === 'DISABLED' || reasonMatches(reasonCode, /DISABLED|BLOCKED/);
  const optional = String(event?.domain || '').toLowerCase() === 'optional';
  const optionalFailure = optional
    && !optionalUnreferenced
    && ['MISSING', 'ERROR'].includes(status);
  const core = !optional;
  const excluded = cancelled || disabled || nonTradingSkip || optionalUnreferenced;
  // Untagged optional failures stay in the conservative SLO failure denominator;
  // optional READY/MIXED results never create core success samples.
  const coreEligible = !excluded && (core || optionalFailure);
  const readyMixed = coreEligible && ['READY', 'MIXED'].includes(status);
  const missingError = coreEligible && ['MISSING', 'ERROR'].includes(status);
  return {
    status, reasonCode, optional, optionalUnreferenced, nonTradingSkip,
    providerFormatError, proxyError, optionalFailure, cancelled, disabled, core, excluded,
    coreEligible, readyMixed, missingError,
    unexpectedFailure: missingError || optionalFailure,
  };
};

const emptyDaily = (dayKeyValue, expiresAt = null) => ({
  dayKey: dayKeyValue,
  eventCount: 0,
  readyCount: 0,
  mixedCount: 0,
  degradedCount: 0,
  missingCount: 0,
  errorCount: 0,
  disabledCount: 0,
  cancelledCount: 0,
  nonTradingSkipCount: 0,
  optionalUnreferencedCount: 0,
  providerFormatErrorCount: 0,
  proxyErrorCount: 0,
  coreEligibleCount: 0,
  coreReadyMixedCount: 0,
  coreMissingErrorCount: 0,
  unexpectedFailureCount: 0,
  recoveryEligibleCount: 0,
  recoveredCount: 0,
  retryCount: 0,
  fallbackCount: 0,
  durationMsP50: null,
  durationMsP95: null,
  coreReadyMixedRate: null,
  coreMissingErrorRate: null,
  recoverySuccessRate: null,
  cancellationRate: null,
  updatedAt: null,
  expiresAt,
});

const combineDaily = (target, source) => {
  const counterFields = [
    'eventCount', 'readyCount', 'mixedCount', 'degradedCount', 'missingCount',
    'errorCount', 'disabledCount', 'cancelledCount', 'nonTradingSkipCount',
    'optionalUnreferencedCount', 'providerFormatErrorCount', 'proxyErrorCount',
    'coreEligibleCount', 'coreReadyMixedCount', 'coreMissingErrorCount',
    'unexpectedFailureCount', 'recoveryEligibleCount', 'recoveredCount',
    'retryCount', 'fallbackCount',
  ];
  counterFields.forEach(field => { target[field] += Number(source[field] || 0); });
  return target;
};

const finalizeDaily = (daily, durations) => {
  daily.durationMsP50 = percentile(durations, 0.5);
  daily.durationMsP95 = percentile(durations, 0.95);
  daily.coreReadyMixedRate = daily.coreEligibleCount > 0
    ? daily.coreReadyMixedCount / daily.coreEligibleCount : null;
  daily.coreMissingErrorRate = daily.coreEligibleCount > 0
    ? daily.coreMissingErrorCount / daily.coreEligibleCount : null;
  daily.recoverySuccessRate = daily.recoveryEligibleCount > 0
    ? daily.recoveredCount / daily.recoveryEligibleCount : null;
  daily.cancellationRate = daily.eventCount > 0
    ? daily.cancelledCount / daily.eventCount : null;
  return daily;
};

export const buildEvidenceTelemetryEvent = (input = {}, { now = new Date() } = {}) => {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new TelemetrySchemaError('TELEMETRY_EVENT_REQUIRED');
  }
  Object.keys(input).forEach(key => {
    if (!TELEMETRY_EVENT_FIELDS.includes(key)) {
      const code = SENSITIVE_KEY_RE.test(key) ? 'TELEMETRY_SENSITIVE_FIELD' : 'TELEMETRY_FIELD_NOT_ALLOWED';
      throw new TelemetrySchemaError(code);
    }
  });

  const createdAt = toIso(own(input, 'createdAt') && input.createdAt != null && input.createdAt !== ''
    ? input.createdAt : now, 'createdAt');
  const createdAtMs = new Date(createdAt).getTime();
  const expiresAt = own(input, 'expiresAt') && input.expiresAt != null && input.expiresAt !== ''
    ? toIso(input.expiresAt, 'expiresAt')
    : new Date(createdAtMs + EVENT_RETENTION_MS).toISOString();
  const expiresAtMs = new Date(expiresAt).getTime();
  if (expiresAtMs < createdAtMs || expiresAtMs > createdAtMs + EVENT_RETENTION_MS) {
    throw new TelemetrySchemaError('TELEMETRY_EXPIRES_AT_INVALID');
  }

  const result = {
    route: normalizeIdentifier(input.route, 'route'),
    toolName: normalizeIdentifier(input.toolName, 'toolName'),
    domain: normalizeIdentifier(input.domain, 'domain'),
    finalStatus: normalizeStatus(input.finalStatus),
    reasonCode: normalizeCode(input.reasonCode, 'reasonCode', { nullable: true }),
    source: normalizeSourceId(input.source),
    durationMs: finiteNumber(input.durationMs ?? 0, 'durationMs'),
    attemptCount: finiteNumber(input.attemptCount ?? 1, 'attemptCount', { integer: true }),
    retried: Boolean(input.retried),
    fallbackUsed: Boolean(input.fallbackUsed),
    recovered: Boolean(input.recovered),
    cancelled: Boolean(input.cancelled),
    createdAt,
    expiresAt,
  };

  if (result.cancelled && result.finalStatus !== 'CANCELLED') result.finalStatus = 'CANCELLED';
  return Object.freeze(result);
};

export const createEvidenceTelemetryEvent = buildEvidenceTelemetryEvent;
export const buildTelemetryEvent = buildEvidenceTelemetryEvent;
export const buildEvidenceEvent = buildEvidenceTelemetryEvent;

export const reduceEvidenceDaily = (events = [], { dayKey: requestedDayKey = null, expiresAt = null, now = new Date() } = {}) => {
  const list = Array.isArray(events) ? events : [];
  const inferredDayKey = requestedDayKey || list.map(item => String(item?.createdAt || '').slice(0, 10)).find(Boolean) || null;
  const daily = emptyDaily(inferredDayKey, expiresAt);
  const durations = [];
  list.forEach(item => {
    const event = item && typeof item === 'object' ? item : {};
    const classification = classifyTelemetryEvent(event);
    daily.eventCount += 1;
    if (classification.status === 'READY') daily.readyCount += 1;
    if (classification.status === 'MIXED') daily.mixedCount += 1;
    if (classification.status === 'DEGRADED' || classification.status === 'STALE') daily.degradedCount += 1;
    if (classification.status === 'MISSING') daily.missingCount += 1;
    if (classification.status === 'ERROR') daily.errorCount += 1;
    if (classification.disabled) daily.disabledCount += 1;
    if (classification.cancelled) daily.cancelledCount += 1;
    if (classification.nonTradingSkip) daily.nonTradingSkipCount += 1;
    if (classification.optionalUnreferenced) daily.optionalUnreferencedCount += 1;
    if (classification.providerFormatError) daily.providerFormatErrorCount += 1;
    if (classification.proxyError) daily.proxyErrorCount += 1;
    if (classification.coreEligible) daily.coreEligibleCount += 1;
    if (classification.readyMixed) daily.coreReadyMixedCount += 1;
    if (classification.missingError) daily.coreMissingErrorCount += 1;
    if (classification.unexpectedFailure) daily.unexpectedFailureCount += 1;
    const recoveryEligible = Boolean(event.retried || event.fallbackUsed);
    if (recoveryEligible) daily.recoveryEligibleCount += 1;
    if (event.recovered) daily.recoveredCount += 1;
    if (event.retried) daily.retryCount += 1;
    if (event.fallbackUsed) daily.fallbackCount += 1;
    const duration = Number(event.durationMs);
    if (!classification.excluded && Number.isFinite(duration) && duration >= 0) durations.push(duration);
    if (event.createdAt && (!daily.updatedAt || String(event.createdAt) > daily.updatedAt)) daily.updatedAt = event.createdAt;
  });
  if (!daily.updatedAt) daily.updatedAt = toIso(now, 'updatedAt');
  if (!daily.expiresAt) {
    daily.expiresAt = new Date(new Date(daily.updatedAt).getTime() + DAILY_RETENTION_MS).toISOString();
  }
  return finalizeDaily(daily, durations);
};

export const aggregateEvidenceDaily = reduceEvidenceDaily;
export const reduceDailyEvidence = reduceEvidenceDaily;
export const createDailyAggregate = reduceEvidenceDaily;

export const reduceRollingSlo = (days = [], { windowSize = 20, now = new Date() } = {}) => {
  const validDays = (Array.isArray(days) ? days : [])
    .filter(day => {
      if (!day || !dateKey(day.dayKey)) return false;
      if (day.isTradingDay != null) return day.isTradingDay === true;
      if (day.tradingDay != null) return day.tradingDay === true;
      if (day.validTradingDay != null) return day.validTradingDay === true;
      return String(day.status || '').toUpperCase() !== 'NON_TRADING';
    })
    .map(day => ({
      ...day,
      dayKey: day.dayKey,
      aggregate: Array.isArray(day.events)
        ? reduceEvidenceDaily(day.events, { dayKey: day.dayKey, now })
        : (day.aggregate || day),
    }))
    .sort((left, right) => left.dayKey.localeCompare(right.dayKey));
  const selected = validDays.slice(-Math.max(1, Number(windowSize) || 20));
  const aggregate = emptyDaily(null, null);
  const eventLevelWindow = selected.every(day => Array.isArray(day.events));
  const durations = eventLevelWindow
    ? selected.flatMap(day => day.events
      .filter(event => !classifyTelemetryEvent(event).excluded)
      .map(event => Number(event?.durationMs))
      .filter(value => Number.isFinite(value) && value >= 0))
    : [];
  selected.forEach(day => combineDaily(aggregate, day.aggregate || {}));
  finalizeDaily(aggregate, durations);
  const effectiveWindowSize = Math.max(1, Number(windowSize) || 20);
  const windowComplete = selected.length >= effectiveWindowSize;
  const readyMixedPass = !windowComplete || aggregate.coreReadyMixedRate == null
    ? null : aggregate.coreReadyMixedRate >= 0.95;
  const missingErrorPass = !windowComplete || aggregate.coreMissingErrorRate == null
    ? null : aggregate.coreMissingErrorRate <= 0.02;
  return {
    ...aggregate,
    windowSize: effectiveWindowSize,
    windowComplete,
    tradingDayCount: selected.length,
    dayKeys: selected.map(day => day.dayKey),
    sloGate: {
      readyMixedPass,
      missingErrorPass,
      readyMixedThreshold: 0.95,
      missingErrorThreshold: 0.02,
    },
  };
};

export const summarizeRollingSlo = reduceRollingSlo;
export const reduceRollingEvidenceSlo = reduceRollingSlo;
export const reduceSloWindow = reduceRollingSlo;
export const aggregateSloWindow = reduceRollingSlo;

const safeTelemetryReason = value => {
  if (value == null || value === '') return null;
  const normalized = String(value).trim().toUpperCase().replace(/\s+/g, '_');
  return REASON_RE.test(normalized) ? normalized : 'UNSPECIFIED_REASON';
};

const emittedPermissionFailureWarnings = new Set();

const warnTelemetryFailureOnce = (code, failureStage = 'unknown') => {
  const messageCode = String(code || 'TELEMETRY_WRITE_FAILED').trim();
  const stage = String(failureStage || 'unknown').trim();
  if (!/^permission[-_.]?denied$/i.test(messageCode)) {
    console.warn('[Evidence telemetry] persistence skipped:', messageCode, stage);
    return true;
  }
  const warningKey = `${messageCode.toLowerCase().replace(/[._]/g, '-')}:${stage}`;
  if (emittedPermissionFailureWarnings.has(warningKey)) return false;
  emittedPermissionFailureWarnings.add(warningKey);
  console.warn('[Evidence telemetry] persistence skipped:', messageCode, stage, '(further occurrences suppressed)');
  return true;
};

const createTelemetryFailure = (failureStage, cause) => {
  const failure = new Error('TELEMETRY_PERSISTENCE_FAILED');
  failure.code = String(cause?.code || cause?.name || 'TELEMETRY_WRITE_FAILED');
  failure.failureStage = failureStage;
  return failure;
};

const withTelemetryFailureStage = async (failureStage, operation) => {
  try {
    return await operation();
  } catch (cause) {
    throw createTelemetryFailure(failureStage, cause);
  }
};

/** Persist an event and its delta aggregate through the owner-scoped DAO. */
export const persistEvidenceTelemetry = async ({
  firestoreContext,
  event,
  dao = evidenceTelemetryDao,
  now = new Date(),
  signal = null,
} = {}) => {
  if (signal?.aborted || !firestoreContext?.userId || !firestoreContext?.db || !firestoreContext?.appId) {
    return { persisted: false, skipped: true };
  }
  let safeEvent;
  try {
    safeEvent = buildEvidenceTelemetryEvent(event, { now });
  } catch (cause) {
    throw createTelemetryFailure('buildEvidenceTelemetryEvent', cause);
  }
  const dayKeyValue = safeEvent.createdAt.slice(0, 10);
  const dailyDelta = reduceEvidenceDaily([safeEvent], { dayKey: dayKeyValue, now });
  await withTelemetryFailureStage('recordEvent', () => dao.recordEvent(firestoreContext.userId, safeEvent));
  await withTelemetryFailureStage('mergeDailyAggregate', () => dao.mergeDailyAggregate(
    firestoreContext.userId,
    dayKeyValue,
    dailyDelta,
  ));
  await withTelemetryFailureStage('cleanupExpired', () => dao.cleanupExpired(firestoreContext.userId, now));
  return { persisted: true, dayKey: dayKeyValue, event: safeEvent, daily: dailyDelta };
};

/** Fail-open boundary: telemetry errors are controlled logs and never answer errors. */
export const emitEvidenceTelemetry = async options => {
  try {
    return await persistEvidenceTelemetry(options);
  } catch (error) {
    const code = error?.code || error?.name || 'TELEMETRY_WRITE_FAILED';
    const failureStage = error?.failureStage || 'unknown';
    return {
      persisted: false,
      skipped: false,
      errorCode: String(code),
      failureStage,
      warningEmitted: warnTelemetryFailureOnce(code, failureStage),
    };
  }
};

export const writeEvidenceTelemetry = emitEvidenceTelemetry;
export const persistTelemetryEvent = persistEvidenceTelemetry;

export const sanitizeTelemetryReason = safeTelemetryReason;

export const TELEMETRY_RETENTION = Object.freeze({
  eventDays: 30,
  dailyDays: 180,
  cleanupBatchSize: 50,
});
