// JINstock 로컬 서버 — http://localhost:3000
// .env 파일(키=값)이 있으면 환경변수로 읽음 (API 키는 코드에 쓰지 않음. .env 는 GitHub에 안 올라감)
try {
  for (const line of require('fs').readFileSync(require('path').join(__dirname, '..', '.env'), 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && m[2] && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
} catch {}
const http = require('http');
const crypto = require('crypto');
const zlib = require('zlib');
const fs = require('fs');
const path = require('path');

const symbols = require('./symbols');
const themes = require('./themes');
const yahoo = require('./sources/yahoo');
const naver = require('./sources/naver');
const sec = require('./sources/sec');
const finra = require('./sources/finra');
const valuation = require('./valuation');
const sentiment = require('./sentiment');
const macro = require('./macro');
const { get, cached } = require('./net');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC = path.join(__dirname, '..', 'public');
const LIB = path.join(__dirname, '..', 'node_modules', 'lightweight-charts', 'dist', 'lightweight-charts.standalone.production.js');

const INDICES = [
  { symbol: '^KS11', name: '코스피' }, { symbol: '^KQ11', name: '코스닥' },
  { symbol: '^GSPC', name: 'S&P 500' }, { symbol: '^IXIC', name: '나스닥' }, { symbol: '^DJI', name: '다우' },
  { symbol: '^SOX', name: '필라델피아 반도체' }, { symbol: '^RUT', name: '러셀2000' }, { symbol: '^VIX', name: 'VIX' },
  { symbol: 'NQ=F', name: '나스닥 선물' }, { symbol: 'ES=F', name: 'S&P 선물' },
  { symbol: 'KRW=X', name: '원/달러' }, { symbol: '^TNX', name: '미 10년물' }, { symbol: 'CL=F', name: 'WTI' },
  { symbol: 'GC=F', name: '금' }, { symbol: 'BTC-USD', name: '비트코인' },
];

const raw = (v) => (v && typeof v === 'object' && 'raw' in v ? v.raw : v);
const isKR = (sym) => /\.(KS|KQ)$/.test(sym);
const codeOf = (sym) => sym.replace(/\.(KS|KQ)$/, '');

// ---------------- 시장 세션 ----------------
const SECTOR_KO = {
  Technology: '기술', 'Communication Services': '커뮤니케이션 서비스', 'Consumer Cyclical': '경기소비재', 'Consumer Defensive': '필수소비재',
  Healthcare: '헬스케어', 'Financial Services': '금융', Industrials: '산업재', Energy: '에너지', Utilities: '유틸리티',
  'Real Estate': '부동산', 'Basic Materials': '소재',
};

async function sessionInfo() {
  const base = sessionInfoLocal();
  // 미국은 네이버의 장 운영시간(서머타임·휴장 반영)을 우선 사용
  try {
    const t = await naver.usMarketTimes();
    const now = Date.now();
    const inside = (a, b) => t[a] && t[b] && now >= Date.parse(t[a]) && now < Date.parse(t[b]);
    let us = null;
    if (inside('overnightOpeningTime', 'overnightClosingTime')) us = 'day';
    else if (inside('preMarketOpeningTime', 'preMarketClosingTime')) us = 'pre';
    else if (inside('regularMarketOpeningTime', 'regularMarketClosingTime')) us = 'regular';
    else if (inside('afterMarketOpeningTime', 'afterMarketClosingTime')) us = 'post';
    if (us) base.us = us;
    base.usTimes = t;
  } catch {}
  return base;
}

function sessionInfoLocal() {
  const now = new Date();
  const part = (tz) => {
    const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
    const g = (t) => f.find((x) => x.type === t).value;
    return { wd: g('weekday'), min: Number(g('hour')) * 60 + Number(g('minute')) };
  };
  const ny = part('America/New_York');
  const kr = part('Asia/Seoul');
  const weekdayNY = !['Sat', 'Sun'].includes(ny.wd);
  let us = 'closed';
  if (weekdayNY) {
    if (ny.min >= 240 && ny.min < 570) us = 'pre';
    else if (ny.min >= 570 && ny.min < 960) us = 'regular';
    else if (ny.min >= 960 && ny.min < 1200) us = 'post';
  }
  // 데이장(오버나잇/주간거래): 일~목 21:00 ET → 다음날 04:00 ET (네이버 운영시간 기준)
  const overnight = (ny.min >= 1260 && ['Sun', 'Mon', 'Tue', 'Wed', 'Thu'].includes(ny.wd)) || (ny.min < 240 && ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].includes(ny.wd));
  if (overnight) us = 'day';
  let krs = 'closed';
  if (!['Sat', 'Sun'].includes(kr.wd)) {
    if (kr.min >= 480 && kr.min < 530) krs = 'nxt-pre';
    else if (kr.min >= 540 && kr.min < 930) krs = 'regular';
    else if (kr.min >= 930 && kr.min < 1200) krs = 'nxt-after';
  }
  return { us, kr: krs, serverTime: now.toISOString() };
}

// ---------------- 시세 ----------------
// Yahoo 시세(crumb 필요)가 막히면(클라우드 IP 429 등) 종목별로 대체:
//   한국 종목 → 네이버, 미국 종목 → 네이버 해외주식(없으면 Yahoo 차트), 지수·환율·선물 → Yahoo 차트 meta
async function fallbackQuote(sym) {
  const isIdx = /^\^|=/.test(sym);
  try {
    if (isKR(sym) && !isIdx) {
      const q = await naver.quote(codeOf(sym), sym);
      if (q && q.marketCap == null && q.marketCapText) q.marketCap = naver.parseKoMoney(q.marketCapText);
      return q;
    }
    if (!isIdx) {
      const q = await naver.usQuote(sym).catch(() => null);
      if (q?.regularMarketPrice != null) return q;
    }
  } catch {}
  return yahoo.chartQuote(sym).catch(() => null);
}
async function quotesSafe(list) {
  try {
    const qs = await yahoo.quotes(list);
    if (qs.length) return qs;
  } catch {}
  const out = await Promise.all(list.map((s) => fallbackQuote(s)));
  return out.filter(Boolean);
}

async function quoteOne(sym) {
  if (isKR(sym)) {
    try {
      return await naver.quote(codeOf(sym), sym);
    } catch {}
  }
  const [q] = await quotesSafe([sym]);
  return q || null;
}

async function quoteMany(list) {
  const qs = await quotesSafe(list).catch(() => []);
  const m = new Map(qs.map((q) => [q.symbol, q]));
  const infos = await Promise.all(list.map((s) => symbols.lookup(s).catch(() => null)));
  // 이름은 종목목록 우선, 미국 종목은 한글명(nameKo)도 함께
  return list.map((s, i) => ({
    ...(m.get(s) || { symbol: s }),
    name: infos[i]?.market !== 'INDEX' ? infos[i]?.name : undefined,
    nameKo: infos[i]?.country === 'US' && infos[i]?.market !== 'INDEX' ? naver.usNameKoCached(s) : undefined,
  }));
}

// ---------------- 기업 정보 ----------------
async function profile(sym) {
  const info = await symbols.lookup(sym);
  if (isKR(sym)) {
    const [p, f] = await Promise.all([naver.profile(codeOf(sym)).catch(() => ({})), naver.financials(codeOf(sym), 'annual').catch(() => null)]);
    return { ...info, ...p, keyStats: krKeyStats(p.totalInfos || {}, f) };
  }
  const [s, nv] = await Promise.all([yahoo.summary(sym).catch(() => ({})), naver.usDetail(sym).catch(() => null)]);
  const out = usProfile(info, s, nv);
  await fillUsStats(sym, out);
  return out;
}

/** 한국 핵심 지표: 네이버 종합정보(시세 기준) + FnGuide 최근 결산 연도 */
function krKeyStats(ti, f) {
  const out = [];
  const add = (k, v) => v != null && v !== '' && v !== 'N/A' && out.push([k, String(v)]);
  add('시가총액', ti.marketValue && ti.marketValue + '원');
  add('PER', ti.per); add('추정 PER (컨센서스)', ti.cnsPer); add('PBR', ti.pbr);
  add('EPS (주당순이익)', ti.eps); add('추정 EPS', ti.cnsEps); add('BPS (주당순자산)', ti.bps);
  add('배당수익률', ti.dividendYieldRatio); add('주당배당금', ti.dividend);
  add('외국인 보유율', ti.foreignRate);
  add('52주 최고', ti.highPriceOf52Weeks && ti.highPriceOf52Weeks + '원'); add('52주 최저', ti.lowPriceOf52Weeks && ti.lowPriceOf52Weeks + '원');
  if (f?.rows?.length) {
    // 추정치(E)가 아닌 가장 최근 결산 연도
    let ci = -1;
    f.columns.forEach((c, i) => { if (!/E/.test(c)) ci = i; });
    if (ci >= 0) {
      const row = (k) => f.rows.find((x) => x.key === k)?.values?.[ci];
      const p = (v) => (v == null || !isFinite(v) ? null : (+v).toFixed(2) + '%');
      const yr = f.columns[ci].replace(/\.$/, '');
      add(`ROE (${yr})`, p(row('ROE'))); add(`영업이익률 (${yr})`, p(row('영업이익률'))); add(`순이익률 (${yr})`, p(row('순이익률')));
      add(`부채비율 (${yr})`, p(row('부채비율'))); add(`당좌비율 (${yr})`, p(row('당좌비율'))); add(`유보율 (${yr})`, p(row('유보율')));
      const rev = f.rows.find((x) => x.key === '매출액')?.values, ni = f.rows.find((x) => x.key === '당기순이익')?.values;
      if (ci > 0 && rev?.[ci] && rev[ci - 1] > 0) add(`매출성장률 (${yr})`, p((rev[ci] / rev[ci - 1] - 1) * 100));
      if (ci > 0 && ni?.[ci] != null && ni[ci - 1] > 0) add(`순이익성장률 (${yr})`, p((ni[ci] / ni[ci - 1] - 1) * 100));
    }
  }
  return out;
}

/** Yahoo 상세(quoteSummary)가 막히면(클라우드) 네이버 시세 지표 + SEC 공시 재무(최근 회계연도)로 빈칸 채움 */
async function fillUsStats(sym, out) {
  const st = out.stats;
  const keys = ['marketCap', 'trailingPE', 'pbr', 'roe', 'grossMargin', 'revenueGrowth', 'currentRatio'];
  if (keys.every((k) => st[k] != null)) return;
  const [nq, sf, beta] = await Promise.all([naver.usQuote(sym).catch(() => null), sec.facts(sym).catch(() => null), st.beta == null ? betaFromChart(sym).catch(() => null) : null]);
  const filled = new Set();
  const set = (k, v) => { if (st[k] == null && v != null && isFinite(v)) { st[k] = v; filled.add(k); } };
  if (nq) {
    set('marketCap', nq.marketCap); set('trailingPE', nq.trailingPE); set('pbr', nq.priceToBook);
    set('dividendYield', nq.trailingAnnualDividendYield); set('sharesOutstanding', nq.sharesOutstanding);
  }
  set('beta', beta);
  const a = sf?.annual;
  let fy = null;
  if (a) {
    const last = (m, i = 1) => { const ks = Object.keys(m || {}).sort(); return ks.length >= i ? [m[ks[ks.length - i]], ks[ks.length - i]] : [null, null]; };
    const [rev, end] = last(a.TotalRevenue), [rev0] = last(a.TotalRevenue, 2);
    const [ni] = last(a.NetIncome), [ni0] = last(a.NetIncome, 2);
    const [gp] = last(a.GrossProfit), [oi] = last(a.OperatingIncome);
    const [eq] = last(a.StockholdersEquity), [as] = last(a.TotalAssets), [li] = last(a.TotalLiabilitiesNetMinorityInterest);
    const [ca] = last(a.CurrentAssets), [cl] = last(a.CurrentLiabilities);
    const div = (x, y) => (x != null && y ? x / y : null);
    fy = end;
    set('roe', eq > 0 ? div(ni, eq) : null); set('roa', div(ni, as));
    set('grossMargin', div(gp, rev)); set('operatingMargin', div(oi, rev)); set('profitMargin', div(ni, rev));
    set('revenueGrowth', rev0 > 0 ? div(rev, rev0) - 1 : null); set('earningsGrowth', ni0 > 0 ? div(ni, ni0) - 1 : null);
    set('debtToEquity', eq > 0 ? div(li, eq) * 100 : null); set('currentRatio', div(ca, cl));
    set('psr', st.marketCap && rev > 0 ? st.marketCap / rev : null);
  }
  if (filled.size) out.statsNote = `Yahoo 상세 지표가 막혀 일부를 대체 계산: 시총·PER·PBR·배당 = 네이버 증권${fy ? ` · 수익성·성장·재무비율 = SEC 공시 재무(회계연도 ${fy} 결산, 부채비율은 총부채÷자본)` : ''}${filled.has('beta') ? ' · 베타 = 최근 1년 일간 수익률을 S&P500과 비교해 직접 계산' : ''}. 비어 있는 항목은 무료 대체 소스가 없음`;
  out.statsFilled = [...filled];
  // 애널리스트 컨센서스도 비었으면 네이버 값 사용
  const c = out.consensus;
  const nc = (await naver.usDetail(sym).catch(() => null))?.consensus;
  if (nc && c.targetMean == null) Object.assign(c, { targetMean: nc.targetMean, targetHigh: nc.targetHigh, targetLow: nc.targetLow, recommMean: nc.recommMean, source: `네이버 증권 (${nc.date})` });
}

/** 베타: 최근 1년 일간 수익률의 S&P500 대비 기울기 (Yahoo 차트는 클라우드에서도 됨) */
async function betaFromChart(sym) {
  const [a, m] = await Promise.all([yahoo.chart(sym, '1d', '1y'), yahoo.chart('^GSPC', '1d', '1y')]);
  const mm = new Map(m.candles.map((c) => [String(c.time), c.close]));
  const pairs = [];
  let pa = null, pm = null;
  for (const c of a.candles) {
    const x = mm.get(String(c.time));
    if (x == null || c.close == null) continue;
    if (pa != null) pairs.push([c.close / pa - 1, x / pm - 1]);
    pa = c.close; pm = x;
  }
  if (pairs.length < 100) return null;
  const mx = pairs.reduce((s, p) => s + p[1], 0) / pairs.length, my = pairs.reduce((s, p) => s + p[0], 0) / pairs.length;
  let cov = 0, vr = 0;
  for (const [y, x] of pairs) { cov += (x - mx) * (y - my); vr += (x - mx) ** 2; }
  return vr ? cov / vr : null;
}

function usProfile(info, s, nv) {
  const ap = s.assetProfile || {};
  const fd = s.financialData || {};
  const ks = s.defaultKeyStatistics || {};
  const sd = s.summaryDetail || {};
  const rt = s.recommendationTrend?.trend?.[0];
  return {
    ...info,
    sector: ap.sector, sectorKo: SECTOR_KO[ap.sector], industry: ap.industry, industryKo: nv?.industryKo, nameKo: nv?.nameKo,
    description: ap.longBusinessSummary, descriptionKo: nv?.overviewKo, website: ap.website, employees: ap.fullTimeEmployees,
    country_hq: ap.country,
    stats: {
      marketCap: raw(sd.marketCap), beta: raw(sd.beta), trailingPE: raw(sd.trailingPE), forwardPE: raw(sd.forwardPE),
      pbr: raw(ks.priceToBook), psr: raw(sd.priceToSalesTrailing12Months), pegRatio: raw(ks.pegRatio), evToEbitda: raw(ks.enterpriseToEbitda),
      roe: raw(fd.returnOnEquity), roa: raw(fd.returnOnAssets), grossMargin: raw(fd.grossMargins), operatingMargin: raw(fd.operatingMargins), profitMargin: raw(fd.profitMargins),
      revenueGrowth: raw(fd.revenueGrowth), earningsGrowth: raw(fd.earningsGrowth), debtToEquity: raw(fd.debtToEquity), currentRatio: raw(fd.currentRatio),
      dividendYield: raw(sd.dividendYield), payoutRatio: raw(sd.payoutRatio), sharesOutstanding: raw(ks.sharesOutstanding), floatShares: raw(ks.floatShares),
      heldByInsiders: raw(ks.heldPercentInsiders), heldByInstitutions: raw(ks.heldPercentInstitutions),
    },
    consensus: {
      targetMean: raw(fd.targetMeanPrice), targetHigh: raw(fd.targetHighPrice), targetLow: raw(fd.targetLowPrice),
      analysts: raw(fd.numberOfAnalystOpinions), recommendation: fd.recommendationKey,
      trend: rt ? { strongBuy: rt.strongBuy, buy: rt.buy, hold: rt.hold, sell: rt.sell, strongSell: rt.strongSell } : null,
    },
    earningsDate: (s.calendarEvents?.earnings?.earningsDate || []).map((d) => d.fmt),
  };
}

// ---------------- 재무 ----------------
async function financials(sym, period) {
  if (isKR(sym)) return naver.financials(codeOf(sym), period);
  const [yf, sf] = await Promise.all([yahoo.financials(sym, period).catch(() => null), sec.facts(sym).catch(() => null)]);
  const f = sf?.[period === 'quarterly' ? 'quarterly' : 'annual'];
  if (!yf) throw new Error('재무 데이터 없음');
  if (f) {
    // Yahoo 에 기간 컬럼이 없으면 SEC 기간으로 구성
    if (!yf.columns.length) {
      const ends = Object.keys(f.NetIncome || f.TotalRevenue || {}).sort().slice(period === 'quarterly' ? -8 : -6);
      yf.columns = ends;
      for (const r of yf.rows) r.values = ends.map(() => null);
    }
    const near = (m, d) => {
      if (!m) return null;
      if (m[d] != null) return m[d];
      // 결산일이 며칠 차이나는 경우(52/53주 회계연도) 허용
      const t = new Date(d).getTime();
      const k = Object.keys(m).find((x) => Math.abs(new Date(x).getTime() - t) < 8 * 86400000);
      return k ? m[k] : null;
    };
    for (const r of yf.rows) {
      if (!f[r.key]) continue;
      r.values = r.values.map((v, i) => v ?? near(f[r.key], yf.columns[i]));
    }
  }
  return yf;
}

// ---------------- 공시/뉴스 ----------------
async function filings(sym) {
  if (isKR(sym)) {
    const [d, n] = await Promise.all([naver.disclosures(codeOf(sym)).catch(() => []), naver.news(codeOf(sym)).catch(() => [])]);
    return { filings: d, news: n, source: 'KRX/DART (네이버 증권 경유)' };
  }
  return { filings: await sec.filings(sym).catch(() => []), news: [], source: 'SEC EDGAR' };
}

// ---------------- 적정주가 ----------------
// 버핏 지수(시가총액 ÷ GDP): 세계은행 최신 연도 값 × (현재 지수 ÷ 그해 연말 지수) 로 현재값 추정
const BUFFETT_INDEX = { US: ['^W5000', '윌셔5000'], KR: ['^KS11', '코스피'] };
async function buffettIndicator(country) {
  const wb = await cached('wb:mcap', 86400, () =>
    get('https://api.worldbank.org/v2/country/US;KR/indicator/CM.MKT.LCAP.GD.ZS?format=json&mrv=8')
  );
  const iso = country === 'US' ? 'USA' : 'KOR';
  const row = (wb[1] || []).filter((x) => x.countryiso3code === iso && x.value != null).sort((a, b) => b.date.localeCompare(a.date))[0];
  if (!row) return { value: null, note: '세계은행 데이터 없음' };
  const [idx, idxName] = BUFFETT_INDEX[country];
  const ch = await yahoo.chart(idx, '1mo', '10y');
  const inYear = ch.candles.filter((c) => c.time.startsWith(row.date));
  const base = inYear[inYear.length - 1]?.close;
  const now = ch.candles[ch.candles.length - 1]?.close;
  if (!base || !now) return { value: null, note: '지수 데이터 없음' };
  const v = (row.value * now) / base;
  const grade = v < 75 ? '저평가' : v < 90 ? '적정' : v < 115 ? '약간 고평가' : v < 140 ? '고평가' : '매우 고평가';
  return {
    value: v, grade, baseYear: row.date, baseValue: row.value,
    formula: `${row.date}년 ${row.value.toFixed(0)}%(세계은행) × ${idxName} ${now.toFixed(0)} ÷ ${row.date}년말 ${base.toFixed(0)}`,
  };
}

async function valuationFor(sym, extra) {
  const country = isKR(sym) ? 'KR' : 'US';
  const p = valuation.paramsFor(country, sym, extra);
  const [yfin, summ, tnx, buffett] = await Promise.all([
    country === 'US' ? financials(sym, 'annual').catch(() => null) : yahoo.financials(sym, 'annual').catch(() => null),
    yahoo.summary(sym).catch(() => ({})),
    quotesSafe(['^TNX']).catch(() => []),
    buffettIndicator(country).catch((e) => ({ value: null, note: e.message })),
  ]);
  const fd = summ.financialData || {};
  const ks = summ.defaultKeyStatistics || {};
  const sd = summ.summaryDetail || {};
  const cols = yfin?.columns || [];
  const Y = (k) => yfin?.rows.find((r) => r.key === k)?.values || [];
  const last = (k) => { const v = Y(k); for (let i = v.length - 1; i >= 0; i--) if (v[i] != null) return v[i]; return null; };
  const inp = {};
  let naverYear = {}; // 연도 → {eps,bps,roe,dps} (한국: 지배주주 기준 지표 우선)

  if (country === 'KR') {
    const code = codeOf(sym);
    const [q, ig, nf, yq] = await Promise.all([
      naver.quote(code, sym), naver.profile(code).catch(() => ({})), naver.financials(code, 'annual').catch(() => null),
      quotesSafe([sym]).catch(() => []),
    ]);
    Object.assign(inp, {
      price: q.regularMarketPrice, epsTTM: q.epsTrailingTwelveMonths, epsForward: q.epsForward, bps: q.bookValue,
      dps: q.dividend, targetMean: ig.consensus?.targetMean, shares: yq[0]?.sharesOutstanding,
    });
    if (nf) {
      const row = (k) => nf.rows.find((r) => r.key === k)?.values || [];
      const [roe, eps, bps, dps, rev] = [row('ROE'), row('EPS'), row('BPS'), row('주당배당금'), row('매출액')];
      const idxE = nf.columns.findIndex((c) => c.includes('(E)'));
      const actual = nf.columns.map((c, i) => (!c.includes('(E)') ? i : -1)).filter((i) => i >= 0);
      const lastA = actual.filter((i) => roe[i] != null).pop();
      const pick = idxE >= 0 && roe[idxE] != null ? idxE : lastA;
      if (pick != null) inp.roe = roe[pick] / 100;
      inp.roeBasis = pick === idxE ? '컨센서스 예상' : '최근 실적';
      // 성장률 추정: 컨센서스 EPS ÷ 최근 실적 EPS − 1
      const lastEps = actual.map((i) => eps[i]).filter((v) => v != null).pop();
      if (idxE >= 0 && eps[idxE] > 0 && lastEps > 0) inp.growthEstimate = eps[idxE] / lastEps - 1;
      const lastRev = actual.map((i) => rev[i]).filter((v) => v != null).pop();
      if (lastRev && inp.shares) inp.revenuePerShareNaver = (lastRev * 1e8) / inp.shares;
      nf.columns.forEach((c, i) => {
        const m = c.match(/(\d{4})\.(\d{2})/);
        if (m && !c.includes('(E)')) naverYear[m[1]] = { epsTTM: eps[i], bps: bps[i], roe: roe[i] != null ? roe[i] / 100 : null, dps: dps[i], month: m[2] };
      });
    }
  } else {
    const q = await quoteOne(sym);
    const trend = summ.earningsTrend?.trend || [];
    const g5 = raw(trend.find((t) => t.period === '+5y')?.growth);
    const g1 = raw(trend.find((t) => t.period === '+1y')?.growth);
    Object.assign(inp, {
      price: q?.regularMarketPrice ?? raw(fd.currentPrice), epsTTM: raw(ks.trailingEps) ?? q?.epsTrailingTwelveMonths, epsForward: raw(ks.forwardEps) ?? q?.epsForward,
      bps: raw(ks.bookValue) ?? q?.bookValue, roe: raw(fd.returnOnEquity), roeBasis: 'TTM',
      growthEstimate: g5 ?? g1 ?? raw(fd.earningsGrowth) ?? null,
      targetMean: raw(fd.targetMeanPrice), targetLow: raw(fd.targetLowPrice), targetHigh: raw(fd.targetHighPrice), analystCount: raw(fd.numberOfAnalystOpinions),
      dps: raw(sd.dividendRate) ?? raw(sd.trailingAnnualDividendRate) ?? null,
      shares: raw(ks.sharesOutstanding) || q?.sharesOutstanding,
    });
    const tn = tnx[0]?.regularMarketPrice;
    if (tn) inp.bondYield = tn / 100;
  }

  // 공통: 현재 시점 재무 (Yahoo quoteSummary 우선, 없으면 최근 결산)
  const sh = inp.shares || last('DilutedAverageShares');
  inp.shares = sh;
  const perSh = (v) => (v != null && sh ? v / sh : null);
  inp.marketCap = raw(sd.marketCap) || (inp.price && sh ? inp.price * sh : null);
  inp.fcfPerShare = perSh(raw(fd.freeCashflow) ?? last('FreeCashFlow'));
  inp.revenuePerShare = perSh(raw(fd.totalRevenue) ?? last('TotalRevenue')) ?? inp.revenuePerShareNaver ?? null;
  delete inp.revenuePerShareNaver;
  inp.ebitda = raw(fd.ebitda) ?? last('EBITDA');
  const debt = raw(fd.totalDebt) ?? last('TotalDebt');
  const cash = raw(fd.totalCash) ?? last('CashAndCashEquivalents');
  inp.netDebt = debt != null || cash != null ? (debt || 0) - (cash || 0) : null;
  inp.niPerShare = inp.epsTTM ?? perSh(last('NetIncome'));
  inp.daPerShare = perSh(last('DepreciationAndAmortization'));
  inp.capexPerShare = perSh(last('CapitalExpenditure'));
  inp.currentAssets = last('CurrentAssets');
  inp.totalLiabilities = last('TotalLiabilitiesNetMinorityInterest');
  inp.ebit = last('EBIT') ?? last('OperatingIncome');
  inp.investedCapital = last('InvestedCapital');

  // 연도별 포인트 (밴드 차트용)
  const hist = [];
  const at = (k, i) => Y(k)[i] ?? null;
  cols.forEach((d, i) => {
    const s = at('DilutedAverageShares', i) || sh;
    const ps = (v) => (v != null && s ? v / s : null);
    const ni = at('NetIncome', i);
    const eq = at('StockholdersEquity', i);
    const debtI = at('TotalDebt', i);
    const cashI = at('CashAndCashEquivalents', i);
    const pt = {
      date: d, shares: s,
      epsTTM: at('DilutedEPS', i) ?? ps(ni), bps: ps(eq), roe: ni != null && eq ? ni / eq : null,
      fcfPerShare: ps(at('FreeCashFlow', i)), revenuePerShare: ps(at('TotalRevenue', i)), ebitda: at('EBITDA', i),
      netDebt: debtI != null || cashI != null ? (debtI || 0) - (cashI || 0) : null,
      niPerShare: ps(ni), daPerShare: ps(at('DepreciationAndAmortization', i)), capexPerShare: ps(at('CapitalExpenditure', i)),
      currentAssets: at('CurrentAssets', i), totalLiabilities: at('TotalLiabilitiesNetMinorityInterest', i),
      dps: at('CashDividendsPaid', i) != null ? ps(Math.abs(at('CashDividendsPaid', i))) : null,
      growthEstimate: inp.growthEstimate, bondYield: inp.bondYield,
    };
    const nv = naverYear[d.slice(0, 4)];
    if (nv) {
      for (const k of ['epsTTM', 'bps', 'roe', 'dps']) if (nv[k] != null) pt[k] = nv[k];
      pt.niPerShare = nv.epsTTM ?? pt.niPerShare;
      delete naverYear[d.slice(0, 4)];
    }
    hist.push(pt);
  });
  // Yahoo 에 없는 연도는 네이버 지표만으로
  for (const [y, nv] of Object.entries(naverYear)) hist.push({ date: `${y}-${nv.month}-28`, ...nv, niPerShare: nv.epsTTM, growthEstimate: inp.growthEstimate });
  hist.sort((a, b) => a.date.localeCompare(b.date));

  const result = valuation.compute(inp, p);
  const today = new Date().toISOString().slice(0, 10);
  return {
    symbol: sym, country, inputs: inp, params: p, ...result,
    history: valuation.history(hist, p, result, today),
    market: {
      buffett,
      cape: { value: null, note: '실러 CAPE 데이터(엑셀 파일)를 읽으려면 xlsx 패키지 설치 허가가 필요합니다.' },
    },
  };
}

// ---------------- 옵션 ----------------
async function optionsFor(sym, date) {
  if (isKR(sym)) return { unsupported: '한국 개별주식 옵션은 거래가 거의 없어 제공하지 않습니다 (코스피200 옵션은 추후 KIS API로 연동 예정).' };
  const r = await yahoo.options(sym, date);
  if (!r) return { expirations: [], calls: [], puts: [] };
  const o = r.options?.[0] || { calls: [], puts: [] };
  const pick = (c) => ({
    strike: c.strike, last: c.lastPrice, bid: c.bid, ask: c.ask, change: c.change, changePercent: c.percentChange,
    volume: c.volume || 0, openInterest: c.openInterest || 0, iv: c.impliedVolatility, itm: c.inTheMoney, contract: c.contractSymbol,
  });
  const calls = o.calls.map(pick);
  const puts = o.puts.map(pick);
  const sum = (a, k) => a.reduce((s, x) => s + (x[k] || 0), 0);
  // Max Pain: 만기 시 옵션 매수자 총 손실이 최대(=매도자 지급액 최소)인 행사가
  const strikes = [...new Set([...calls, ...puts].map((x) => x.strike))].sort((a, b) => a - b);
  let maxPain = null;
  let best = Infinity;
  for (const k of strikes) {
    const pay = calls.reduce((s, c) => s + Math.max(0, k - c.strike) * c.openInterest, 0) + puts.reduce((s, p) => s + Math.max(0, p.strike - k) * p.openInterest, 0);
    if (pay < best) { best = pay; maxPain = k; }
  }
  return {
    source: r.source || 'yahoo',
    underlying: r.quote?.regularMarketPrice, expirations: r.expirationDates, expiration: o.expirationDate,
    calls, puts,
    summary: {
      callVolume: sum(calls, 'volume'), putVolume: sum(puts, 'volume'), callOI: sum(calls, 'openInterest'), putOI: sum(puts, 'openInterest'),
      pcrVolume: sum(calls, 'volume') ? sum(puts, 'volume') / sum(calls, 'volume') : null,
      pcrOI: sum(calls, 'openInterest') ? sum(puts, 'openInterest') / sum(calls, 'openInterest') : null,
      maxPain,
    },
  };
}

// ---------------- 공매도 / 다크풀 ----------------
async function shortFor(sym) {
  if (isKR(sym)) return { unsupported: '한국 공매도 데이터는 KRX 정보데이터시스템 로그인이 필요해 아직 미연동입니다. (KIS API 키 등록 시 연동 예정)', link: `https://data.krx.co.kr/` };
  const [daily, s] = await Promise.all([finra.shortVolume(sym, 30).catch(() => []), yahoo.summary(sym).catch(() => ({}))]);
  const ks = s.defaultKeyStatistics || {};
  let interest = {
    sharesShort: raw(ks.sharesShort), sharesShortPriorMonth: raw(ks.sharesShortPriorMonth), shortPercentOfFloat: raw(ks.shortPercentOfFloat),
    shortRatio: raw(ks.shortRatio), date: ks.dateShortInterest?.fmt,
  };
  if (interest.sharesShort == null) {
    // Yahoo 차단 시 Nasdaq 공매도 잔고. 유통주식 수가 없어 상장주식 수 기준 비율(approx)
    const [nq, q] = await Promise.all([require('./sources/nasdaq').shortInterest(sym).catch(() => null), naver.usQuote(sym).catch(() => null)]);
    if (nq) interest = { ...nq, shortPercentOfFloat: nq.sharesShort && q?.sharesOutstanding ? nq.sharesShort / q.sharesOutstanding : null, approx: true, source: 'nasdaq' };
  }
  return { interest, daily };
}

async function darkpoolFor(sym) {
  if (isKR(sym)) return { unsupported: '한국 시장에는 미국식 다크풀(ATS) 공시 제도가 없습니다. (넥스트레이드 대체거래소 체결은 시세에 포함)' };
  const [weekly, venues, daily, ch] = await Promise.all([
    finra.atsWeekly(sym).catch(() => []), finra.atsByVenue(sym).catch(() => ({ venues: [] })),
    finra.shortVolume(sym, 30).catch(() => []), yahoo.chart(sym, '1d', '3mo').catch(() => null),
  ]);
  const volByDate = new Map((ch?.candles || []).map((c) => [c.time, c.volume]));
  const offExchange = daily.map((d) => ({ date: d.date, offExchange: d.offExchange, total: volByDate.get(d.date) || null, ratio: volByDate.get(d.date) ? d.offExchange / volByDate.get(d.date) : null }));
  // 주간 총 거래량 대비 ATS 비중
  const weeklyOut = weekly.map((w) => {
    const start = new Date(w.week);
    let tot = 0;
    for (let i = 0; i < 7; i++) {
      const k = new Date(start.getTime() + i * 86400000).toISOString().slice(0, 10);
      tot += volByDate.get(k) || 0;
    }
    return { ...w, totalVolume: tot || null, atsRatio: tot ? w.shares / tot : null };
  });
  return { weekly: weeklyOut, venues, offExchange };
}

// ---------------- 홈 표용 옵션·공매도·다크풀 요약 (30분 캐시) ----------------
// tone: bull=매수 우위(빨강) / bear=매도 우위(파랑) / neutral / warn(다크풀 급증: 방향 없음)
const flowCache = new Map();
async function flowFor(sym) {
  const NA = '한국 종목은 미연동 (옵션·공매도는 KRX/KIS 필요, 다크풀 제도 없음)';
  if (!sym || isKR(sym) || sym.startsWith('^')) return { unsupported: NA };
  const hit = flowCache.get(sym);
  if (hit && Date.now() - hit.t < 30 * 60e3) return hit.v;
  const [o, s, d] = await Promise.allSettled([optionsFor(sym), shortFor(sym), darkpoolFor(sym)]);
  const pick = (r, fn) => { try { const v = r.status === 'fulfilled' ? r.value : null; return v && !v.unsupported ? fn(v) : null; } catch { return null; } };
  const op = await (async () => { const v = o.status === 'fulfilled' ? o.value : null; return v && v.calls?.length ? sentiment.options(sym, v).catch(() => null) : null; })();
  const v = {
    options: op ? { tone: op.tone, headline: op.headline, pcr: op.pcrV, pcrOI: op.pcrOI } : null,
    short: pick(s, (x) => { const k = sentiment.short(x); return k.pctFloat == null ? null : { tone: k.tone, headline: k.headline, pct: k.pctFloat, approx: k.approx, dtc: k.dtc }; }),
    darkpool: pick(d, (x) => { const k = sentiment.darkpool(x); return k.atsRatio == null ? null : { tone: k.tone, headline: k.headline, ratio: k.atsRatio, rel: k.rel }; }),
  };
  flowCache.set(sym, { t: Date.now(), v });
  return v;
}

// ---------------- 테마 ----------------
async function themeDetail(id) {
  const t = themes.members(id, await symbols.all());
  if (!t) return null;
  const top = t.members.slice(0, 80);
  const qs = await quoteMany(top.map((m) => m.symbol));
  t.members = top.map((m, i) => ({ ...m, quote: qs[i] }));
  return t;
}

/** 카테고리 목록 화면용: 대표 종목(큐레이션)으로 오늘 평균 등락률·상승/하락 수·많이 오른 종목 (2분 캐시) */
let themeSumCache = null;
async function themeSummary() {
  if (themeSumCache && Date.now() - themeSumCache.t < 120000) return themeSumCache.v;
  const uni = await symbols.all();
  const list = themes.list().map((t) => ({ ...t, members: themes.members(t.id, uni).members.filter((m) => m.curated) }));
  const syms = [...new Set(list.flatMap((t) => t.members.map((m) => m.symbol)))];
  const Q = new Map();
  for (let i = 0; i < syms.length; i += 25) { // 25개씩 나눠 받기 (대체 소스에 한꺼번에 몰리지 않게)
    const chunk = syms.slice(i, i + 25);
    (await quoteMany(chunk)).forEach((q, k) => Q.set(chunk[k], q));
  }
  const avg = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
  const v = list.map((t) => {
    const rows = t.members.map((m) => ({ symbol: m.symbol, country: m.country, name: Q.get(m.symbol)?.nameKo || m.name, ch: Q.get(m.symbol)?.regularMarketChangePercent })).filter((r) => r.ch != null && isFinite(r.ch));
    const by = (c) => rows.filter((r) => r.country === c).map((r) => r.ch);
    return {
      id: t.id, name: t.name, icon: t.icon, desc: t.desc, kr: t.kr, us: t.us,
      avg: avg(rows.map((r) => r.ch)), avgKR: avg(by('KR')), avgUS: avg(by('US')),
      up: rows.filter((r) => r.ch > 0).length, down: rows.filter((r) => r.ch < 0).length,
      top: [...rows].sort((a, b) => b.ch - a.ch).slice(0, 3),
    };
  });
  themeSumCache = { t: Date.now(), v };
  return v;
}

/**
 * 카테고리 순위용: 대표 종목의 일간(1)·주간(5)·월간(21 거래일) 수익률·거래량 변화·수급 (30분 캐시)
 * - 수익률: 기간 시작 종가 대비 (종목 동일 비중 평균)
 * - 거래량 변화: 기간 하루 평균 거래량 ÷ 그 직전 같은 길이(일간·주간은 직전 20일) 하루 평균 − 1
 * - 수급(한국): 외국인+기관 순매수 금액(순매수 주식 × 종가) 합계, 비율 = 순매수 금액 ÷ 거래대금
 * - 수급(미국): 투자자별 매매가 공개되지 않아 "자금 유입 추정" = Σ(오른 날 +거래대금, 내린 날 −거래대금) ÷ 거래대금 (머니플로 방식)
 */
const PERIODS = { d: 1, w: 5, m: 21 };
let themeFlowCache = null, themeFlowPending = null;
async function memberSeries(m) {
  if (m.country === 'KR') {
    const rows = await naver.investorTrend(m.code, 50);
    return rows.map((r) => ({ close: r.close, volume: r.volume || 0, net: r.foreign != null && r.organ != null ? (r.foreign + r.organ) * r.close : null }));
  }
  const c = (await yahoo.chart(m.symbol, '1d', '3mo')).candles.filter((x) => x.close != null);
  return c.map((x, i) => ({ close: x.close, volume: x.volume || 0, net: i ? Math.sign(x.close - c[i - 1].close) * x.close * (x.volume || 0) : 0 }));
}
function periodStats(s, P) {
  const n = s.length;
  if (n < P + 2) return null;
  const cur = s.slice(n - P), base = s[n - P - 1];
  const prevLen = P >= 21 ? P : 20;
  const prev = s.slice(Math.max(0, n - P - prevLen), n - P);
  const avgV = (a) => a.reduce((t, x) => t + x.volume, 0) / (a.length || 1);
  const tv = cur.reduce((t, x) => t + x.close * x.volume, 0);
  const netOk = cur.every((x) => x.net != null);
  const net = netOk ? cur.reduce((t, x) => t + x.net, 0) : null;
  return {
    ret: (cur[cur.length - 1].close / base.close - 1) * 100,
    vol: prev.length >= 5 && avgV(prev) > 0 ? (avgV(cur) / avgV(prev) - 1) * 100 : null,
    flow: net != null && tv > 0 ? (net / tv) * 100 : null,
    net, tv,
  };
}
async function themeFlows() {
  if (themeFlowCache && Date.now() - themeFlowCache.t < 30 * 60e3) return themeFlowCache.v;
  if (themeFlowPending) return themeFlowPending;
  themeFlowPending = (async () => {
    const uni = await symbols.all();
    const list = themes.list().map((t) => ({ ...t, members: themes.members(t.id, uni).members.filter((m) => m.curated) }));
    const all = [...new Map(list.flatMap((t) => t.members).map((m) => [m.symbol, m])).values()];
    const S = new Map();
    for (let i = 0; i < all.length; i += 12) { // 12개씩 (데이터 사이트에 한꺼번에 몰리지 않게)
      await Promise.all(all.slice(i, i + 12).map(async (m) => { try { S.set(m.symbol, await memberSeries(m)); } catch {} }));
    }
    const avg = (a) => { const b = a.filter((x) => x != null && isFinite(x)); return b.length ? b.reduce((s, x) => s + x, 0) / b.length : null; };
    const v = list.map((t) => {
      const out = { id: t.id, name: t.name, icon: t.icon };
      for (const [k, P] of Object.entries(PERIODS)) {
        const st = t.members.map((m) => ({ c: m.country, s: S.get(m.symbol) && periodStats(S.get(m.symbol), P) })).filter((x) => x.s);
        const pick = (c) => st.filter((x) => !c || x.c === c).map((x) => x.s);
        const agg = (arr) => ({
          ret: avg(arr.map((x) => x.ret)), vol: avg(arr.map((x) => x.vol)),
          // 수급 비율은 종목별 비율의 평균이 아니라 합계 기준 (큰 종목 비중 반영)
          flow: (() => { const a = arr.filter((x) => x.flow != null); const tv = a.reduce((s, x) => s + x.tv, 0); return tv ? (a.reduce((s, x) => s + x.net, 0) / tv) * 100 : null; })(),
          net: (() => { const a = arr.filter((x) => x.net != null); return a.length ? a.reduce((s, x) => s + x.net, 0) : null; })(),
          n: arr.length,
        });
        const kr = agg(pick('KR')), us = agg(pick('US'));
        out[k] = { KR: kr, US: us, ALL: { ret: avg(pick().map((x) => x.ret)), vol: avg(pick().map((x) => x.vol)), flow: avg([kr.flow, us.flow]), n: st.length } };
      }
      return out;
    });
    themeFlowCache = { t: Date.now(), v: { updatedAt: new Date().toISOString(), themes: v } };
    return themeFlowCache.v;
  })().finally(() => { themeFlowPending = null; });
  return themeFlowPending;
}

// ---------------- HTTP ----------------
const routes = {
  '/api/search': async (q) => {
    const list = await symbols.search(q.get('q'));
    // 미국 종목 한글명 (상위 10개만 조회, 이후엔 파일 캐시)
    return list.map((s, i) => (s.country === 'US' && i < 10 ? { ...s, nameKo: naver.usNameKoCached(s.symbol) } : s));
  },
  '/api/session': () => sessionInfo(),
  '/api/fx': async () => {
    const [q] = await quotesSafe(['KRW=X']);
    return { usdkrw: q?.regularMarketPrice, time: q?.regularMarketTime };
  },
  '/api/indices': async () => {
    const qs = await quoteMany(INDICES.map((i) => i.symbol));
    return INDICES.map((i, k) => ({ ...i, ...qs[k], name: i.name }));
  },
  '/api/stock': async (q) => {
    const sym = q.get('symbol');
    const isUSStock = !isKR(sym) && !/[\^=]/.test(sym) && !sym.endsWith('-USD');
    const [info, quote, nv] = await Promise.all([symbols.lookup(sym), quoteOne(sym), isUSStock ? naver.usDetail(sym).catch(() => null) : null]);
    if (nv && quote) quote.naverOver = nv.over; // 데이장/프리/애프터 (네이버)
    return { ...info, nameKo: nv?.nameKo, industryKo: nv?.industryKo, quote };
  },
  '/api/quotes': (q) => quoteMany((q.get('symbols') || '').split(',').filter(Boolean)),
  '/api/chart': (q) => yahoo.chart(q.get('symbol'), q.get('interval') || '1d', q.get('range') || undefined),
  '/api/profile': (q) => profile(q.get('symbol')),
  '/api/financials': (q) => financials(q.get('symbol'), q.get('period') || 'annual'),
  '/api/filings': (q) => filings(q.get('symbol')),
  '/api/valuation': (q) => valuationFor(q.get('symbol'), q.get('p') ? JSON.parse(q.get('p')) : {}),
  '/api/valuation/config': () => valuation.loadConfig(),
  '/api/options': async (q) => { const o = await optionsFor(q.get('symbol'), q.get('date')); if (o && !o.unsupported && o.calls?.length) o.opinion = await sentiment.options(q.get('symbol'), o).catch(() => null); return o; },
  '/api/short': async (q) => { const o = await shortFor(q.get('symbol')); if (o && !o.unsupported) { try { o.opinion = sentiment.short(o); } catch {} } return o; },
  '/api/darkpool': async (q) => { const o = await darkpoolFor(q.get('symbol')); if (o && !o.unsupported) { try { o.opinion = sentiment.darkpool(o); } catch {} } return o; },
  '/api/flow': (q) => flowFor(q.get('symbol')),
  '/api/themes': () => themes.list(),
  '/api/themes/summary': () => themeSummary(),
  '/api/themes/flows': () => themeFlows(),
  '/api/macro': () => macro.dashboard(),
  '/api/macro/insiders': (q) => macro.insiders((q.get('symbols') || '').split(',').map((s) => s.trim()).filter(Boolean)),
  '/api/theme': (q) => themeDetail(q.get('id')),
};

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml' };

// 응답 압축(gzip): JSON·JS는 1/5~1/10 로 줄어 휴대폰에서 체감 속도가 크게 좋아짐
function send(res, code, body, type = 'application/json; charset=utf-8', extra = {}) {
  let buf = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  const headers = { 'Content-Type': type, 'Cache-Control': 'no-store', ...extra };
  const req = res.req;
  if (buf.length > 1024 && /\bgzip\b/.test(req?.headers['accept-encoding'] || '') && /json|javascript|css|html|svg|text/.test(type)) {
    buf = zlib.gzipSync(buf, { level: 6 });
    headers['Content-Encoding'] = 'gzip';
    headers['Vary'] = 'Accept-Encoding';
  }
  res.writeHead(code, headers);
  res.end(buf);
}

// 정적 파일: 내용 해시(ETag)로 바뀌지 않았으면 304(다시 안 받음). 차트 라이브러리는 7일 캐시
const staticCache = new Map();
function sendStatic(req, res, file, type, maxAge = 0) {
  const st = fs.statSync(file);
  let e = staticCache.get(file);
  if (!e || e.mtime !== st.mtimeMs) {
    const buf = fs.readFileSync(file);
    e = { mtime: st.mtimeMs, buf, etag: '"' + crypto.createHash('sha1').update(buf).digest('hex').slice(0, 16) + '"' };
    staticCache.set(file, e);
  }
  const cc = maxAge ? `public, max-age=${maxAge}` : 'no-cache';
  if (req.headers['if-none-match'] === e.etag) {
    res.writeHead(304, { ETag: e.etag, 'Cache-Control': cc });
    return res.end();
  }
  send(res, 200, e.buf, type, { ETag: e.etag, 'Cache-Control': cc });
}

async function readBody(req) {
  let s = '';
  for await (const c of req) s += c;
  return s ? JSON.parse(s) : {};
}

// 비밀번호 잠금: 환경변수 APP_PASSWORD 가 있으면 /login 화면에서 비밀번호 입력 → 쿠키로 90일 기억
// (휴대폰·카카오톡 내장 브라우저는 기본 로그인 창(Basic)을 안 띄우는 경우가 있어 직접 만든 화면 사용)
const APP_PASSWORD = process.env.APP_PASSWORD || '';
const COOKIE = 'mystock_auth';
const SESSION = APP_PASSWORD ? crypto.createHmac('sha256', APP_PASSWORD).update('mystock-session-v1').digest('hex') : '';
const sameText = (a, b) => crypto.timingSafeEqual(crypto.createHash('sha256').update(String(a)).digest(), crypto.createHash('sha256').update(String(b)).digest());
const OPEN_PATHS = new Set(['/healthz', '/login', '/manifest.json', '/icon.svg']);
function authorized(req) {
  if (!APP_PASSWORD) return true;
  const c = /(?:^|;\s*)mystock_auth=([a-f0-9]+)/.exec(req.headers.cookie || '');
  if (c && sameText(c[1], SESSION)) return true;
  const m = /^Basic (.+)$/.exec(req.headers.authorization || ''); // curl 등 도구용
  return !!m && sameText(Buffer.from(m[1], 'base64').toString('utf8').split(':').slice(1).join(':'), APP_PASSWORD);
}
const LOGIN_HTML = (err) => `<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#0B0F17"><title>JINstock 로그인</title><link rel="icon" href="/icon.svg">
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0d1016;color:#e3e7ef;font:15px -apple-system,'Segoe UI','Malgun Gothic',sans-serif}
form{width:min(320px,86vw);background:#131A26;border:1px solid rgba(255,255,255,.08);border-radius:14px;padding:28px 22px;text-align:center}
h1{color:#f5b400;margin:0 0 6px;font-size:24px}p{color:#8a93a6;margin:0 0 18px;font-size:13px}
input{width:100%;box-sizing:border-box;font-size:17px;padding:12px;border-radius:8px;border:1px solid #3a4356;background:#1a2030;color:#e3e7ef}
button{width:100%;margin-top:12px;font-size:16px;font-weight:700;padding:12px;border:0;border-radius:8px;background:#f5b400;color:#000}
.err{color:#f04452;margin-top:10px;font-size:13px}</style></head><body>
<form method="POST" action="/login"><h1>JINstock</h1><p>비밀번호를 입력하세요</p>
<input type="password" name="password" autocomplete="current-password" autofocus required>
<input type="hidden" name="h" id="h"><script>document.getElementById('h').value=location.hash</script>
<button type="submit">들어가기</button>${err ? '<div class="err">비밀번호가 틀렸습니다</div>' : ''}</form></body></html>`;
let loginFails = 0; // 연속 실패 시 응답을 늦춰 무차별 대입 방지
async function handleLogin(req, res) {
  if (req.method !== 'POST') return send(res, 200, LOGIN_HTML(false), 'text/html; charset=utf-8');
  let raw = '';
  for await (const c of req) { raw += c; if (raw.length > 16384) break; }
  const form = new URLSearchParams(raw);
  const pass = form.get('password') || '';
  const back = /^#\/[\w\-.%/~^=]{0,4000}$/.test(form.get('h') || '') ? form.get('h') : ''; // 원래 화면 (해시만 허용)
  if (!APP_PASSWORD || !sameText(pass, APP_PASSWORD)) {
    loginFails++;
    await new Promise((r) => setTimeout(r, Math.min(5000, 400 * loginFails)));
    return send(res, 401, LOGIN_HTML(true), 'text/html; charset=utf-8');
  }
  loginFails = 0;
  const secure = (req.headers['x-forwarded-proto'] || '').includes('https') ? '; Secure' : '';
  res.writeHead(303, { Location: '/' + back, 'Set-Cookie': `${COOKIE}=${SESSION}; Path=/; Max-Age=7776000; HttpOnly; SameSite=Lax${secure}`, 'Cache-Control': 'no-store' });
  res.end();
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname === '/healthz') return send(res, 200, 'ok', 'text/plain'); // 클라우드 상태 확인용
  if (url.pathname === '/healthz/sources') return send(res, 200, await require('./diag').sources()); // 데이터 사이트 연결 진단 (내용 없음)
  if (url.pathname === '/login') return handleLogin(req, res);
  if (!OPEN_PATHS.has(url.pathname) && !authorized(req)) {
    if (url.pathname.startsWith('/api/')) return send(res, 401, { error: 'login required' });
    res.writeHead(302, { Location: '/login', 'Cache-Control': 'no-store' });
    return res.end();
  }
  try {
    if (req.method === 'POST' && url.pathname === '/api/valuation/config') {
      const body = await readBody(req);
      const cfg = valuation.loadConfig();
      if (body.symbol) cfg.overrides[body.symbol] = body.params;
      else if (body.country) cfg[body.country] = { ...cfg[body.country], ...body.params };
      valuation.saveConfig(cfg);
      return send(res, 200, { ok: true });
    }
    if (url.pathname.startsWith('/api/')) {
      const h = routes[url.pathname];
      if (!h) return send(res, 404, { error: 'not found' });
      return send(res, 200, await h(url.searchParams));
    }
    if (url.pathname === '/lib/lightweight-charts.js') return sendStatic(req, res, LIB, MIME['.js'], 604800);
    const file = path.join(PUBLIC, url.pathname === '/' ? 'index.html' : path.normalize(url.pathname));
    if (!file.startsWith(PUBLIC) || !fs.existsSync(file)) return send(res, 404, 'Not found', 'text/plain');
    sendStatic(req, res, file, MIME[path.extname(file)] || 'application/octet-stream');
  } catch (e) {
    console.error(url.pathname, e.message);
    send(res, 500, { error: e.message });
  }
});

// 내 PC: 127.0.0.1 (나만 접속) · 클라우드(PORT 환경변수 있음): 0.0.0.0
const HOST = process.env.HOST || (process.env.PORT ? '0.0.0.0' : '127.0.0.1');
server.listen(PORT, HOST, () => {
  console.log(`JINstock 실행 중 → http://localhost:${PORT}${APP_PASSWORD ? ' (비밀번호 잠금 켜짐)' : ''}`);
  symbols.ensure().catch((e) => console.error('종목 목록 로드 실패', e.message));
  // Render 무료 플랜은 15분간 외부 접속이 없으면 잠듦. GitHub 예약 작업은 실제로 1~2시간 간격으로 밀려서 부족
  // → 클라우드(RENDER_EXTERNAL_URL 자동 설정)에서만 10분마다 자기 공개 주소 /healthz 호출해 깨어 있게 함
  const selfUrl = process.env.RENDER_EXTERNAL_URL;
  if (selfUrl && process.env.KEEP_AWAKE !== '0') {
    setInterval(() => fetch(selfUrl + '/healthz', { signal: AbortSignal.timeout(30000) }).catch(() => {}), 10 * 60 * 1000);
    console.log('잠들지 않기 켜짐 →', selfUrl);
  }
});
