// MAIN_FUND_FLOW exposes Eastmoney raw amounts for context only.
import { describe, expect, it } from 'vitest';

import {
  MAIN_FUND_FLOW_URL,
  createMainFundFlowDataset,
} from '../utils/ai/main-fund-flow';
import { EVIDENCE_STATUSES } from '../utils/ai/evidence/schema';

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
  it('keeps confirmed-flat out of the top-level evidence status enum', () => {
    expect(EVIDENCE_STATUSES).not.toContain('CONFIRMED_FLAT');
  });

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

  it('promotes a complete, timestamped trading-day quote and exposes CNY plus CNY-yuan derived amounts', () => {
    const dataset = createMainFundFlowDataset({
      data: { ...completeFields, f86: 1787900400 },
    }, 'proxy-a', fetchedAt);

    expect(dataset).toMatchObject({
      status: 'READY',
      observedAt: '2026-08-28T07:00:00.000Z',
      tradingDate: '2026-08-28',
      amountContextUsable: true,
      actionUsable: false,
      rawAmountUnit: 'CNY',
      derivedAmountUnit: 'CNY_YI',
      sourceProvenance: expect.objectContaining({
        provider: 'EASTMONEY',
        observedAtField: 'f86',
        rawAmountUnit: 'CNY',
      }),
      values: expect.objectContaining({
        mainInflow: 150,
        mainInflowYi: 0.0000015,
        mainOutflowYi: 0.000001,
        mainNetInflowYi: 0.00000003,
        superLargeNetInflowYi: -0.00000002,
      }),
    });
  });

  it('derives only the missing f135 field when the confirmed same-scope identity is enabled', () => {
    const dataset = createMainFundFlowDataset({
      data: { f135: null, f136: 100, f137: 3, f138: 60, f139: 40, f140: -2, f86: 1787900400 },
    }, 'proxy-a', fetchedAt, { identityConfirmed: true });

    expect(dataset).toMatchObject({
      status: 'DEGRADED',
      raw: expect.objectContaining({ f135: null }),
      values: expect.objectContaining({ mainInflow: 103, mainInflowYi: 0.00000103 }),
      fieldProvenance: expect.objectContaining({
        mainInflow: expect.objectContaining({ rawOrDerived: 'DERIVED', inputFields: ['f136', 'f137'] }),
      }),
      qualityFlags: expect.arrayContaining(['DERIVED_MAIN_INFLOW']),
    });
  });

  it('does not derive a missing f135 field when the identity is not confirmed', () => {
    const dataset = createMainFundFlowDataset({
      data: { f135: null, f136: 100, f137: 3, f138: 60, f139: 40, f140: -2, f86: 1787900400 },
    }, 'proxy-a', fetchedAt, { identityConfirmed: false });

    expect(dataset).toMatchObject({
      status: 'MISSING',
      raw: expect.objectContaining({ f135: null }),
      values: expect.objectContaining({ mainInflow: null, mainInflowYi: null }),
    });
    expect(dataset.fieldProvenance.mainInflow.rawOrDerived).toBe('MISSING');
    expect(dataset.qualityFlags).toContain('MISSING_RAW_F135');
  });

  it('keeps confirmed flat as READY while exposing zero-value semantics', () => {
    const flat = createMainFundFlowDataset({
      data: { f135: 0, f136: 0, f137: 0, f138: 0, f139: 0, f140: 0, f86: 1787900400 },
    }, 'proxy-a', fetchedAt);
    const noTime = createMainFundFlowDataset({
      data: { f135: 0, f136: 0, f137: 0, f138: 0, f139: 0, f140: 0 },
    }, 'proxy-a', fetchedAt);
    const weekend = createMainFundFlowDataset({
      data: { f135: 0, f136: 0, f137: 0, f138: 0, f139: 0, f140: 0, f86: 1787414400 },
    }, 'proxy-a', fetchedAt);

    expect(flat).toMatchObject({
      status: 'READY',
      valueState: 'CONFIRMED_FLAT',
      mainNetDirection: 'FLAT',
      superLargeNetDirection: 'FLAT',
      qualityFlags: ['CONFIRMED_FLAT'],
      values: { valueState: 'CONFIRMED_FLAT' },
    });
    expect(noTime).toMatchObject({ status: 'MISSING', mainNetDirection: 'MISSING' });
    expect(weekend).toMatchObject({ status: 'MISSING', mainNetDirection: 'MISSING' });
    expect(weekend.reason).toBe('MAIN_FUND_FLOW_NON_TRADING_DAY');
  });
});
