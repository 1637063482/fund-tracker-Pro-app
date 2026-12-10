// 审计报告分类统计纯函数的合同测试
import { describe, expect, it } from 'vitest';

import revisionArtifact from '../../artifacts/llm-data-audit-revision-2026-08-12/artifact.json';
import remediationMatrix from '../../docs/ai/LLM_DATA_REMEDIATION_MATRIX.md?raw';
import reportGenerator from '../../scripts/audit/generate-llm-post-remediation.mjs?raw';
import {
  EXPECTED_AUDIT_COUNTS,
  assertAuditFindingContract,
  summarizeAuditFindings,
} from '../../scripts/audit/audit-classification-summary.mjs';

describe('audit classification summary', () => {
  it('recomputes the 24/2/1/27 contract from the baseline plus post-baseline findings', () => {
    const findings = [
      ...revisionArtifact.snapshot.datasets.findings,
      {
        rank: 24,
        classification: 'CONFIRMED',
      },
      {
        rank: 25,
        classification: 'CONFIRMED',
      },
      {
        rank: 26,
        classification: 'CONFIRMED',
      },
      {
        rank: 27,
        classification: 'CONFIRMED',
      },
    ];
    const summary = summarizeAuditFindings(findings);

    expect(summary).toEqual(EXPECTED_AUDIT_COUNTS);
    expect(() => assertAuditFindingContract(summary)).not.toThrow();
  });

  it('fails closed when a source finding introduces an unknown classification', () => {
    expect(() => summarizeAuditFindings([
      { rank: 1, classification: 'UNREVIEWED_NEW_STATE' },
    ])).toThrow(/unknown audit classification/i);
  });

  it('rejects category drift even when the total still equals 27', () => {
    const driftedSummary = {
      CONFIRMED_CODE_DEFECTS: 23,
      PENDING_DECISION_OR_EXTERNAL_EVIDENCE: 3,
      ARCHITECTURE_BOUNDARY_PENDING_ACCEPTANCE: 1,
      TOTAL_AUDIT_FINDINGS: 27,
    };

    expect(() => assertAuditFindingContract(driftedSummary)).toThrow(/audit count contract mismatch/i);
  });

  it('keeps a non-empty code evidence cell for every remediation matrix row', () => {
    const rows = remediationMatrix
      .split(/\r?\n/)
      .filter((line) => /^\| \d{2} \|/.test(line))
      .map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()));

    expect(remediationMatrix).toContain('| ID | 原级别/分类 | 发现 | 代码证据 |');
    expect(rows).toHaveLength(EXPECTED_AUDIT_COUNTS.TOTAL_AUDIT_FINDINGS);
    rows.forEach((cells) => {
      expect(cells).toHaveLength(8);
      expect(cells[3]).not.toBe('');
    });
  });

  it('declares PortfolioChat as the primary runtime acceptance scope', () => {
    [remediationMatrix, reportGenerator].forEach((document) => {
      expect(document).toMatch(/PortfolioChat.*主验收/);
      expect(document).toMatch(/一键分析.*次要旁路/);
    });
  });
});
