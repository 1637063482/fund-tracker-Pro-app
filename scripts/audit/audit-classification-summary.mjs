// 复算并校验 LLM 数据审计发现的互斥分类统计
export const EXPECTED_AUDIT_COUNTS = Object.freeze({
  CONFIRMED_CODE_DEFECTS: 24,
  PENDING_DECISION_OR_EXTERNAL_EVIDENCE: 2,
  ARCHITECTURE_BOUNDARY_PENDING_ACCEPTANCE: 1,
  TOTAL_AUDIT_FINDINGS: 27,
});

const CONFIRMED_CLASSIFICATIONS = new Set([
  'CONFIRMED',
  'LATENT_P0_BLOCKED_BY_RUNTIME_FAILURE',
]);

const PENDING_CLASSIFICATION = 'PENDING_DECISION_OR_EXTERNAL_EVIDENCE';
const BOUNDARY_CLASSIFICATION = 'ARCHITECTURE_BOUNDARY_PENDING_ACCEPTANCE';

export const summarizeAuditFindings = (findings) => {
  if (!Array.isArray(findings)) {
    throw new TypeError('Audit findings must be an array.');
  }

  const summary = {
    CONFIRMED_CODE_DEFECTS: 0,
    PENDING_DECISION_OR_EXTERNAL_EVIDENCE: 0,
    ARCHITECTURE_BOUNDARY_PENDING_ACCEPTANCE: 0,
    TOTAL_AUDIT_FINDINGS: findings.length,
  };

  findings.forEach((finding) => {
    const { classification, rank } = finding ?? {};
    if (CONFIRMED_CLASSIFICATIONS.has(classification)) {
      summary.CONFIRMED_CODE_DEFECTS += 1;
      return;
    }
    if (classification === PENDING_CLASSIFICATION) {
      summary.PENDING_DECISION_OR_EXTERNAL_EVIDENCE += 1;
      return;
    }
    if (classification === BOUNDARY_CLASSIFICATION) {
      summary.ARCHITECTURE_BOUNDARY_PENDING_ACCEPTANCE += 1;
      return;
    }

    throw new Error(`Unknown audit classification at finding ${rank ?? '(missing rank)'}: ${classification ?? '(missing)'}`);
  });

  return summary;
};

export const assertAuditFindingContract = (
  summary,
  expected = EXPECTED_AUDIT_COUNTS,
) => {
  const mismatches = Object.entries(expected)
    .filter(([category, expectedCount]) => summary?.[category] !== expectedCount)
    .map(([category, expectedCount]) => `${category}: expected ${expectedCount}, got ${summary?.[category] ?? '(missing)'}`);

  if (mismatches.length > 0) {
    throw new Error(`Audit count contract mismatch: ${mismatches.join('; ')}`);
  }

  return summary;
};
