import { describe, expect, it } from 'vitest';
import { ARCHIVE_MARKET_ASSETS, getArchiveMarketCodes } from '../services/archiveMarketConfig';
import { buildArchiveMarketQuoteQuery } from '../services/archiveDataFetcher';

describe('数据归档指数清单', () => {
  it('覆盖主要市场基准、风格与交易板块，并保留独立行情代码', () => {
    expect(getArchiveMarketCodes()).toEqual([
      'sh000001',
      'sz399001',
      'sz399006',
      'sh000688',
      'bj899050',
      'sh000016',
      'sz399330',
      'sh000300',
      'sh000905',
      'sh000852',
      'sh000985',
      'sh511260',
      'sh511090',
    ]);
    expect(ARCHIVE_MARKET_ASSETS).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'sh000688', name: '科创50' }),
      expect.objectContaining({ code: 'bj899050', name: '北证50' }),
      expect.objectContaining({ code: 'sh000016', name: '上证50' }),
      expect.objectContaining({ code: 'sz399330', name: '深证100' }),
      expect.objectContaining({ code: 'sh000300', name: '沪深300' }),
      expect.objectContaining({ code: 'sh000905', name: '中证500' }),
      expect.objectContaining({ code: 'sh000852', name: '中证1000' }),
    ]));
  });

  it('只扩展归档请求，默认行情请求仍保持原有五个代码', () => {
    expect(buildArchiveMarketQuoteQuery()).toBe(getArchiveMarketCodes().join(','));
    expect(buildArchiveMarketQuoteQuery(ARCHIVE_MARKET_ASSETS)).toBe(getArchiveMarketCodes().join(','));
  });
});
