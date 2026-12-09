// Yahoo Finance: 차트(일/주/월/분봉 + 프리·애프터), 시세, 기업정보, 옵션, 재무 시계열
const { get, cached, yahooGet } = require('../net');

const Q1 = 'https://query1.finance.yahoo.com';
const Q2 = 'https://query2.finance.yahoo.com';

const RANGE = { '1d': '10y', '1wk': 'max', '1mo': 'max', '5m': '5d', '15m': '1mo', '1h': '3mo', '1m': '1d' };

// 미국 동부시간 기준 세션 구분
const nyFmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
function usSession(ts) {
  const [h, m] = nyFmt.format(new Date(ts * 1000)).split(':').map(Number);
  const t = h * 60 + m;
  if (t >= 240 && t < 570) return 'pre';       // 04:00–09:30
  if (t >= 570 && t < 960) return 'regular';   // 09:30–16:00
  if (t >= 960 && t < 1200) return 'post';     // 16:00–20:00
  return 'overnight';                           // 20:00–04:00 (데이장/주간거래 시간대)
}

async function chart(symbol, interval = '1d', range) {
  range = range || RANGE[interval] || '1y';
  const intraday = /m|h$/.test(interval) && interval !== '1mo';
  return cached(`chart:${symbol}:${interval}:${range}`, intraday ? 30 : 300, async () => {
    const url = `${Q1}/v8/finance/chart/${encodeURIComponent(symbol)}?interval=${interval}&range=${range}&includePrePost=${intraday}&events=div,splits`;
    const j = await get(url);
    const r = j.chart?.result?.[0];
    if (!r) throw new Error(j.chart?.error?.description || '차트 데이터 없음');
    const ts = r.timestamp || [];
    const q = r.indicators?.quote?.[0] || {};
    const isUS = !/\.(KS|KQ)$/.test(symbol) && !symbol.startsWith('^K');
    const candles = [];
    for (let i = 0; i < ts.length; i++) {
      if (q.open[i] == null || q.close[i] == null) continue;
      const rd = (v) => (Math.abs(v) >= 1 ? Math.round(v * 100) / 100 : Math.round(v * 1e5) / 1e5); // 전송량 절감
      const c = { time: ts[i], open: rd(q.open[i]), high: rd(q.high[i]), low: rd(q.low[i]), close: rd(q.close[i]), volume: q.volume[i] || 0 };
      if (intraday && isUS) c.session = usSession(ts[i]);
      candles.push(c);
    }
    const off = r.meta.gmtoffset || 0;
    // 분봉: 차트 축이 거래소 현지시간(미국=ET, 한국=KST)으로 보이도록 오프셋 적용
    if (intraday) for (const c of candles) c.time += off;
    // 일/주/월봉은 날짜 문자열(YYYY-MM-DD)로 – 차트 라이브러리 business day 처리
    if (!intraday) {
      for (const c of candles) c.time = new Date((c.time + off) * 1000).toISOString().slice(0, 10);
      // 같은 날짜 중복 제거(마지막 값 유지)
      const m = new Map(candles.map((c) => [c.time, c]));
      candles.length = 0;
      candles.push(...m.values());
    }
    return { symbol, interval, range, meta: r.meta, candles };
  });
}

const QUOTE_FIELDS = [
  'symbol', 'shortName', 'longName', 'currency', 'marketState', 'exchange', 'fullExchangeName', 'quoteType',
  'regularMarketPrice', 'regularMarketChange', 'regularMarketChangePercent', 'regularMarketTime', 'regularMarketPreviousClose',
  'regularMarketOpen', 'regularMarketDayHigh', 'regularMarketDayLow', 'regularMarketVolume',
  'preMarketPrice', 'preMarketChange', 'preMarketChangePercent', 'preMarketTime',
  'postMarketPrice', 'postMarketChange', 'postMarketChangePercent', 'postMarketTime',
  'overnightMarketPrice', 'overnightMarketChange', 'overnightMarketChangePercent', 'overnightMarketTime',
  'marketCap', 'trailingPE', 'forwardPE', 'epsTrailingTwelveMonths', 'epsForward', 'bookValue', 'priceToBook',
  'fiftyTwoWeekHigh', 'fiftyTwoWeekLow', 'averageDailyVolume3Month', 'sharesOutstanding', 'dividendYield', 'trailingAnnualDividendYield',
  'fiftyDayAverage', 'twoHundredDayAverage',
];

async function quotes(symbols) {
  if (!symbols.length) return [];
  const key = `quotes:${symbols.slice().sort().join(',')}`;
  return cached(key, 5, async () => {
    const out = [];
    for (let i = 0; i < symbols.length; i += 50) {
      const part = symbols.slice(i, i + 50);
      const j = await yahooGet(`${Q2}/v7/finance/quote?symbols=${encodeURIComponent(part.join(','))}`);
      for (const r of j.quoteResponse?.result || []) {
        out.push(Object.fromEntries(QUOTE_FIELDS.filter((f) => r[f] !== undefined).map((f) => [f, r[f]])));
      }
    }
    return out;
  });
}

/** crumb 없이 되는 v8 차트의 meta 로 시세 만들기 (지수·환율·선물·미국 종목 대체용) */
async function chartQuote(symbol) {
  return cached(`cq:${symbol}`, 15, async () => {
    const j = await get(`${Q1}/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=5d`);
    const r = j.chart?.result?.[0];
    const m = r?.meta;
    if (!m || m.regularMarketPrice == null) return null;
    // 전일 종가: 일봉 중 마지막 거래일 이전 봉의 종가
    const closes = (r.indicators?.quote?.[0]?.close || []).filter((v) => v != null);
    const prev = m.previousClose ?? (closes.length >= 2 ? closes[closes.length - 2] : m.chartPreviousClose);
    const px = m.regularMarketPrice;
    return {
      symbol, shortName: m.shortName || m.longName || symbol, longName: m.longName, currency: m.currency,
      fullExchangeName: m.fullExchangeName, regularMarketPrice: px, regularMarketTime: m.regularMarketTime,
      regularMarketPreviousClose: prev, regularMarketChange: prev ? px - prev : null, regularMarketChangePercent: prev ? (px / prev - 1) * 100 : null,
      regularMarketDayHigh: m.regularMarketDayHigh, regularMarketDayLow: m.regularMarketDayLow, regularMarketVolume: m.regularMarketVolume,
      fiftyTwoWeekHigh: m.fiftyTwoWeekHigh, fiftyTwoWeekLow: m.fiftyTwoWeekLow, source: 'yahoo-chart',
    };
  });
}

async function summary(symbol) {
  return cached(`qs:${symbol}`, 600, async () => {
    const modules = 'assetProfile,summaryDetail,defaultKeyStatistics,financialData,calendarEvents,recommendationTrend,earningsTrend,price';
    const j = await yahooGet(`${Q2}/v10/finance/quoteSummary/${encodeURIComponent(symbol)}?modules=${modules}`);
    return j.quoteSummary?.result?.[0] || {};
  });
}

async function options(symbol, date) {
  return cached(`opt:${symbol}:${date || ''}`, 60, async () => {
    try {
      const j = await yahooGet(`${Q2}/v7/finance/options/${encodeURIComponent(symbol)}${date ? `?date=${date}` : ''}`);
      return j.optionChain?.result?.[0];
    } catch (e) {
      // Yahoo 인증이 막히면(클라우드 IP) Nasdaq 공개 옵션 체인으로 대체 (IV 없음)
      const alt = await require('./nasdaq').options(symbol, date).catch(() => null);
      if (alt) return alt;
      throw e;
    }
  });
}

// 재무제표 시계열 (손익/재무상태/현금흐름)
const FIN_ROWS = [
  ['TotalRevenue', '매출액'], ['GrossProfit', '매출총이익'], ['OperatingIncome', '영업이익'], ['EBIT', 'EBIT(이자·세전이익)'], ['EBITDA', 'EBITDA'],
  ['DepreciationAndAmortization', '감가상각비'],
  ['NetIncome', '순이익'], ['DilutedEPS', 'EPS(희석)'], ['DilutedAverageShares', '희석주식수'],
  ['TotalAssets', '자산총계'], ['CurrentAssets', '유동자산'], ['TotalLiabilitiesNetMinorityInterest', '부채총계'], ['CurrentLiabilities', '유동부채'],
  ['StockholdersEquity', '자본총계'], ['InvestedCapital', '투하자본'],
  ['CashAndCashEquivalents', '현금성자산'], ['TotalDebt', '총차입금'],
  ['OperatingCashFlow', '영업현금흐름'], ['CapitalExpenditure', 'CAPEX'], ['FreeCashFlow', '잉여현금흐름(FCF)'], ['CashDividendsPaid', '배당금 지급'],
];
// 매출이 비어 있으면 이 항목으로 대체 (Yahoo가 TotalRevenue를 막은 경우)
const FALLBACK_TYPES = ['OperatingRevenue'];

async function financials(symbol, period = 'annual') {
  return cached(`fin:${symbol}:${period}`, 1800, async () => {
    const prefix = period === 'quarterly' ? 'quarterly' : 'annual';
    const types = [...FIN_ROWS.map(([k]) => k), ...FALLBACK_TYPES].map((k) => prefix + k).join(',');
    const now = Math.floor(Date.now() / 1000);
    const url = `${Q2}/ws/fundamentals-timeseries/v1/finance/timeseries/${encodeURIComponent(symbol)}?type=${types}&period1=${now - 7 * 365 * 86400}&period2=${now + 86400}`;
    const j = await get(url);
    const byType = {};
    const dates = new Set();
    for (const r of j.timeseries?.result || []) {
      const t = r.meta.type[0];
      for (const v of r[t] || []) {
        if (!v) continue;
        dates.add(v.asOfDate);
        (byType[t.replace(prefix, '')] ||= {})[v.asOfDate] = v.reportedValue?.raw;
      }
    }
    const cols = [...dates].sort().slice(period === 'quarterly' ? -8 : -6);
    const val = (k, d) => byType[k]?.[d] ?? null;
    const rows = FIN_ROWS.map(([k, label]) => ({
      key: k, label,
      values: cols.map((d) => {
        let v = val(k, d);
        if (v == null && k === 'TotalRevenue') v = val('OperatingRevenue', d);
        if (v == null && k === 'EBITDA' && val('EBIT', d) != null && val('DepreciationAndAmortization', d) != null) v = val('EBIT', d) + val('DepreciationAndAmortization', d);
        return v;
      }),
    }));
    return { period, columns: cols, rows, unit: 'raw' };
  });
}

module.exports = { chart, chartQuote, quotes, summary, options, financials, usSession };
