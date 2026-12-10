// ESLint 基线、文件+rule 差异和新增行门禁测试
import { describe, expect, it } from 'vitest';

// ---
import {
  aggregateLintResults,
  assertFixedBaselineSha,
  compareFileRuleCounts,
  findAddedLineErrors,
  parseAddedLineRanges,
  validateBaselineMetadata,
} from '../../scripts/quality/eslint-gate-lib.mjs';

const lintResult = (filePath, messages) => ({ filePath, messages });
const error = (ruleId, line) => ({ severity: 2, ruleId, line, message: `${ruleId} failed` });

describe('ESLint regression gate', () => {
  it('compares errors by file and rule without allowing cross-rule offsets', () => {
    const baseline = {
      'src/a.js': { 'no-undef': 2, 'no-unused-vars': 1 },
    };
    const current = {
      'src/a.js': { 'no-undef': 1, 'no-unused-vars': 2 },
    };

    expect(compareFileRuleCounts(baseline, current, new Set())).toEqual([
      expect.objectContaining({ file: 'src/a.js', rule: 'no-unused-vars', baseline: 1, current: 2 }),
    ]);
  });

  it('requires every new file to have zero errors', () => {
    const violations = compareFileRuleCounts({}, {
      'src/new.js': { 'no-undef': 1 },
    }, new Set(['src/new.js']));

    expect(violations).toEqual([
      expect.objectContaining({ file: 'src/new.js', rule: 'no-undef', kind: 'NEW_FILE_ERROR' }),
    ]);
  });

  it('aggregates only error-severity findings using POSIX repository paths', () => {
    const aggregate = aggregateLintResults([
      lintResult('C:\\repo\\src\\a.js', [
        error('no-undef', 2),
        error('no-undef', 3),
        { severity: 1, ruleId: 'warning-rule', line: 4, message: 'warning' },
      ]),
    ], 'C:\\repo');

    expect(aggregate.countsByFileAndRule).toEqual({ 'src/a.js': { 'no-undef': 2 } });
    expect(aggregate.totals).toEqual({ files: 1, filesWithErrors: 1, errors: 2, warnings: 1 });
  });

  it('parses zero-context git hunks and blocks errors only on added or modified lines', () => {
    const ranges = parseAddedLineRanges([
      'diff --git a/src/a.js b/src/a.js',
      '--- a/src/a.js',
      '+++ b/src/a.js',
      '@@ -2,0 +3,2 @@',
      '+first',
      '+second',
      '@@ -8 +10 @@',
      '-old',
      '+replacement',
    ].join('\n'));
    const results = [lintResult('C:\\repo\\src\\a.js', [
      error('no-undef', 3),
      error('no-unused-vars', 9),
      error('eqeqeq', 10),
    ])];

    expect(findAddedLineErrors(results, ranges, 'C:\\repo')).toEqual([
      expect.objectContaining({ file: 'src/a.js', rule: 'no-undef', line: 3 }),
      expect.objectContaining({ file: 'src/a.js', rule: 'eqeqeq', line: 10 }),
    ]);
  });

  it('fails closed when baseline SHA, scope hash, or ESLint version differs', () => {
    const baseline = {
      schemaVersion: 'llm-eslint-baseline.v1',
      baselineSha: 'abc',
      scopeFile: 'config/quality/llm-eslint-scope.txt',
      scopeHash: 'scope-a',
      eslintVersion: '9.39.4',
    };

    expect(() => validateBaselineMetadata(baseline, {
      baselineSha: 'def',
      scopeFile: 'config/quality/llm-eslint-scope.txt',
      scopeHash: 'scope-a',
      eslintVersion: '9.39.4',
    })).toThrow(/baselineSha/);
    expect(() => validateBaselineMetadata(baseline, {
      baselineSha: 'abc',
      scopeFile: 'config/quality/llm-eslint-scope.txt',
      scopeHash: 'scope-b',
      eslintVersion: '9.39.4',
    })).toThrow(/scopeHash/);
    expect(() => validateBaselineMetadata(baseline, {
      baselineSha: 'abc',
      scopeFile: 'config/quality/llm-eslint-scope.txt',
      scopeHash: 'scope-a',
      eslintVersion: '10.0.0',
    })).toThrow(/eslintVersion/);
  });

  it('does not allow a valid but unreviewed Git revision to replace the fixed baseline', () => {
    expect(() => assertFixedBaselineSha('c9fbe34')).toThrow(/FIXED_BASELINE_SHA_MISMATCH/);
    expect(() => assertFixedBaselineSha('d321069f120c320bdef7c41acc45d5513b2b74e7')).not.toThrow();
  });
});
