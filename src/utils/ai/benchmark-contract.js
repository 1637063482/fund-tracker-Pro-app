// 基金风险指标的显式基准选择与基金元数据兼容性合同
const REQUIRED_BENCHMARK_FIELDS = ['code', 'market', 'currency', 'priceType'];
const REQUIRED_FUND_METADATA_FIELDS = ['type', 'market', 'currency'];

const normalizedText = value => String(value || '').trim().toUpperCase();

export const resolveFundBenchmark = ({ fundMetadata = {}, benchmark } = {}) => {
  if (!benchmark) {
    return {
      status: 'MISSING',
      reason: 'MISSING_BENCHMARK',
      benchmark: null,
      recovery: '显式提供基准代码、市场、币种和价格类型，并确认与基金暴露兼容。',
    };
  }

  const missingFields = REQUIRED_BENCHMARK_FIELDS.filter(field => !normalizedText(benchmark[field]));
  if (missingFields.length > 0) {
    return {
      status: 'MISSING',
      reason: 'MISSING_BENCHMARK_FIELDS',
      benchmark: null,
      missingFields,
      recovery: '补齐基准代码、市场、币种和价格类型。',
    };
  }

  const normalizedBenchmark = {
    code: String(benchmark.code).trim(),
    market: normalizedText(benchmark.market),
    currency: normalizedText(benchmark.currency),
    priceType: normalizedText(benchmark.priceType),
  };
  const fundMarket = normalizedText(fundMetadata.market);
  const fundCurrency = normalizedText(fundMetadata.currency);
  const fundType = normalizedText(fundMetadata.type);
  const missingFundFields = REQUIRED_FUND_METADATA_FIELDS
    .filter(field => !normalizedText(fundMetadata[field]))
    .map(field => `fundMetadata.${field}`);
  if (missingFundFields.length > 0) {
    return {
      status: 'MISSING',
      reason: 'MISSING_FUND_COMPATIBILITY_METADATA',
      benchmark: null,
      missingFields: missingFundFields,
      recovery: '从可信基金资料源补齐主要市场和净值币种后，才能验证显式基准兼容性。',
    };
  }
  const incompatibilities = [];
  if (fundMarket && fundMarket !== normalizedBenchmark.market) incompatibilities.push('MARKET');
  if (fundCurrency && fundCurrency !== normalizedBenchmark.currency) incompatibilities.push('CURRENCY');
  if (incompatibilities.length > 0) {
    return {
      status: 'MISSING',
      reason: 'INCOMPATIBLE_BENCHMARK',
      benchmark: null,
      incompatibilities,
      recovery: '选择与基金市场和币种兼容的基准，或补充可信的基金暴露元数据。',
    };
  }

  if (normalizedBenchmark.market === 'CN'
    && normalizedBenchmark.currency === 'CNY'
    && /(QDII|商品|债券|货币|REIT|海外|港股|美股|原油|黄金)/.test(fundType)) {
    return {
      status: 'MISSING',
      reason: 'INCOMPATIBLE_FUND_EXPOSURE',
      benchmark: null,
      recovery: '补充与基金实际资产暴露一致的可核验基准；当前不把 A 股宽基作为 QDII、商品、债券或货币基金的默认代理。',
    };
  }

  return {
    status: 'READY',
    reason: null,
    benchmark: normalizedBenchmark,
    fundMetadata: {
      type: String(fundMetadata.type || '').trim() || null,
      market: fundMarket || null,
      currency: fundCurrency || null,
    },
  };
};
