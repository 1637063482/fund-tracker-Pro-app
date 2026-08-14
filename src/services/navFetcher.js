// 基金净值拉取服务：获取最新确认净值，保留来源日期、观测时间和代理轮换信息
import { fetchJsonWithProxyFallback, fetchTextWithProxyFallback } from '../utils/ai/proxy';

const parseConfirmedNavDate = value => {
  const raw = String(value || '').trim().replace(/\//g, '-');
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const [, yearText, monthText, dayText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const calendarCheck = new Date(Date.UTC(year, month - 1, day));
  if (
    calendarCheck.getUTCFullYear() !== year
    || calendarCheck.getUTCMonth() !== month - 1
    || calendarCheck.getUTCDate() !== day
  ) return null;
  const sourceDate = `${yearText}-${monthText}-${dayText}`;
  // 来源只提供确认日而未提供发布时刻；15:00 Asia/Shanghai 是明确记录的收盘观测约定。
  const observedAt = new Date(`${sourceDate}T15:00:00+08:00`);
  if (Number.isNaN(observedAt.getTime())) return null;
  return { sourceDate, observedAt: observedAt.toISOString() };
};

const createNavRecord = ({ nav, name, source, sourceDate, fetchedAt }) => {
  const timing = parseConfirmedNavDate(sourceDate);
  const staleAfter = timing
    ? new Date(new Date(timing.observedAt).getTime() + (4 * 24 * 60 * 60 * 1000)).toISOString()
    : null;
  return {
    nav,
    name,
    source,
    navKind: 'LATEST_CONFIRMED_NAV',
    date: timing?.sourceDate ? timing.sourceDate.substring(5) : String(sourceDate || '').substring(5),
    sourceDate: timing?.sourceDate || null,
    observedAt: timing?.observedAt || null,
    effectiveAvailableAt: fetchedAt,
    staleAfter,
    fetchedAt,
    qualityFlags: timing ? ['CONFIRMED_NAV_DATE_AT_15_00_ASIA_SHANGHAI_CONVENTION'] : ['MISSING_NAV_SOURCE_DATE'],
  };
};

const parseFiniteNav = value => {
  const raw = String(value ?? '').replace(/,/g, '').trim();
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(raw)) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
};

const fetchTiantianHistoryRecord = async ({ code, fallbackName, settings, fetchedAt }) => {
  const targetUrl = `https://api.fund.eastmoney.com/f10/lsjz?fundCode=${code}&pageIndex=1&pageSize=1`;
  const { data } = await fetchJsonWithProxyFallback(settings, targetUrl);
  const row = data?.Data?.LSJZList?.[0];
  const nav = parseFiniteNav(row?.DWJZ);
  if (nav == null || !row?.FSRQ) throw new Error('INVALID_CONFIRMED_NAV_HISTORY_PAYLOAD');
  return createNavRecord({
    nav,
    name: fallbackName,
    source: '天天(Web历史)',
    sourceDate: row.FSRQ,
    fetchedAt,
  });
};

export async function fetchFundNavService({
  codeToFetch = null,
  funds,
  fundNavs,
  settings,
  setFundNavs,
  setFetchingNavCodes,
}) {
  let codesToQuery = [];
  if (codeToFetch) {
    codesToQuery.push(codeToFetch);
    setFetchingNavCodes(prev => ({ ...prev, [codeToFetch]: true }));
  } else {
    codesToQuery = funds.filter(f => f.mode === 'auto' && !f.isArchived && f.fundCode).map(f => f.fundCode);
  }

  if (codesToQuery.length === 0) return false;
  codesToQuery = [...new Set(codesToQuery)];
  const newNavs = { ...fundNavs };
  let hasChanges = false;
  let fetchSuccess = false;
  const currentDataSource = settings.navDataSource || 'tiantian';

  for (const code of codesToQuery) {
    const fundObj = funds.find(f => f.fundCode === code);
    const fallbackName = fundNavs[code]?.name || fundObj?.name || '未知名称';
    const fetchedAt = new Date().toISOString();
    try {
      if (currentDataSource === 'tiantian') {
        const result = await new Promise((resolve, reject) => {
          const script = document.createElement('script');
          script.referrerPolicy = "no-referrer";
          script.charset = "utf-8";
          const timer = setTimeout(() => { script.remove(); reject(new Error('Timeout')); }, 8000);

          script.src = `https://fundgz.1234567.com.cn/js/${code}.js?rt=${Date.now()}`;

          script.onload = () => {
            clearTimeout(timer);
            script.remove();
            resolve();
          };
          script.onerror = () => { clearTimeout(timer); script.remove(); reject(new Error('加载失败')); };

          const originalCallback = window.jsonpgz;
          window.jsonpgz = (data) => {
            if (data && data.fundcode === code) {
              const actualNav = parseFiniteNav(data.dwjz);
              if (actualNav != null) {
                resolve({ nav: actualNav, name: data.name, source: '天天(最新确认净值)', sourceDate: data.jzrq || null });
              } else {
                reject(new Error('无实际净值数据'));
              }
            }
            if (originalCallback) originalCallback(data);
          };

          document.head.appendChild(script);
        });

        if (result && result.nav != null) {
          newNavs[code] = createNavRecord({ ...result, fetchedAt });
          hasChanges = true;
          fetchSuccess = true;
        }
      } else if (currentDataSource === 'sina') {
        const targetUrl = `https://hq.sinajs.cn/list=f_${code}`;
        const { text } = await fetchTextWithProxyFallback(settings, targetUrl, { encoding: 'gbk' });
        const match = text.match(new RegExp(`hq_str_f_${code}="([^"]*)";`));
        if (match && match[1]) {
          const parts = match[1].split(',');
          const currentNav = parseFiniteNav(parts[1]);
          if (currentNav == null || !parts[4]) throw new Error('INVALID_SINA_NAV_PAYLOAD');
          newNavs[code] = createNavRecord({
            nav: currentNav, name: parts[0], source: '新浪财经', sourceDate: parts[4], fetchedAt,
          });
          hasChanges = true;
          fetchSuccess = true;
        } else {
          throw new Error('INVALID_SINA_NAV_PAYLOAD');
        }
      } else if (currentDataSource === 'tiantian_lsjz') {
        newNavs[code] = await fetchTiantianHistoryRecord({ code, fallbackName, settings, fetchedAt });
        hasChanges = true;
        fetchSuccess = true;
      } else if (currentDataSource === 'danjuan') {
        const targetUrl = `https://danjuanfunds.com/djapi/fund/${code}`;
        const { data } = await fetchJsonWithProxyFallback(settings, targetUrl);
        const nav = parseFiniteNav(data?.data?.fund_derived?.unit_nav);
        const name = data?.data?.fd_name || fallbackName;
        if (nav == null || !data?.data?.fund_derived?.end_date) throw new Error('INVALID_DANJUAN_NAV_PAYLOAD');
        newNavs[code] = createNavRecord({
          nav,
          name,
          source: '蛋卷基金',
          sourceDate: data.data.fund_derived.end_date,
          fetchedAt,
        });
        hasChanges = true;
        fetchSuccess = true;
      }
    } catch (e) {
      if (currentDataSource !== 'tiantian_lsjz') {
        try {
          newNavs[code] = await fetchTiantianHistoryRecord({ code, fallbackName, settings, fetchedAt });
          hasChanges = true;
          fetchSuccess = true;
          continue;
        } catch (fallbackError) {
          console.warn(`拉取基金 ${code} 净值失败 (${currentDataSource})，历史回退也失败:`, fallbackError);
        }
      }
      console.warn(`拉取基金 ${code} 净值失败 (${currentDataSource}):`, e);
    }
  }

  if (hasChanges) {
    setFundNavs(newNavs);
  }

  if (codeToFetch) {
    setFetchingNavCodes(prev => ({ ...prev, [codeToFetch]: false }));
    return fetchSuccess ? newNavs[codeToFetch] : false;
  }
  return fetchSuccess;
}
