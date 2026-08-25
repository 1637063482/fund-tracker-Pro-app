// MAIN_FUND_FLOW exposes Eastmoney raw amounts for context only.
import { describe, expect, it } from 'vitest';

import {
  MAIN_FUND_FLOW_URL,
  createMainFundFlowDataset,
} from '../utils/ai/main-fund-flow';

const fetchedAt = '2026-08-24T07:00:00.000Z';
const completeFields = {
  f135: 150,
  f136: 100,
  f137: 3,
  f138: 60,
  f139: 40,
  f140: -2,
};

describe('MAIN_FUND_FLOW evidence', () => {
  it('requests and exposes all six Eastmoney raw fields with signed directions', () => {
    expect(MAIN_FUND_FLOW_URL).toContain('fields=f135,f136,f137,f138,f139,f140');

    const dataset = createMainFundFlowDataset({ data: completeFields }, 'proxy-a', fetchedAt);

    expect(dataset).toMatchObject({
      status: 'DEGRADED_CONTEXT_ONLY',
      domain: 'MAIN_FUND_FLOW',
      entityId: '1.000001',
      provider: 'EASTMONEY',
      fetchedAt,
      observedAt: null,
      effectiveAvailableAt: fetchedAt,
      amountUnit: 'EASTMONEY_RAW_UNVERIFIED',
      amountContextUsable: true,
      scoreUsable: false,
      actionUsable: false,
      rawFieldRefs: ['f135', 'f136', 'f137', 'f138', 'f139', 'f140'],
      raw: completeFields,
      mainNetDirection: 'INFLOW',
      superLargeNetDirection: 'OUTFLOW',
      values: {
        mainInflow: 150,
        mainOutflow: 100,
        mainNetInflow: 3,
        superLargeInflow: 60,
        superLargeOutflow: 40,
        superLargeNetInflow: -2,
        amountUnit: 'EASTMONEY_RAW_UNVERIFIED',
        amountContextUsable: true,
        raw: completeFields,
        rawFieldRefs: ['f135', 'f136', 'f137', 'f138', 'f139', 'f140'],
        mainNetDirection: 'INFLOW',
        superLargeNetDirection: 'OUTFLOW',
      },
      sourceUrl: MAIN_FUND_FLOW_URL,
    });
    expect(dataset).not.toHaveProperty('mainNetAmount');
    expect(dataset).not.toHaveProperty('superLargeNetAmount');
  });

  it.each([
    [{ f135: null, f136: 200, f137: null, f138: 60, f139: 40, f140: undefined }, 'MISSING', 'MISSING'],
    [{ f135: 100, f136: 'bad', f137: '1e2x', f138: 60, f139: 40, f140: -1 }, 'MISSING', 'OUTFLOW'],
    [{ f135: 1 }, 'MISSING', 'MISSING'],
  ])('fails closed when a raw field is missing or non-finite: %o', (fields, main, superLarge) => {
    const dataset = createMainFundFlowDataset({ data: fields }, 'proxy-a', fetchedAt);
    const expectedRaw = value => (
      value === null || value === undefined || value === ''
        ? null
        : (Number.isFinite(Number(value)) ? Number(value) : null)
    );
    expect(dataset.mainNetDirection).toBe(main);
    expect(dataset.superLargeNetDirection).toBe(superLarge);
    expect(dataset.amountContextUsable).toBe(false);
    expect(dataset.scoreUsable).toBe(false);
    expect(dataset.actionUsable).toBe(false);
    expect(dataset.values.mainInflow).toBe(expectedRaw(fields.f135));
    expect(dataset.values.mainOutflow).toBe(expectedRaw(fields.f136));
    expect(dataset.values.mainNetInflow).toBe(expectedRaw(fields.f137));
    expect(dataset.values.superLargeInflow).toBe(expectedRaw(fields.f138));
    expect(dataset.values.superLargeOutflow).toBe(expectedRaw(fields.f139));
    expect(dataset.values.superLargeNetInflow).toBe(expectedRaw(fields.f140));
  });
});
