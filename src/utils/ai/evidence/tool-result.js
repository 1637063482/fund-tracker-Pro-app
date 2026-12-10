// 工具结果的证据构建、参数脱敏和 Legacy 渐进迁移合同
import { normalizeEvidenceEnvelope, validateEvidenceEnvelope } from './normalize';

const SECRET_KEY_RE = /api.?key|token|secret|password|authorization|credential/i;

export const redactToolValue = (value, key = '') => {
  if (SECRET_KEY_RE.test(key)) return '[redacted]';
  if (Array.isArray(value)) return value.map(item => redactToolValue(item));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([childKey, childValue]) => [
      childKey, redactToolValue(childValue, childKey),
    ]));
  }
  return value;
};

export const createLegacyEvidence = ({ toolName, output, fetchedAt }) => normalizeEvidenceEnvelope({
  legacyText: String(output || ''),
  status: 'DEGRADED',
  source: `legacy tool:${toolName}`,
  provenance: 'LEGACY_HANDLER_TEXT',
  fetchedAt,
  reason: 'LEGACY_UNSTRUCTURED_MIGRATION_PENDING',
  rawOrDerived: 'RAW',
  qualityFlags: ['LEGACY_UNSTRUCTURED'],
});

export const createSystemEvidence = ({ status, reason, fetchedAt, data = null }) => normalizeEvidenceEnvelope({
  status,
  source: 'TOOL_RUNTIME',
  provenance: 'TOOL_RUNTIME_CONTROL',
  fetchedAt,
  rawOrDerived: 'RAW',
  reason,
  data,
  evidenceType: 'TEXT',
  qualityFlags: [reason],
});

export const createStructuredEvidence = input => {
  const envelope = normalizeEvidenceEnvelope({ contractState: 'STRUCTURED', ...input });
  const validation = validateEvidenceEnvelope(envelope);
  if (!validation.valid) throw new Error(`INVALID_EVIDENCE_ENVELOPE:${validation.errors.join(',')}`);
  return envelope;
};

export const deriveToolResultStatus = evidence => {
  const statuses = (evidence || []).map(item => item.status);
  if (statuses.length === 0) return 'ERROR';
  if (statuses.some(status => status === 'ERROR')) return 'ERROR';
  if (statuses.every(status => status === 'DISABLED')) return 'DISABLED';
  if (statuses.some(status => ['MISSING', 'STALE', 'DEGRADED', 'DISABLED'].includes(status))) return 'DEGRADED';
  return 'READY';
};
