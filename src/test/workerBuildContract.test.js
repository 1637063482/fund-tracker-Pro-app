// Worker 独立打包与无敏感信息部署模板合同测试
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import process from 'node:process';
import { describe, expect, it } from 'vitest';

const root = process.cwd();

describe('Worker build contract', () => {
  it('builds src/worker.js through a dedicated bundler command without secrets', () => {
    const packageJson = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
    const workerConfig = readFileSync(resolve(root, 'vite.worker.config.js'), 'utf8');
    const template = readFileSync(resolve(root, 'wrangler-worker.toml.template'), 'utf8');
    const outputDir = resolve(root, '.worker-build');

    expect(packageJson.scripts['build:worker']).toContain('vite build');
    expect(packageJson.scripts['build:worker']).not.toContain('npm run build');
    expect(workerConfig).toContain("entry: 'src/worker.js'");
    expect(workerConfig).toContain("outDir: '.worker-build'");
    expect(template).toContain('main = "src/worker.js"');
    expect(template).toContain('binding = "FUND_DB"');
    expect(template).toContain('<production-kv-namespace-id>');
    expect(template).not.toMatch(/(?:API_KEY|SECRET|PRIVATE_KEY)\s*=/);

    try {
      execFileSync(process.execPath, [
        resolve(root, 'node_modules/vite/bin/vite.js'),
        'build', '--config', 'vite.worker.config.js', '--emptyOutDir',
      ], {
        cwd: root,
        stdio: 'pipe',
      });
      expect(existsSync(resolve(outputDir, 'worker.js'))).toBe(true);
    } finally {
      rmSync(outputDir, { recursive: true, force: true });
    }
  }, 30_000);
});
