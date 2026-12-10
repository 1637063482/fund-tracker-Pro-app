// EvidenceEnvelope 规范化、条件校验与决策可用性判定
import {
  CONTRACT_STATES,
  EVIDENCE_SCHEMA_VERSION,
  EVIDENCE_STATUSES,
  EVIDENCE_TYPES,
  RAW_OR_DERIVED,
  REQUIRED_EVIDENCE_FIELDS,
  isIsoTimestamp,
} from './schema';

const hasOwn = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const hasValue = value => value !== null && value !== undefined && value !== '';
const hasLineage = envelope => (
  (Array.isArray(envelope.inputRefs) && envelope.inputRefs.length > 0)
  || (Array.isArray(envelope.lineage) && envelope.lineage.length > 0)
);

const appendTimestampError = (errors, envelope, field, requiredError) => {
  if (!hasValue(envelope[field])) {
    if (requiredError) errors.push(requiredError);
    return;
  }
  if (!isIsoTimestamp(envelope[field])) errors.push(`${field.toUpperCase()}_INVALID`);
};

export const validateEvidenceEnvelope = envelope => {
  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) {
    return { valid: false, errors: ['EVIDENCE_ENVELOPE_REQUIRED'] };
  }

  const errors = [];
  REQUIRED_EVIDENCE_FIELDS.forEach(field => {
    if (!hasOwn(envelope, field)) errors.push(`REQUIRED_FIELD_MISSING:${field}`);
  });

  if (envelope.schemaVersion !== EVIDENCE_SCHEMA_VERSION) errors.push('UNSUPPORTED_SCHEMA_VERSION');
  if (!EVIDENCE_STATUSES.includes(envelope.status)) errors.push('INVALID_STATUS');
  if (!RAW_OR_DERIVED.includes(envelope.rawOrDerived)) errors.push('INVALID_RAW_OR_DERIVED');
  if (envelope.evidenceType && !EVIDENCE_TYPES.includes(envelope.evidenceType)) errors.push('INVALID_EVIDENCE_TYPE');
  if (envelope.contractState && !CONTRACT_STATES.includes(envelope.contractState)) errors.push('INVALID_CONTRACT_STATE');

  appendTimestampError(errors, envelope, 'fetchedAt', 'FETCHED_AT_REQUIRED');
  if (envelope.evidenceType === 'MARKET_OBSERVATION') {
    appendTimestampError(errors, envelope, 'observedAt', 'MARKET_OBSERVED_AT_REQUIRED');
    appendTimestampError(errors, envelope, 'effectiveAvailableAt', 'MARKET_EFFECTIVE_AVAILABLE_AT_REQUIRED');
    appendTimestampError(errors, envelope, 'staleAfter', 'MARKET_STALE_AFTER_REQUIRED');
  } else {
    appendTimestampError(errors, envelope, 'observedAt');
  }
  appendTimestampError(errors, envelope, 'publishedAt');
  appendTimestampError(errors, envelope, 'effectiveAvailableAt');
  appendTimestampError(errors, envelope, 'staleAfter');
  appendTimestampError(errors, envelope, 'expiresAt');

  if (envelope.sourceKind === 'EXTERNAL' && !hasValue(envelope.sourceUrl)) {
    errors.push('EXTERNAL_SOURCE_URL_REQUIRED');
  }

  if (['NUMERIC', 'MARKET_OBSERVATION'].includes(envelope.evidenceType)) {
    if (!hasValue(envelope.unit)) errors.push('NUMERIC_UNIT_REQUIRED');
    if (!hasValue(envelope.grain)) errors.push('NUMERIC_GRAIN_REQUIRED');
  }

  if (envelope.usage === 'HISTORICAL_REPLAY' && !hasValue(envelope.effectiveAvailableAt)) {
    errors.push('HISTORICAL_EFFECTIVE_AVAILABLE_AT_REQUIRED');
  }

  if (envelope.rawOrDerived === 'DERIVED') {
    if (!hasValue(envelope.methodVersion)) errors.push('DERIVED_METHOD_VERSION_REQUIRED');
    if (!hasLineage(envelope)) errors.push('DERIVED_LINEAGE_REQUIRED');
  }

  if (!Array.isArray(envelope.qualityFlags)) errors.push('QUALITY_FLAGS_ARRAY_REQUIRED');

  return { valid: errors.length === 0, errors: [...new Set(errors)] };
};

export const normalizeEvidenceEnvelope = input => {
  const legacy = hasValue(input?.legacyText);
  const qualityFlags = [...new Set([
    ...(Array.isArray(input?.qualityFlags) ? input.qualityFlags : []),
    ...(legacy ? ['LEGACY_UNSTRUCTURED'] : []),
  ])];

  return {
    ...input,
    schemaVersion: EVIDENCE_SCHEMA_VERSION,
    status: EVIDENCE_STATUSES.includes(input?.status) ? input.status : 'MISSING',
    source: input?.source || 'UNKNOWN',
    provenance: input?.provenance || 'UNKNOWN',
    fetchedAt: input?.fetchedAt || null,
    rawOrDerived: RAW_OR_DERIVED.includes(input?.rawOrDerived) ? input.rawOrDerived : 'RAW',
    reason: hasOwn(input || {}, 'reason') ? input.reason : null,
    data: legacy ? input.legacyText : (hasOwn(input || {}, 'data') ? input.data : null),
    evidenceType: input?.evidenceType || 'TEXT',
    contractState: legacy ? 'LEGACY_UNSTRUCTURED' : (input?.contractState || 'STRUCTURED'),
    qualityFlags,
  };
};

export const isEvidenceDecisionReady = (envelope, now = new Date().toISOString()) => {
  if (
    envelope?.status !== 'READY'
    || envelope?.contractState !== 'STRUCTURED'
    || !validateEvidenceEnvelope(envelope).valid
  ) return false;

  const nowDate = new Date(now);
  const staleAfter = new Date(envelope.staleAfter);
  return !Number.isNaN(nowDate.getTime())
    && !Number.isNaN(staleAfter.getTime())
    && nowDate.getTime() < staleAfter.getTime();
};
