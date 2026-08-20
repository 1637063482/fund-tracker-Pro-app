// 中债公开收益率曲线解析与同期限信用利差计算

export const CHINABOND_PUBLIC_CURVE_URL = 'https://yield.chinabond.com.cn/cbweb-cbrc-web/cbrc/showCbrc?locale=zh_CN';
export const CHINABOND_PUBLIC_PUBLICATION_TIME = '17:30:00+08:00';
export const CREDIT_SPREAD_MATURITIES = Object.freeze([1, 3, 5, 10]);

const CURVE_FAMILY_DEFINITIONS = Object.freeze([
  {
    key: 'AAA_COMMERCIAL_BANK_MINUS_GOVERNMENT',
    label: 'AAA商业银行普通债-国债',
    creditType: 'AAA_COMMERCIAL_BANK_BOND',
    aliases: ['中债商业银行普通债收益率曲线(AAA)', 'ChinaBond Financial Bond of Commercial Bank Yield Curve (AAA)', 'Financial Bond of Commercial Bank Yield Curve (AAA)'],
  },
  {
    key: 'AAA_CP_NOTE_MINUS_GOVERNMENT',
    label: 'AAA中短期票据-国债',
    creditType: 'AAA_CP_NOTE',
    aliases: ['中债中短期票据收益率曲线(AAA)', 'ChinaBond CP&Note Yield Curve (AAA)', 'CP&Note Yield Curve (AAA)'],
  },
]);

const GOVERNMENT_CURVE_ALIASES = ['中债国债收益率曲线', 'ChinaBond Government Bond Yield Curve', 'Government Bond Yield Curve'];

const decodeHtml = value => String(value || '')
  .replace(/&nbsp;/gi, ' ')
  .replace(/&amp;/gi, '&')
  .replace(/&lt;/gi, '<')
  .replace(/&gt;/gi, '>')
  .replace(/&quot;/gi, '"')
  .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)));

const stripHtml = value => decodeHtml(String(value || '')
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/<[^>]*>/g, ' '))
  .replace(/\s+/g, ' ')
  .trim();

const normalizeCurveName = value => stripHtml(value)
  .replace(/[（）]/g, match => match === '（' ? '(' : ')')
  .replace(/\s+/g, '')
  .trim();

const parseRows = html => [...String(html || '').matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)]
  .map(match => [...match[1].matchAll(/<(?:td|th)\b[^>]*>([\s\S]*?)<\/(?:td|th)>/gi)]
    .map(cell => stripHtml(cell[1])))
  .filter(cells => cells.length > 0);

const parseMaturity = value => {
  const match = String(value || '').match(/^(\d+(?:\.\d+)?)\s*(月|M|年|Y)$/i);
  if (!match) return null;
  const number = Number(match[1]);
  if (!Number.isFinite(number) || number <= 0) return null;
  return match[2].toUpperCase() === '月' || match[2].toUpperCase() === 'M'
    ? number / 12
    : number;
};

const isOvernightMaturity = value => /^(?:隔夜(?:\s+隔夜)?|overnight)$/i.test(String(value || '').trim());

const parseStrictNumber = value => {
  const normalized = String(value ?? '').replace(/,/g, '').trim();
  if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(normalized)) return null;
  const number = Number(normalized);
  return Number.isFinite(number) ? number : null;
};

const parseIsoDate = value => {
  const date = String(value || '').trim();
  const match = date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year
    || parsed.getUTCMonth() !== month - 1
    || parsed.getUTCDate() !== day
  ) return null;
  return date;
};

const publicationTimestamp = date => {
  const validDate = parseIsoDate(date);
  if (!validDate) return null;
  const parsed = new Date(`${validDate}T${CHINABOND_PUBLIC_PUBLICATION_TIME}`);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
};

const getCurveRows = (rows, aliases) => {
  const aliasSet = new Set(aliases.map(normalizeCurveName));
  const matches = rows.filter(row => aliasSet.has(normalizeCurveName(row[0])));
  return matches;
};

const buildCurve = (row, maturityHeaders, overnightHeaderIndex) => {
  const rawValues = row.slice(1);
  const values = rawValues.length === maturityHeaders.length + 1 && overnightHeaderIndex >= 0
    ? rawValues.filter((_, index) => index !== overnightHeaderIndex)
    : rawValues;
  return {
    name: row[0],
    values: values.map(parseStrictNumber),
    validLength: values.length === maturityHeaders.length,
  };
};

export const calculateCurveSpread = (creditYieldPct, governmentYieldPct) => {
  if (!Number.isFinite(creditYieldPct) || !Number.isFinite(governmentYieldPct)) return null;
  return Number(((creditYieldPct - governmentYieldPct) * 100).toFixed(4));
};

// 只有同一利差族、同一期限且前一日期严格早于当前日期时，才计算收窄/走阔方向。
export const compareCurveSpreadObservations = (current, previous) => {
  const currentObservations = Array.isArray(current?.observations) ? current.observations : [];
  const previousObservations = Array.isArray(previous?.observations) ? previous.observations : [];
  const canCompare = Boolean(
    current?.asOf
    && previous?.asOf
    && previous.asOf < current.asOf
    && currentObservations.length > 0
    && previousObservations.length > 0,
  );
  if (!canCompare) {
    return { ...current, previousAsOf: null, directionAvailable: false, observations: currentObservations };
  }

  const previousByIdentity = new Map(previousObservations.map(item => [
    `${item.spreadKey}:${item.maturityYears}`,
    item,
  ]));
  const observations = currentObservations.map(item => {
    const prior = previousByIdentity.get(`${item.spreadKey}:${item.maturityYears}`);
    if (!prior || !Number.isFinite(prior.spreadBps) || !Number.isFinite(item.spreadBps)) return item;
    const deltaBps = Number((item.spreadBps - prior.spreadBps).toFixed(4));
    return {
      ...item,
      previousAsOf: previous.asOf,
      previousSpreadBps: prior.spreadBps,
      deltaBps,
      direction: deltaBps < 0 ? 'TIGHTENING' : (deltaBps > 0 ? 'WIDENING' : 'FLAT'),
    };
  });
  const directionAvailable = observations.length > 0 && observations.every(item => item.direction);
  return {
    ...current,
    previousAsOf: directionAvailable ? previous.asOf : null,
    directionAvailable,
    observations,
  };
};

const missingResult = (reason, extra = {}) => ({
  status: 'MISSING',
  reason,
  observations: [],
  ...extra,
});

export const parseChinaBondPublicCurvePage = html => {
  const rows = parseRows(html);
  const headerRows = rows.filter(row => /^\d{4}-\d{2}-\d{2}\s*\(%\)$/.test(row[0] || ''));
  if (headerRows.length === 0) return missingResult('CHINABOND_CURVE_HEADER_MISSING');
  if (headerRows.length > 1) return missingResult('CHINABOND_CURVE_DUPLICATE_HEADER');

  const header = headerRows[0];
  const rawDate = header[0].replace(/\s+/g, '').replace(/\(%\)$/, '');
  const asOf = parseIsoDate(rawDate);
  if (!asOf) return missingResult('CHINABOND_CURVE_PUBLICATION_DATE_INVALID');
  const todayShanghai = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date());
  if (asOf > todayShanghai) return missingResult('CHINABOND_CURVE_PUBLICATION_DATE_FUTURE', { asOf });
  const observedAt = publicationTimestamp(asOf);

  const rawMaturityHeaders = header.slice(1);
  const overnightHeaderIndex = rawMaturityHeaders.findIndex(isOvernightMaturity);
  const maturityHeaders = rawMaturityHeaders.filter((_, index) => index !== overnightHeaderIndex);
  const maturities = maturityHeaders.map(parseMaturity);
  if (maturities.some(value => value == null)) return missingResult('CHINABOND_CURVE_HEADER_INVALID', { asOf, observedAt });
  const uniqueMaturities = new Set(maturities.map(value => String(value)));
  if (uniqueMaturities.size !== maturities.length) return missingResult('CHINABOND_CURVE_DUPLICATE_MATURITY', { asOf, observedAt });

  const governmentRows = getCurveRows(rows, GOVERNMENT_CURVE_ALIASES);
  if (governmentRows.length > 1) return missingResult('CHINABOND_CURVE_DUPLICATE_CURVE', { asOf, observedAt });
  const government = governmentRows[0] ? buildCurve(governmentRows[0], maturityHeaders, overnightHeaderIndex) : null;
  if (government && !government.validLength) return missingResult('CHINABOND_CURVE_ROW_LENGTH_INVALID', { asOf, observedAt });

  const familyCurves = CURVE_FAMILY_DEFINITIONS.map(definition => {
    const matches = getCurveRows(rows, definition.aliases);
    if (matches.length > 1) return { ...definition, duplicate: true, curve: null };
    return { ...definition, duplicate: false, curve: matches[0] ? buildCurve(matches[0], maturityHeaders, overnightHeaderIndex) : null };
  });
  if (familyCurves.some(item => item.duplicate || (item.curve && !item.curve.validLength))) {
    return missingResult(
      familyCurves.some(item => item.duplicate) ? 'CHINABOND_CURVE_DUPLICATE_CURVE' : 'CHINABOND_CURVE_ROW_LENGTH_INVALID',
      { asOf, observedAt },
    );
  }

  let hasOutOfRangeSpread = false;
  const observations = familyCurves.flatMap(family => maturities
    .map((maturityYears, index) => {
      if (!CREDIT_SPREAD_MATURITIES.includes(maturityYears)) return null;
      const governmentYieldPct = government?.values[index] ?? null;
      const creditYieldPct = family.curve?.values[index] ?? null;
      const spreadBps = calculateCurveSpread(creditYieldPct, governmentYieldPct);
      if (spreadBps == null) return null;
      if (Math.abs(spreadBps) > 2000) {
        hasOutOfRangeSpread = true;
        return null;
      }
      return {
        spreadKey: family.key,
        label: family.label,
        maturityYears,
        rating: 'AAA',
        creditType: family.creditType,
        governmentYieldPct,
        creditYieldPct,
        spreadBps,
        unit: 'BASIS_POINTS',
        asOf,
        observedAt,
        qualityFlags: spreadBps < 0 ? ['NEGATIVE_SPREAD_REVIEW'] : [],
      };
    })
    .filter(Boolean));

  const expectedKeys = familyCurves.flatMap(family => CREDIT_SPREAD_MATURITIES.map(maturity => `${family.key}:${maturity}`));
  const observedKeys = new Set(observations.map(item => `${item.spreadKey}:${item.maturityYears}`));
  const complete = Boolean(government && familyCurves.every(family => family.curve))
    && expectedKeys.every(key => observedKeys.has(key));
  return {
    status: complete ? 'READY' : (observations.length > 0 ? 'DEGRADED' : 'MISSING'),
    reason: hasOutOfRangeSpread
      ? 'CHINABOND_SPREAD_OUT_OF_RANGE'
      : (complete ? null : (observations.length > 0 ? 'CHINABOND_CURVE_PARTIAL' : 'CHINABOND_CURVE_DATA_MISSING')),
    asOf,
    observedAt,
    maturities,
    curves: {
      government,
      commercialBankAAA: familyCurves[0].curve,
      cpNoteAAA: familyCurves[1].curve,
    },
    observations,
    qualityFlags: hasOutOfRangeSpread ? ['SPREAD_OUT_OF_RANGE'] : [],
  };
};
