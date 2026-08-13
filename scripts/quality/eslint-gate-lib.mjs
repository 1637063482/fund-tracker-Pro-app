// ESLint 差异门禁共享逻辑：范围、基线、Git 新增行与错误比较
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

import { ESLint } from 'eslint';

export const BASELINE_SCHEMA_VERSION = 'llm-eslint-baseline.v1';
export const FIXED_BASELINE_SHA = 'd321069f120c320bdef7c41acc45d5513b2b74e7';
const execFileAsync = promisify(execFile);

const stableObject = entries => Object.fromEntries(
  [...entries].sort(([left], [right]) => left.localeCompare(right)),
);

export const toPosixRepoPath = (filePath, repoRoot) => (
  path.relative(repoRoot, filePath).split(path.sep).join('/')
);

export const normalizeScopeEntries = text => {
  const entries = String(text || '')
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => line && !line.startsWith('#'))
    .map(line => line.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/$/, ''));

  if (entries.length === 0) throw new Error('ESLINT_SCOPE_EMPTY');
  for (const entry of entries) {
    if (path.posix.isAbsolute(entry) || entry === '..' || entry.startsWith('../')) {
      throw new Error(`ESLINT_SCOPE_OUTSIDE_REPOSITORY:${entry}`);
    }
    if (/[*?\[\]]/.test(entry)) throw new Error(`ESLINT_SCOPE_GLOB_UNSUPPORTED:${entry}`);
  }
  return [...new Set(entries)].sort();
};

export const hashScopeEntries = entries => createHash('sha256')
  .update(`${entries.join('\n')}\n`, 'utf8')
  .digest('hex');

export const isPathInScope = (repoPath, entries) => entries.some(entry => (
  repoPath === entry || repoPath.startsWith(`${entry}/`)
));

export const aggregateLintResults = (results, repoRoot) => {
  const counts = new Map();
  let errors = 0;
  let warnings = 0;
  let files = 0;
  let filesWithErrors = 0;

  for (const result of results) {
    const repoPath = toPosixRepoPath(result.filePath, repoRoot);
    const perRule = new Map();
    let fileErrors = 0;
    let fileWarnings = 0;
    for (const message of result.messages || []) {
      if (message.severity === 2) {
        const rule = message.ruleId || '<parse-error>';
        perRule.set(rule, (perRule.get(rule) || 0) + 1);
        errors += 1;
        fileErrors += 1;
      } else if (message.severity === 1) {
        warnings += 1;
        fileWarnings += 1;
      }
    }
    if (fileErrors > 0 || fileWarnings > 0) files += 1;
    if (fileErrors > 0) filesWithErrors += 1;
    if (perRule.size > 0) counts.set(repoPath, stableObject(perRule));
  }

  return {
    countsByFileAndRule: stableObject(counts),
    totals: { files, filesWithErrors, errors, warnings },
  };
};

export const compareFileRuleCounts = (baselineCounts = {}, currentCounts = {}, newFiles = new Set()) => {
  const violations = [];
  for (const file of Object.keys(currentCounts).sort()) {
    for (const rule of Object.keys(currentCounts[file]).sort()) {
      const current = currentCounts[file][rule];
      const baseline = baselineCounts[file]?.[rule] || 0;
      if (current > baseline) {
        violations.push({
          kind: newFiles.has(file) ? 'NEW_FILE_ERROR' : 'FILE_RULE_REGRESSION',
          file,
          rule,
          baseline,
          current,
          increase: current - baseline,
        });
      }
    }
  }
  return violations;
};

export const parseAddedLineRanges = diffText => {
  const ranges = new Map();
  let currentFile = null;
  for (const line of String(diffText || '').split(/\r?\n/)) {
    if (line.startsWith('+++ ')) {
      const target = line.slice(4);
      currentFile = target === '/dev/null'
        ? null
        : target.startsWith('b/') ? target.slice(2) : target;
      if (currentFile && !ranges.has(currentFile)) ranges.set(currentFile, []);
      continue;
    }
    if (!currentFile || !line.startsWith('@@ ')) continue;
    const match = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/);
    if (!match) continue;
    const start = Number(match[1]);
    const count = match[2] === undefined ? 1 : Number(match[2]);
    if (count > 0) ranges.get(currentFile).push({ start, end: start + count - 1 });
  }
  return ranges;
};

const overlapsRange = (line, endLine, ranges) => ranges.some(range => (
  line <= range.end && endLine >= range.start
));

export const findAddedLineErrors = (results, addedLineRanges, repoRoot) => {
  const violations = [];
  for (const result of results) {
    const file = toPosixRepoPath(result.filePath, repoRoot);
    const ranges = addedLineRanges.get(file) || [];
    if (ranges.length === 0) continue;
    for (const message of result.messages || []) {
      if (message.severity !== 2 || !Number.isInteger(message.line)) continue;
      const endLine = Number.isInteger(message.endLine) ? message.endLine : message.line;
      if (overlapsRange(message.line, endLine, ranges)) {
        violations.push({
          file,
          rule: message.ruleId || '<parse-error>',
          line: message.line,
          endLine,
          message: message.message,
        });
      }
    }
  }
  return violations.sort((left, right) => (
    left.file.localeCompare(right.file) || left.line - right.line || left.rule.localeCompare(right.rule)
  ));
};

export const validateBaselineMetadata = (baseline, expected) => {
  if (baseline?.schemaVersion !== BASELINE_SCHEMA_VERSION) {
    throw new Error(`BASELINE_METADATA_MISMATCH:schemaVersion:${baseline?.schemaVersion || 'MISSING'}`);
  }
  for (const field of ['baselineSha', 'scopeFile', 'scopeHash', 'eslintVersion']) {
    if (!baseline?.[field] || baseline[field] !== expected[field]) {
      throw new Error(`BASELINE_METADATA_MISMATCH:${field}:${baseline?.[field] || 'MISSING'}!=${expected[field] || 'MISSING'}`);
    }
  }
  if (!baseline.countsByFileAndRule || !baseline.totals || !Array.isArray(baseline.files)) {
    throw new Error('BASELINE_METADATA_MISMATCH:payload');
  }
};

export const assertFixedBaselineSha = revision => {
  if (revision !== FIXED_BASELINE_SHA) {
    throw new Error(`FIXED_BASELINE_SHA_MISMATCH:${revision || 'MISSING'}!=${FIXED_BASELINE_SHA}`);
  }
};

export const parseCliArgs = argv => {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith('--')) throw new Error(`UNKNOWN_ARGUMENT:${token}`);
    const key = token.slice(2);
    const value = argv[index + 1];
    if (!value || value.startsWith('--')) throw new Error(`MISSING_ARGUMENT_VALUE:${key}`);
    args[key] = value;
    index += 1;
  }
  return args;
};

export const requireCliArgs = (args, names) => {
  for (const name of names) {
    if (!args[name]) throw new Error(`MISSING_REQUIRED_ARGUMENT:${name}`);
  }
};

export const findRepoRoot = async cwd => {
  const { stdout } = await execFileAsync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8' });
  return path.resolve(stdout.trim());
};

export const resolveCommit = async (repoRoot, revision) => {
  const { stdout } = await execFileAsync(
    'git',
    ['rev-parse', '--verify', `${revision}^{commit}`],
    { cwd: repoRoot, encoding: 'utf8' },
  );
  return stdout.trim();
};

export const assertRevisionIsAncestor = async (repoRoot, revision) => {
  try {
    await execFileAsync('git', ['merge-base', '--is-ancestor', revision, 'HEAD'], { cwd: repoRoot });
  } catch {
    throw new Error(`BASELINE_NOT_ANCESTOR_OF_HEAD:${revision}`);
  }
};

export const readScope = async (repoRoot, scopeArgument) => {
  const absolutePath = path.resolve(repoRoot, scopeArgument);
  const relativePath = toPosixRepoPath(absolutePath, repoRoot);
  if (relativePath.startsWith('../') || path.isAbsolute(relativePath)) {
    throw new Error(`ESLINT_SCOPE_OUTSIDE_REPOSITORY:${scopeArgument}`);
  }
  const entries = normalizeScopeEntries(await readFile(absolutePath, 'utf8'));
  return { absolutePath, relativePath, entries, scopeHash: hashScopeEntries(entries) };
};

export const listRevisionFiles = async (repoRoot, revision, scopeEntries) => {
  const { stdout } = await execFileAsync(
    'git',
    ['-c', 'core.quotepath=false', 'ls-tree', '-r', '--name-only', revision],
    { cwd: repoRoot, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 },
  );
  return stdout.split(/\r?\n/)
    .filter(Boolean)
    .filter(file => /\.(?:js|jsx)$/.test(file))
    .filter(file => isPathInScope(file, scopeEntries))
    .sort();
};

export const lintRevision = async (repoRoot, revision, files) => {
  const eslint = new ESLint({ cwd: repoRoot });
  const results = [];
  for (const file of files) {
    const { stdout } = await execFileAsync(
      'git',
      ['show', `${revision}:${file}`],
      { cwd: repoRoot, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 },
    );
    const [result] = await eslint.lintText(stdout, { filePath: path.join(repoRoot, ...file.split('/')) });
    results.push(result);
  }
  return results;
};

export const lintWorkingTree = async (repoRoot, scopeEntries) => {
  const eslint = new ESLint({ cwd: repoRoot });
  return eslint.lintFiles(scopeEntries);
};

export const getWorkingTreeDiff = async (repoRoot, revision, scopeEntries) => {
  const { stdout } = await execFileAsync(
    'git',
    ['-c', 'core.quotepath=false', 'diff', '--unified=0', '--no-ext-diff', revision, '--', ...scopeEntries],
    { cwd: repoRoot, encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 },
  );
  return stdout;
};

export const getEslintVersion = () => ESLint.version;
