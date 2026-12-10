// 中债公开收益率曲线信用利差解析与单位合同测试
import { describe, expect, it } from 'vitest';

// ---
import {
  calculateCurveSpread,
  compareCurveSpreadObservations,
  parseChinaBondPublicCurvePage,
} from '../utils/ai/bond-credit-spread';

const page = `
<table>
  <tr><th>2026-08-13(%)</th><th>3月</th><th>6月</th><th>1年</th><th>3年</th><th>5年</th><th>7年</th><th>10年</th><th>30年</th></tr>
  <tr><td>中债国债收益率曲线</td><td>1.19</td><td>1.20</td><td>1.21</td><td>1.26</td><td>1.40</td><td>1.53</td><td>1.70</td><td>2.16</td></tr>
  <tr><td>中债商业银行普通债收益率曲线(AAA)</td><td>1.39</td><td>1.44</td><td>1.49</td><td>1.55</td><td>1.61</td><td>1.79</td><td>1.96</td><td>2.33</td></tr>
  <tr><td>中债中短期票据收益率曲线(AAA)</td><td>1.47</td><td>1.49</td><td>1.53</td><td>1.66</td><td>1.76</td><td>1.91</td><td>2.07</td><td></td></tr>
</table>`;

const officialPageWithCommentedOvernightColumn = `
<table>
  <tr><th>2026-08-13(%)</th><th>隔夜 隔夜</th><th>3<!-- 月 -->月</th><th>6<!-- 月 -->月</th><th>1<!-- 年 -->年</th><th>3<!-- 年 -->年</th><th>5<!-- 年 -->年</th><th>7<!-- 年 -->年</th><th>10<!-- 年 -->年</th><th>30<!-- 年 -->年</th></tr>
  <tr><td>中债国债收益率曲线</td><td>1.1915</td><td>1.1975</td><td>1.2079</td><td>1.2628</td><td>1.4009</td><td>1.5304</td><td>1.7032</td><td>2.1598</td></tr>
  <tr><td>中债商业银行普通债收益率曲线(AAA)</td><td>1.3914</td><td>1.4425</td><td>1.4850</td><td>1.5517</td><td>1.6106</td><td>1.7899</td><td>1.9602</td><td>2.3325</td></tr>
  <tr><td>中债中短期票据收益率曲线(AAA)</td><td>1.4732</td><td>1.4946</td><td>1.5265</td><td>1.6584</td><td>1.7624</td><td>1.9086</td><td>2.0728</td><td></td></tr>
</table>`;

describe('ChinaBond public curve credit spread', () => {
  it('calculates same-date same-maturity yield spread in basis points', () => {
    expect(calculateCurveSpread(1.76, 1.40)).toBe(36);
  });

  it('calculates direction only from the same family and maturity on a prior curve date', () => {
    const current = parseChinaBondPublicCurvePage(page);
    const previous = parseChinaBondPublicCurvePage(page
      .replace('2026-08-13(%)', '2026-08-12(%)')
      .replace('中债中短期票据收益率曲线(AAA)</td><td>1.47</td><td>1.49</td><td>1.53</td>', '中债中短期票据收益率曲线(AAA)</td><td>1.47</td><td>1.49</td><td>1.54</td>'));

    const compared = compareCurveSpreadObservations(current, previous);
    expect(compared.observations).toEqual(expect.arrayContaining([
      expect.objectContaining({
        spreadKey: 'AAA_CP_NOTE_MINUS_GOVERNMENT',
        maturityYears: 1,
        previousAsOf: '2026-08-12',
        previousSpreadBps: 33,
        deltaBps: -1,
        direction: 'TIGHTENING',
      }),
    ]));
    expect(compared.previousAsOf).toBe('2026-08-12');
  });

  it('parses official curve rows and exposes rating, maturity and observation time', () => {
    const result = parseChinaBondPublicCurvePage(page);

    expect(result).toMatchObject({ status: 'READY', asOf: '2026-08-13', observedAt: '2026-08-13T09:30:00.000Z' });
    expect(result.observations).toEqual(expect.arrayContaining([
      expect.objectContaining({
        spreadKey: 'AAA_CP_NOTE_MINUS_GOVERNMENT',
        maturityYears: 1,
        rating: 'AAA',
        creditType: 'AAA_CP_NOTE',
        governmentYieldPct: 1.21,
        creditYieldPct: 1.53,
        spreadBps: 32,
        unit: 'BASIS_POINTS',
      }),
      expect.objectContaining({
        spreadKey: 'AAA_COMMERCIAL_BANK_MINUS_GOVERNMENT',
        maturityYears: 10,
        spreadBps: 26,
      }),
    ]));
  });

  it('does not fabricate a spread when a curve row or value is missing', () => {
    const result = parseChinaBondPublicCurvePage(page.replace('中债中短期票据收益率曲线(AAA)', '缺失曲线'));

    expect(result.status).toBe('DEGRADED');
    expect(result.observations.every(item => item.creditType === 'AAA_COMMERCIAL_BANK_BOND')).toBe(true);
    expect(result.observations).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ spreadKey: 'AAA_CP_NOTE_MINUS_GOVERNMENT' }),
    ]));
  });

  it('rejects numeric cells with trailing text instead of partially parsing them', () => {
    const result = parseChinaBondPublicCurvePage(page.replace('<td>1.47</td><td>1.49</td><td>1.53</td>', '<td>1.47</td><td>1.49</td><td>1.53x</td>'));

    expect(result.status).toBe('DEGRADED');
    expect(result.observations).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ spreadKey: 'AAA_CP_NOTE_MINUS_GOVERNMENT', maturityYears: 1 }),
    ]));
  });

  it('preserves a legitimate negative spread and marks it for review', () => {
    const result = parseChinaBondPublicCurvePage(page.replace('<td>1.47</td><td>1.49</td><td>1.53</td>', '<td>1.47</td><td>1.49</td><td>1.19</td>'));
    const observation = result.observations.find(item => item.spreadKey === 'AAA_CP_NOTE_MINUS_GOVERNMENT' && item.maturityYears === 1);

    expect(observation).toMatchObject({ spreadBps: -2 });
    expect(observation.qualityFlags).toContain('NEGATIVE_SPREAD_REVIEW');
  });

  it('fails closed for an extreme AAA spread instead of exposing an implausible value', () => {
    const result = parseChinaBondPublicCurvePage(page.replace(
      '<td>1.47</td><td>1.49</td><td>1.53</td>',
      '<td>1.47</td><td>1.49</td><td>50.00</td>',
    ));

    expect(result.observations).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ spreadKey: 'AAA_CP_NOTE_MINUS_GOVERNMENT', maturityYears: 1 }),
    ]));
    expect(result.reason).toBe('CHINABOND_SPREAD_OUT_OF_RANGE');
    expect(result.qualityFlags).toContain('SPREAD_OUT_OF_RANGE');
  });

  it('fails closed for an impossible publication date', () => {
    const result = parseChinaBondPublicCurvePage(page.replace('2026-08-13(%)', '2026-02-30(%)'));

    expect(result.status).toBe('MISSING');
    expect(result.reason).toBe('CHINABOND_CURVE_PUBLICATION_DATE_INVALID');
    expect(result.observations).toEqual([]);
  });

  it('fails closed for a future publication date instead of treating it as current evidence', () => {
    const result = parseChinaBondPublicCurvePage(page.replace('2026-08-13(%)', '2099-08-13(%)'));

    expect(result.status).toBe('MISSING');
    expect(result.reason).toBe('CHINABOND_CURVE_PUBLICATION_DATE_FUTURE');
    expect(result.observations).toEqual([]);
  });

  it('fails closed when the same curve is duplicated', () => {
    const duplicate = '<tr><td>中债国债收益率曲线</td><td>1.19</td><td>1.20</td><td>1.21</td><td>1.26</td><td>1.40</td><td>1.53</td><td>1.70</td><td>2.16</td></tr>';
    const result = parseChinaBondPublicCurvePage(page.replace('</table>', `${duplicate}</table>`));

    expect(result.status).toBe('MISSING');
    expect(result.reason).toBe('CHINABOND_CURVE_DUPLICATE_CURVE');
    expect(result.observations).toEqual([]);
  });

  it('handles the official page overnight header when its value cell is commented out', () => {
    const result = parseChinaBondPublicCurvePage(officialPageWithCommentedOvernightColumn);

    expect(result.status).toBe('READY');
    expect(result.observations).toEqual(expect.arrayContaining([
      expect.objectContaining({ spreadKey: 'AAA_CP_NOTE_MINUS_GOVERNMENT', maturityYears: 1, spreadBps: 31.86 }),
    ]));
  });
});
