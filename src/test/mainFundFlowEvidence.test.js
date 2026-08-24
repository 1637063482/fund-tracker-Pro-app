// MAIN_FUND_FLOW 仅提供主力流向方向上下文，不提供可交易金额
import { describe, expect, it } from 'vitest';
import {
  MAIN_FUND_FLOW_URL,
  createMainFundFlowDataset,
} from '../utils/ai/main-fund-flow';

const fetchedAt = '2026-08-24T07:00:00.000Z';

describe('MAIN_FUND_FLOW evidence', () => {
  it('把 f137/f140 的正负零值分别映射为方向而不暴露金额', () => {
    const dataset = createMainFundFlowDataset({
      data: { f136: 100, f137: 3, f138: 60, f139: 40, f140: -2 },
    }, 'proxy-a', fetchedAt);

    expect(dataset).toMatchObject({
      status: 'DEGRADED_CONTEXT_ONLY',
      domain: 'MAIN_FUND_FLOW',
      entityId: '1.000001',
      entityName: '上证指数',
      provider: 'EASTMONEY',
      methodLabel: '东方财富口径',
      fetchedAt,
      observedAt: null,
      effectiveAvailableAt: fetchedAt,
      rawFieldRefs: ['f137', 'f140'],
      mainNetDirection: 'INFLOW',
      superLargeNetDirection: 'OUTFLOW',
      amountsUsable: false,
      scoreUsable: false,
      actionUsable: false,
      sourceUrl: MAIN_FUND_FLOW_URL,
    });
    expect(dataset).not.toHaveProperty('mainNetAmount');
    expect(dataset).not.toHaveProperty('superLargeNetAmount');
  });

  it.each([
    [{ f137: 0, f140: 0 }, 'FLAT', 'FLAT'],
    [{ f137: null, f140: undefined }, 'MISSING', 'MISSING'],
    [{ f137: 'bad', f140: '1e2x' }, 'MISSING', 'MISSING'],
    [{ f137: 1 }, 'INFLOW', 'MISSING'],
  ])('对零值、缺失、非数值和缺字段 fail-closed: %o', (fields, main, superLarge) => {
    const dataset = createMainFundFlowDataset({ data: fields }, 'proxy-a', fetchedAt);
    expect(dataset.mainNetDirection).toBe(main);
    expect(dataset.superLargeNetDirection).toBe(superLarge);
    expect(dataset.amountsUsable).toBe(false);
    expect(dataset.scoreUsable).toBe(false);
    expect(dataset.actionUsable).toBe(false);
  });
});
