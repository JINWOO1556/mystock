// 네이버 증권(모바일 API): 한국 종목 실시간 시세, 투자지표, 재무제표, 공시, 수급
const fs = require('fs');
const path = require('path');
const { get, cached } = require('../net');

const BASE = 'https://m.stock.naver.com/api/stock';

const num = (s) => {
  if (s == null) return null;
  const v = parseFloat(String(s).replace(/[,%배원+]/g, ''));
  return Number.isFinite(v) ? v : null;
};

async function basic(code) {
  return cached(`nv:basic:${code}`, 5, () => get(`${BASE}/${code}/basic`));
}

async function integration(code) {
  return cached(`nv:integ:${code}`, 60, () => get(`${BASE}/${code}/integration`));
}

/** 투자자별 일별 순매수(주) + 종가·거래량, 최근 n 거래일 (오래된 → 최근 순). 30분 캐시 */
async function investorTrend(code, n = 50) {
  return cached(`nv:trend:${code}:${n}`, 1800, async () => {
    const rows = await get(`${BASE}/${code}/trend?pageSize=${n}`);
    return (rows || []).map((r) => ({
      date: r.bizdate, close: num(r.closePrice), volume: num(r.accumulatedTradingVolume),
      foreign: num(r.foreignerPureBuyQuant), organ: num(r.organPureBuyQuant), individual: num(r.individualPureBuyQuant),
    })).filter((r) => r.close != null).reverse();
  });
}

/** 한국 종목 시세를 Yahoo quote 형태로 정규화 */
async function quote(code, symbol) {
  const [b, ig] = await Promise.all([basic(code), integration(code).catch(() => null)]);
  const info = Object.fromEntries((ig?.totalInfos || []).map((x) => [x.code, x.value]));
  const sign = b.compareToPreviousPrice?.name === 'FALLING' || b.compareToPreviousPrice?.name === 'LOWER_LIMIT' ? -1 : 1;
  const q = {
    symbol, shortName: b.stockName, currency: 'KRW',
    marketState: b.marketStatus === 'OPEN' ? 'REGULAR' : 'CLOSED',
    regularMarketPrice: num(b.closePrice),
    regularMarketChange: sign * Math.abs(num(b.compareToPreviousClosePrice)),
    regularMarketChangePercent: sign * Math.abs(num(b.fluctuationsRatio)),
    regularMarketTime: b.localTradedAt ? Math.floor(new Date(b.localTradedAt).getTime() / 1000) : null,
    regularMarketPreviousClose: num(info.lastClosePrice),
    regularMarketOpen: num(info.openPrice), regularMarketDayHigh: num(info.highPrice), regularMarketDayLow: num(info.lowPrice),
    regularMarketVolume: num(info.accumulatedTradingVolume),
    tradingValue: info.accumulatedTradingValue, marketCapText: info.marketValue,
    trailingPE: num(info.per), epsTrailingTwelveMonths: num(info.eps), forwardPE: num(info.cnsPer), epsForward: num(info.cnsEps),
    priceToBook: num(info.pbr), bookValue: num(info.bps), dividendYield: num(info.dividendYieldRatio), dividend: num(info.dividend),
    fiftyTwoWeekHigh: num(info.highPriceOf52Weeks), fiftyTwoWeekLow: num(info.lowPriceOf52Weeks),
    foreignRate: info.foreignRate,
  };
  // 넥스트레이드(NXT) 프리/애프터마켓 정보가 있으면 포함
  const nxt = normOver(b.overMarketPriceInfo);
  if (nxt) q.nxt = nxt;
  return q;
}

/** 시간외(NXT, 미국 데이장/프리/애프터) 가격 정보 정규화 */
function normOver(ov) {
  if (!ov || !ov.overPrice) return null;
  const falling = ['FALLING', 'LOWER_LIMIT'].includes(ov.compareToPreviousPrice?.name);
  const sign = falling ? -1 : 1;
  return {
    session: ov.tradingSessionType, status: ov.overMarketStatus, price: num(ov.overPrice),
    change: sign * Math.abs(num(ov.compareToPreviousClosePrice) || 0),
    changePercent: sign * Math.abs(num(ov.fluctuationsRatio) || 0),
    time: ov.localTradedAt,
  };
}

// ---------------- 미국 종목 (네이버 해외주식) ----------------
// 한글 종목명·한글 업종·한글 기업개요·데이장(오버나잇) 시세
const US_FILE = path.join(__dirname, '..', '..', 'data', 'naver_us.json');
let usMap = {};
try { usMap = JSON.parse(fs.readFileSync(US_FILE, 'utf8')); } catch {}
let saveTimer = null;
function saveUsMap() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fs.mkdirSync(path.dirname(US_FILE), { recursive: true });
    fs.writeFileSync(US_FILE, JSON.stringify(usMap));
  }, 2000);
}
const pending = new Map();

/** 티커 → {reuters, nameKo} (한 번 찾으면 파일에 저장) */
async function usLookup(ticker) {
  if (ticker in usMap) return usMap[ticker];
  if (pending.has(ticker)) return pending.get(ticker);
  const p = (async () => {
    const want = ticker.toUpperCase().replace('-', '.');
    const j = await get(`https://ac.stock.naver.com/ac?q=${encodeURIComponent(want)}&target=stock`);
    const it = (j.items || []).find((x) => x.nationCode === 'USA' && x.code.toUpperCase() === want);
    usMap[ticker] = it ? { reuters: it.reutersCode, nameKo: /[가-힣]/.test(it.name) ? it.name : null } : null;
    saveUsMap();
    return usMap[ticker];
  })().finally(() => pending.delete(ticker));
  pending.set(ticker, p);
  return p;
}

/** 캐시에 있는 한글명만 즉시 반환, 없으면 백그라운드로 조회 */
function usNameKoCached(ticker) {
  if (ticker in usMap) return usMap[ticker]?.nameKo || null;
  usLookup(ticker).catch(() => {});
  return null;
}

/** "1,217조 7,067억" / "5조 1,238억 USD" → 숫자 */
function parseKoMoney(t) {
  if (!t) return null;
  const s = String(t).replace(/,/g, '');
  let v = 0;
  const jo = /([\d.]+)\s*조/.exec(s);
  const eok = /([\d.]+)\s*억/.exec(s);
  const man = /([\d.]+)\s*만/.exec(s);
  if (jo) v += +jo[1] * 1e12;
  if (eok) v += +eok[1] * 1e8;
  if (man) v += +man[1] * 1e4;
  return v || null;
}

/** 미국 종목 시세 (Yahoo 차단 시 대체). 필드 이름은 Yahoo 시세와 동일하게 */
async function usQuote(ticker) {
  const info = await usLookup(ticker).catch(() => null);
  if (!info) return null;
  const b = await cached(`nv:usb:${info.reuters}`, 5, () => get(`https://api.stock.naver.com/stock/${info.reuters}/basic`));
  const t = Object.fromEntries((b.stockItemTotalInfos || []).map((x) => [x.code, x.value]));
  const px = num(b.closePriceRaw);
  const ch = num(b.compareToPreviousClosePriceRaw);
  const dy = num(t.dividendYieldRatio);
  return {
    symbol: ticker, shortName: b.stockNameEng, nameKo: b.stockName, currency: 'USD',
    marketState: b.marketStatus === 'OPEN' ? 'REGULAR' : 'CLOSED',
    regularMarketPrice: px, regularMarketChange: ch, regularMarketChangePercent: num(b.fluctuationsRatioRaw),
    regularMarketPreviousClose: px != null && ch != null ? px - ch : num(t.basePrice),
    regularMarketTime: b.localTradedAt ? Math.floor(new Date(b.localTradedAt).getTime() / 1000) : null,
    regularMarketOpen: num(b.openPriceRaw), regularMarketDayHigh: num(b.highPriceRaw), regularMarketDayLow: num(b.lowPriceRaw),
    regularMarketVolume: num(b.accumulatedTradingVolumeRaw),
    marketCap: num(b.marketValueFullRaw), sharesOutstanding: b.countOfListedStock || null,
    trailingPE: num(t.per), epsTrailingTwelveMonths: num(t.eps), priceToBook: num(t.pbr), bookValue: num(t.bps),
    dividendYield: dy, trailingAnnualDividendYield: dy != null ? dy / 100 : null,
    fiftyTwoWeekHigh: num(t.highPriceOf52Weeks), fiftyTwoWeekLow: num(t.lowPriceOf52Weeks),
    source: 'naver',
  };
}

async function usDetail(ticker) {
  const info = await usLookup(ticker).catch(() => null);
  if (!info) return null;
  const r = info.reuters;
  const [b, ig] = await Promise.all([
    cached(`nv:usb:${r}`, 5, () => get(`https://api.stock.naver.com/stock/${r}/basic`)).catch(() => null),
    cached(`nv:usi:${r}`, 600, () => get(`https://api.stock.naver.com/stock/${r}/integration`)).catch(() => null),
  ]);
  return {
    nameKo: info.nameKo,
    industryKo: b?.industryCodeType?.industryGroupKor || null,
    overviewKo: ig?.corporateOverview || ig?.summaries?.summary || null,
    consensus: ig?.consensusInfo ? { targetMean: num(ig.consensusInfo.priceTargetMean), targetHigh: num(ig.consensusInfo.priceTargetHigh), targetLow: num(ig.consensusInfo.priceTargetLow), recommMean: num(ig.consensusInfo.recommMean), date: ig.consensusInfo.createDate } : null,
    over: normOver(b?.overMarketPriceInfo),
    times: b?.marketOperatingTimeInfo || null,
  };
}

/** 미국 장 운영시간 (데이장 포함, 서머타임·휴장 반영) */
async function usMarketTimes() {
  return cached('nv:ustimes', 60, async () => (await get('https://api.stock.naver.com/stock/AAPL.O/basic')).marketOperatingTimeInfo);
}

async function profile(code) {
  const ig = await integration(code);
  const ti = Object.fromEntries((ig.totalInfos || []).map((x) => [x.code, x.value]));
  return {
    totalInfos: ti,
    description: ig.description,
    consensus: ig.consensusInfo ? { targetMean: num(ig.consensusInfo.priceTargetMean), recommMean: num(ig.consensusInfo.recommMean), date: ig.consensusInfo.createDate } : null,
    dealTrend: (ig.dealTrendInfos || []).map((d) => ({
      date: d.bizdate, foreign: num(d.foreignerPureBuyQuant), organ: num(d.organPureBuyQuant), individual: num(d.individualPureBuyQuant),
      foreignHold: d.foreignerHoldRatio, close: num(d.closePrice), volume: num(d.accumulatedTradingVolume),
    })),
    industryCode: ig.industryCode,
    peers: (ig.industryCompareInfo || []).map((p) => ({ code: p.itemCode, name: p.stockName, price: p.closePrice, change: p.fluctuationsRatio, marketCap: p.marketValue })),
    researches: (ig.researches || []).slice(0, 10).map((r) => ({ title: r.tit, broker: r.bnm, date: r.wdt, id: r.id })),
  };
}

async function financials(code, period = 'annual') {
  return cached(`nv:fin:${code}:${period}`, 1800, async () => {
    const j = await get(`${BASE}/${code}/finance/${period === 'quarterly' ? 'quarter' : 'annual'}`);
    const fi = j.financeInfo;
    const cols = fi.trTitleList.map((t) => ({ key: t.key, title: t.title + (t.isConsensus === 'Y' ? '(E)' : '') }));
    const rows = fi.rowList.map((r) => ({ key: r.title, label: r.title, values: cols.map((c) => num(r.columns[c.key]?.value)) }));
    return { period, columns: cols.map((c) => c.title), rows, unit: '억원 (주당지표: 원, 비율: %)' };
  });
}

async function disclosures(code) {
  return cached(`nv:disc:${code}`, 60, async () => {
    const list = await get(`${BASE}/${code}/disclosure?page=1&pageSize=30`);
    return list.map((d) => ({
      id: String(d.disclosureId), title: d.title, date: d.datetime, source: d.author,
      url: `https://m.stock.naver.com/domestic/stock/${code}/disclosure/${d.disclosureId}`,
    }));
  });
}

async function news(code) {
  return cached(`nv:news:${code}`, 120, async () => {
    const j = await get(`https://m.stock.naver.com/api/news/stock/${code}?pageSize=15&page=1`);
    return j.flatMap((g) => g.items || []).map((n) => ({
      title: n.title, source: n.officeName, date: n.datetime,
      url: `https://n.news.naver.com/mnews/article/${n.officeId}/${n.articleId}`,
    }));
  });
}

module.exports = { investorTrend, quote, profile, financials, disclosures, news, num, usLookup, usNameKoCached, usDetail, usMarketTimes, usQuote, parseKoMoney };
