// 拦截固定 revision 之后新增或修改行上的 ESLint error
import {
  assertRevisionIsAncestor,
  assertFixedBaselineSha,
  findAddedLineErrors,
  findRepoRoot,
  getWorkingTreeDiff,
  lintWorkingTree,
  listRevisionFiles,
  parseAddedLineRanges,
  parseCliArgs,
  readScope,
  requireCliArgs,
  resolveCommit,
  toPosixRepoPath,
} from './eslint-gate-lib.mjs';

const main = async () => {
  const args = parseCliArgs(process.argv.slice(2));
  requireCliArgs(args, ['base', 'scope']);

  const repoRoot = await findRepoRoot(process.cwd());
  const scope = await readScope(repoRoot, args.scope);
  const baseSha = await resolveCommit(repoRoot, args.base);
  assertFixedBaselineSha(baseSha);
  await assertRevisionIsAncestor(repoRoot, baseSha);

  const [diffText, results, baseFiles] = await Promise.all([
    getWorkingTreeDiff(repoRoot, baseSha, scope.entries),
    lintWorkingTree(repoRoot, scope.entries),
    listRevisionFiles(repoRoot, baseSha, scope.entries),
  ]);
  const ranges = parseAddedLineRanges(diffText);
  const baseFileSet = new Set(baseFiles);
  for (const result of results) {
    const file = toPosixRepoPath(result.filePath, repoRoot);
    if (!baseFileSet.has(file)) ranges.set(file, [{ start: 1, end: Number.MAX_SAFE_INTEGER }]);
  }

  const violations = findAddedLineErrors(results, ranges, repoRoot);
  if (violations.length > 0) {
    for (const violation of violations) {
      console.error(
        `[eslint-diff] ADDED_LINE_ERROR ${violation.file}:${violation.line} `
        + `${violation.rule} ${violation.message}`,
      );
    }
    throw new Error(`ESLINT_ADDED_LINE_REGRESSION:${violations.length}`);
  }

  console.log(`[eslint-diff] PASS base=${baseSha} changedFiles=${ranges.size} addedLineErrors=0`);
};

main().catch(error => {
  console.error(`[eslint-diff] FAILED ${error.message}`);
  process.exitCode = 1;
});
