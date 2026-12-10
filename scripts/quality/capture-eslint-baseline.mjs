// 从固定 Git revision 重放 ESLint 并生成可审查基线
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import {
  aggregateLintResults,
  assertFixedBaselineSha,
  BASELINE_SCHEMA_VERSION,
  findRepoRoot,
  getEslintVersion,
  lintRevision,
  listRevisionFiles,
  parseCliArgs,
  readScope,
  requireCliArgs,
  resolveCommit,
  toPosixRepoPath,
} from './eslint-gate-lib.mjs';

const main = async () => {
  const args = parseCliArgs(process.argv.slice(2));
  requireCliArgs(args, ['scope', 'output', 'base-sha']);

  const repoRoot = await findRepoRoot(process.cwd());
  const scope = await readScope(repoRoot, args.scope);
  const baselineSha = await resolveCommit(repoRoot, args['base-sha']);
  assertFixedBaselineSha(baselineSha);
  const files = await listRevisionFiles(repoRoot, baselineSha, scope.entries);
  const results = await lintRevision(repoRoot, baselineSha, files);
  const aggregate = aggregateLintResults(results, repoRoot);
  const outputPath = path.resolve(repoRoot, args.output);
  const outputRelative = toPosixRepoPath(outputPath, repoRoot);
  if (outputRelative.startsWith('../') || path.isAbsolute(outputRelative)) {
    throw new Error(`BASELINE_OUTPUT_OUTSIDE_REPOSITORY:${args.output}`);
  }

  const baseline = {
    schemaVersion: BASELINE_SCHEMA_VERSION,
    generatedAt: new Date().toISOString(),
    baselineSha,
    scopeFile: scope.relativePath,
    scopeHash: scope.scopeHash,
    eslintVersion: getEslintVersion(),
    files,
    countsByFileAndRule: aggregate.countsByFileAndRule,
    totals: aggregate.totals,
  };

  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(baseline, null, 2)}\n`, 'utf8');
  console.log(
    `[eslint-baseline] captured sha=${baselineSha} linted=${files.length} `
    + `files=${baseline.totals.files} errors=${baseline.totals.errors} warnings=${baseline.totals.warnings} `
    + `output=${outputRelative}`,
  );
};

main().catch(error => {
  console.error(`[eslint-baseline] FAILED ${error.message}`);
  process.exitCode = 1;
});
