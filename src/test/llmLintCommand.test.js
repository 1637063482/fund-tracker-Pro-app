// LLM lint 聚合命令合同测试：确保审计文档使用的 canonical 命令真实存在。
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import process from 'node:process';
import { describe, expect, it } from 'vitest';

const root = process.cwd();

describe('LLM lint command contract', () => {
  it('exposes one command that runs both fixed-baseline gates', () => {
    const packageJson = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
    const runner = readFileSync(resolve(root, 'scripts/quality/run-llm-lint-gates.mjs'), 'utf8');

    expect(packageJson.scripts['lint:llm']).toBe('node scripts/quality/run-llm-lint-gates.mjs');
    expect(runner).toContain("'lint:llm:regression'");
    expect(runner).toContain("'lint:llm:diff'");
  });
});
