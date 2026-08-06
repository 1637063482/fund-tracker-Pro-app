// 数据归档专用指数清单：保存主要市场基准、风格与交易板块的独立时序数据

export const ARCHIVE_MARKET_ASSETS = Object.freeze([
  { code: 'sh000001', name: '上证指数', category: '市场基准' },
  { code: 'sz399001', name: '深证成指', category: '市场基准' },
  { code: 'sz399006', name: '创业板指', category: '成长风格' },
  { code: 'sh000688', name: '科创50', category: '科技成长' },
  { code: 'bj899050', name: '北证50', category: '北交所' },
  { code: 'sh000016', name: '上证50', category: '大盘蓝筹' },
  { code: 'sz399330', name: '深证100', category: '大盘成长' },
  { code: 'sh000300', name: '沪深300', category: '核心宽基' },
  { code: 'sh000905', name: '中证500', category: '中盘风格' },
  { code: 'sh000852', name: '中证1000', category: '小盘风格' },
  { code: 'sh000985', name: '中证全指', category: '全市场基准' },
  { code: 'sh511260', name: '10年期国债ETF', category: '利率资产' },
  { code: 'sh511090', name: '30年期国债ETF', category: '利率资产' },
]);

export const getArchiveMarketCodes = () => ARCHIVE_MARKET_ASSETS.map(asset => asset.code);
