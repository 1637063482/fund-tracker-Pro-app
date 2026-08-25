// 数据归档文档回归测试：锁定当前 MAIN_FUND_FLOW 语义并隔离旧 northbound 记录
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// eslint-disable-next-line no-undef -- Vitest runs this contract test from the repository root.
const repositoryRoot = process.cwd();
const readDoc = relativePath => readFileSync(resolve(repositoryRoot, relativePath), 'utf8');

describe('data archive documentation contracts', () => {
  it('describes MAIN_FUND_FLOW six raw amounts, f135 mapping, and its publication gate', () => {
    const spec = readDoc('docs/data-archive/DATA_ARCHIVE_V2_SPEC.md');

    expect(spec).toContain('4. 上证指数主力资金流（东方财富口径）');
    expect(spec).toContain('保存东方财富原始金额与方向证据');
    expect(spec).toContain('`mainInflow` 由 `f135` 采集');
    expect(spec).not.toContain('`mainInflow` 在当前 f136-f140 合同中保持 `null`');
    expect(spec).toContain('禁止普通正式发布');
    expect(spec).toContain('不进入 VR 或评分');
    expect(spec).toContain('只有 20 条逐条合格输入时才返回 `average20Status=READY` 且带值');
    expect(spec).toContain('不足 20 日返回 `average20Status=WARMING` 且均值为 `null`');
    expect(spec).toContain('旧 `northbound` / `archive-northbound` 记录仅作为 `LEGACY_SEMANTICALLY_INVALID` 的只读审计记录');
    expect(spec).not.toMatch(/^4\. 北向资金/m);
  });

  it('keeps traceability and UI acceptance matrices on the current archive domain', () => {
    const traceability = readDoc('docs/data-archive/TRACEABILITY_MATRIX.md');
    const uiAcceptance = readDoc('docs/data-archive/UI_ACCEPTANCE_MATRIX.md');

    expect(traceability).toContain('上证指数主力资金流（东方财富口径）展示六个东方财富原始金额与方向');
    expect(traceability).toContain('旧 `northbound` 仅作 `LEGACY_SEMANTICALLY_INVALID` 只读审计记录');
    expect(traceability).not.toContain('| ARC-008 | 北向资金');
    expect(uiAcceptance).toContain('上证指数主力资金流（东方财富口径）');
    expect(uiAcceptance).toContain('旧 `northbound` / `archive-northbound` 仅作为 `LEGACY_SEMANTICALLY_INVALID`');
    expect(uiAcceptance).not.toContain('成交额、北向、宽度');
  });
});
