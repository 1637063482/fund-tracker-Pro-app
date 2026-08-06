// CORS 代理目标域名白名单测试
import { describe, expect, it } from 'vitest';
import {
  isAllowedProxyTarget,
  parseLprReport,
  parsePbcMacroReport,
} from '../my-cors-proxy';

describe('CORS proxy target allowlist', () => {
  it('allows the exact domain and its real subdomains', () => {
    expect(isAllowedProxyTarget(new URL('https://api.exa.ai/search'))).toBe(true);
    expect(isAllowedProxyTarget(new URL('https://qt.gtimg.cn/q=sh000001'))).toBe(true);
    expect(isAllowedProxyTarget(new URL('https://www.pbc.gov.cn/diaochatongjisi/116219/116225/index.html'))).toBe(true);
    expect(isAllowedProxyTarget(new URL('https://r.jina.ai/http://example.com'))).toBe(true);
  });

  it('rejects domains that only contain an allowed name', () => {
    expect(isAllowedProxyTarget(new URL('https://api.exa.ai.attacker.test'))).toBe(false);
    expect(isAllowedProxyTarget(new URL('https://evilgtimg.cn'))).toBe(false);
    expect(isAllowedProxyTarget(new URL('https://notpbc.gov.cn'))).toBe(false);
  });

  it('rejects insecure targets', () => {
    expect(isAllowedProxyTarget(new URL('http://eastmoney.com'))).toBe(false);
  });
});

describe('official PBC macro parsers', () => {
  it('parses the full M2 and social-financing dataset from the official report', () => {
    const report = parsePbcMacroReport(
      '<p>广义货币（M2）余额356.71万亿元，同比增长8%。</p>'
        + '<p>社会融资规模存量为462.06万亿元，同比增长7.4%。</p>'
        + '<p>社会融资规模增量为20.84万亿元。</p>',
      'PBC official report',
      '2026年6月金融统计数据报告',
    );

    expect(report.values).toEqual({
      m2BalanceWanYi: 356.71,
      m2YoY: 8,
      socialFinancingStockWanYi: 462.06,
      socialFinancingStockYoY: 7.4,
      socialFinancingIncrementWanYi: 20.84,
    });
  });

  it('parses both LPR fields from the official announcement', () => {
    const report = parseLprReport(
      '<p>1年期LPR为3.0%，5年期以上LPR为3.5%。</p>',
      'PBC official LPR',
      '2026年7月20日贷款市场报价利率',
    );

    expect(report.values).toEqual({ lpr1Y: 3, lpr5Y: 3.5 });
  });
});
