// LLM 证据封装的状态、类型与时间语义合同
export const EVIDENCE_SCHEMA_VERSION = 'evidence.v1';

export const EVIDENCE_STATUSES = Object.freeze([
  'READY',
  'CONFIRMED_FLAT',
  'DEGRADED',
  'STALE',
  'MISSING',
  'ERROR',
  'DISABLED',
]);

export const EVIDENCE_TYPES = Object.freeze([
  'TEXT',
  'NUMERIC',
  'MARKET_OBSERVATION',
]);

export const CONTRACT_STATES = Object.freeze([
  'STRUCTURED',
  'LEGACY_UNSTRUCTURED',
]);

export const RAW_OR_DERIVED = Object.freeze(['RAW', 'DERIVED']);

export const REQUIRED_EVIDENCE_FIELDS = Object.freeze([
  'schemaVersion',
  'status',
  'source',
  'provenance',
  'fetchedAt',
  'rawOrDerived',
  'reason',
  'data',
]);

export const isIsoTimestamp = value => {
  if (typeof value !== 'string' || !value.trim()) return false;
  const parsed = new Date(value);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString() === value;
};
