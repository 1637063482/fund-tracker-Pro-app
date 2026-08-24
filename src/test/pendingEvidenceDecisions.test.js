// DEC-02/DEC-03 未关闭时的证据链 fail-closed 测试
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// ---
import { describe, expect, it } from 'vitest';
import {
  createTurnoverFeaturesWithHistoryContract,
  createUnverifiedNorthboundDataset,
} from '../utils/ai/market-snapshot';

describe('pending evidence decisions', () => {
  it('在 Part 2 迁移前仍拒绝把 f136-f140 映射为方向性北向资金数值', () => {
    const dataset = createUnverifiedNorthboundDataset({
      data: { f136: 100e8, f137: 3e8, f138: 60e8, f139: 40e8, f140: -2e8 },
    }, 'direct', '2026-08-13T07:00:00.000Z');

    expect(dataset).toMatchObject({
      status: 'MISSING', fieldContractStatus: 'FIELD_SEMANTICS_UNVERIFIED',
      reason: 'MISSING_UNVERIFIED_FIELD_SEMANTICS', values: {},
      qualityFlags: ['FIELD_SEMANTICS_UNVERIFIED'],
    });
    expect(JSON.stringify(dataset)).not.toMatch(/shNetFlowYi|szNetFlowYi|10000000000/);
  });

  it('在 DEC-03 和 VR 历史方案未确定时保持 MISSING_HISTORY_CONTRACT', () => {
    expect(createTurnoverFeaturesWithHistoryContract(1200)).toMatchObject({
      status: 'MISSING', historyContractStatus: 'MISSING_HISTORY_CONTRACT', vr: null, volumeRatio: null,
    });
  });

  it('以可机读状态记录 Northbound 决策已关闭而 DEC-03 仍待 owner 决策', () => {
    const northbound = readFileSync(resolve('docs/ai/NORTHBOUND_FIELD_CONTRACT.md'), 'utf8');
    const archive = readFileSync(resolve('docs/ai/VR_HISTORY_SOURCE_DECISION.md'), 'utf8');
    expect(northbound).toContain('Decision status: DECIDED');
    expect(northbound).toContain('implementation remains pending Part 2');
    expect(northbound).toContain('Runtime state (current code): `MISSING_UNVERIFIED_FIELD_SEMANTICS`');
    expect(archive).toContain('Decision status: PENDING_OWNER_DECISION');
    expect(archive).toContain('Runtime state: MISSING_HISTORY_CONTRACT');
    expect(archive).toContain('DEC-03: ARCHITECTURE_BOUNDARY_PENDING_ACCEPTANCE');
  });
});
