// 按文件+rule 比较当前 ESLint error，并强制新文件零 error
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import {
  aggregateLintResults,
  assertFixedBaselineSha,
  assertRevisionIsAncestor,
  compareFileRuleCounts,
  findRepoRoot,
  getEslintVersion,
  lintWorkingTree,
  parseCliArgs,
  readScope,
  requireCliArgs,
  resolveCommit,
  toPosixRepoPath,
  validateBaselineMetadata,
} from './eslint-gate-lib.mjs';

const main = async () => {
  const args = parseCliArgs(process.argv.slice(2));
  requireCliArgs(args, ['scope', 'baseline']);

  const repoRoot = await findRepoRoot(process.cwd());
  const scope = await readScope(repoRoot, args.scope);
  const baselinePath = path.resolve(repoRoot, args.baseline);
  const baseline = JSON.parse(await readFile(baselinePath, 'utf8'));
  const resolvedBaselineSha = await resolveCommit(repoRoot, baseline.baselineSha);
  assertFixedBaselineSha(resolvedBaselineSha);
  await assertRevisionIsAncestor(repoRoot, resolvedBaselineSha);
  validateBaselineMetadata(baseline, {
    baselineSha: resolvedBaselineSha,
    scopeFile: scope.relativePath,
    scopeHash: scope.scopeHash,
    eslintVersion: getEslintVersion(),
  });

  const results = await lintWorkingTree(repoRoot, scope.entries);
  const current = aggregateLintResults(results, repoRoot);
  const baselineFiles = new Set(baseline.files);
  const newFiles = new Set(
    results
      .map(result => toPosixRepoPath(result.filePath, repoRoot))
      .filter(file => !baselineFiles.has(file)),
  );
  const violations = compareFileRuleCounts(
    baseline.countsByFileAndRule,
    current.countsByFileAndRule,
    newFiles,
  );

  if (violations.length > 0) {
    for (const violation of violations) {
      console.error(
        `[eslint-regression] ${violation.kind} ${violation.file} ${violation.rule} `
        + `baseline=${violation.baseline} current=${violation.current} increase=${violation.increase}`,
      );
    }
    throw new Error(`ESLINT_FILE_RULE_REGRESSION:${violations.length}`);
  }

  console.log(
    `[eslint-regression] PASS baseline=${resolvedBaselineSha} files=${current.totals.files} `
    + `errors=${current.totals.errors} warnings=${current.totals.warnings} newFiles=${newFiles.size}`,
  );
};

main().catch(error => {
  console.error(`[eslint-regression] FAILED ${error.message}`);
  process.exitCode = 1;
});
