/* JINstock 프론트엔드 */
const LC = LightweightCharts;
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const api = async (path) => {
  const r = await fetch(path);
  if (r.status === 401) { location.href = '/login'; throw new Error('로그인 필요'); } // 클라우드 비밀번호 잠금
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
};
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------- 포맷 ----------
const isKR = (sym) => /\.(KS|KQ)$/.test(sym) || ['^KS11', '^KQ11'].includes(sym);
function fmtPrice(v, sym) {
  if (v == null || !isFinite(v)) return '-';
  const krw = sym && /\.(KS|KQ)$/.test(sym);
  return krw ? Math.round(v).toLocaleString('ko-KR') : v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function fmtNum(v, d = 0) {
  if (v == null || !isFinite(v)) return '-';
  return v.toLocaleString('ko-KR', { maximumFractionDigits: d, minimumFractionDigits: d });
}
function fmtBig(v, krw) {
  if (v == null || !isFinite(v)) return '-';
  const a = Math.abs(v);
  if (krw) {
    if (a >= 1e12) return (v / 1e12).toFixed(1) + '조';
    if (a >= 1e8) return (v / 1e8).toFixed(0) + '억';
    return fmtNum(v);
  }
  if (a >= 1e12) return (v / 1e12).toFixed(2) + 'T';
  if (a >= 1e9) return (v / 1e9).toFixed(2) + 'B';
  if (a >= 1e6) return (v / 1e6).toFixed(2) + 'M';
  if (a >= 1e3) return (v / 1e3).toFixed(1) + 'K';
  return fmtNum(v, 2);
}
const pct = (v, d = 2) => (v == null || !isFinite(v) ? '-' : (v > 0 ? '+' : '') + v.toFixed(d) + '%');
const pct1 = (v) => (v == null || !isFinite(v) ? '-' : (v * 100).toFixed(1) + '%');
const cls = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : '');
const dateKST = (ts) => (ts ? new Date(ts * 1000).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');

// ---------- 영어 용어 번역 (괄호 표기) ----------
const GLOSS = {
  'EV/EBITDA': '기업가치÷상각전영업이익', EBITDA: '상각전영업이익', 'Put/Call': '풋/콜 비율', 'Max Pain': '최대손실가격',
  'Days to Cover': '공매도 상환 소요일', 'S-RIM': '잔여이익모델', 'Reg SHO': '공매도 보고', 'D/E': '부채÷자본',
  EPS: '주당순이익', BPS: '주당순자산', PER: '주가수익비율', PBR: '주가순자산비율', PSR: '주가매출비율', PEG: 'PER÷이익성장률',
  ROE: '자기자본이익률', ROA: '총자산이익률', FCF: '잉여현금흐름', CAPEX: '설비투자', DCF: '현금흐름할인법', TTM: '최근 12개월',
  OI: '미결제약정', IV: '내재변동성', Strike: '행사가', CALL: '콜·살 권리', PUT: '풋·팔 권리', ATS: '대체거래시스템=다크풀',
  MPID: '참여사 코드', TRF: '장외거래 보고', NXT: '넥스트레이드', VIX: '변동성 지수', YoY: '전년 대비', FINRA: '미 금융산업규제청',
  SEC: '미 증권거래위원회', EDGAR: 'SEC 공시시스템', 'Yahoo Finance': '야후 파이낸스', XBRL: '재무공시 데이터', SOX: '필라델피아 반도체지수',
};
const GLOSS_RE = new RegExp(`(^|[^A-Za-z])(${Object.keys(GLOSS).sort((a, b) => b.length - a.length).map((k) => k.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')).join('|')})(?![A-Za-z])`, 'g');
/** 텍스트 속 영어 용어 뒤에 (한글) 덧붙임 — 이미 한글 뜻이 같이 있으면 생략 */
function ko(text) {
  const done = new Set();
  return esc(text).replace(GLOSS_RE, (m, pre, term) => {
    if (done.has(term) || String(text).includes(GLOSS[term])) return m;
    done.add(term);
    return `${pre}${term}<span class="tr">(${GLOSS[term]})</span>`;
  });
}
const SECTOR_KO = {
  Technology: '기술', 'Communication Services': '커뮤니케이션', 'Consumer Cyclical': '경기소비재', 'Consumer Defensive': '필수소비재',
  Healthcare: '헬스케어', 'Financial Services': '금융', Industrials: '산업재', Energy: '에너지', Utilities: '유틸리티', 'Real Estate': '부동산', 'Basic Materials': '소재',
};
const REC_KO = { strong_buy: '강력매수', buy: '매수', hold: '보유', underperform: '비중축소', sell: '매도', none: '없음' };
const withKo = (en, k) => (en && k && en !== k ? `${esc(en)}<span class="tr">(${esc(k)})</span>` : esc(en || k || ''));

// ---------- 달러 → 원화 환산 ----------
// 미국 종목(달러) 금액에 조회 시점 환율로 원화를 괄호로 붙임
const isUSD = (sym) => !!sym && !/\.(KS|KQ)$/.test(sym) && !sym.startsWith('^') && !sym.includes('=');
function krwText(v) {
  if (!state.fx || v == null || !isFinite(v)) return '';
  const w = v * state.fx;
  const a = Math.abs(w);
  if (a >= 1e12) return `약 ${(w / 1e12).toLocaleString('ko-KR', { maximumFractionDigits: 1 })}조원`;
  if (a >= 1e8) return `약 ${Math.round(w / 1e8).toLocaleString('ko-KR')}억원`;
  return `₩${Math.round(w).toLocaleString('ko-KR')}`;
}
/** 가격 표시: 미국은 $가격(₩원화), 한국은 그대로. below=true면 원화를 아랫줄에 */
function money(v, sym, below = false) {
  if (v == null || !isFinite(v)) return '-';
  if (!isUSD(sym)) return fmtPrice(v, sym);
  const k = krwText(v);
  return `$${fmtPrice(v, sym)}${k ? (below ? `<div class="krw">(${k})</div>` : `<span class="krw">(${k})</span>`) : ''}`;
}
function moneyBig(v, sym, below = false) {
  if (v == null || !isFinite(v)) return '-';
  if (!isUSD(sym)) return fmtBig(v, true);
  const k = krwText(v);
  return `$${fmtBig(v)}${k ? (below ? `<div class="krw">(${k})</div>` : `<span class="krw">(${k})</span>`) : ''}`;
}
async function refreshFx() {
  try { state.fx = (await api('/api/fx')).usdkrw; } catch {}
}

// ---------- 추세선 ----------
// 기준: ① 회귀 추세선(최근 N봉 종가 최소제곱) + ±2σ 채널
//       ② 지지 추세선(최근 두 저점 스윙 연결) / 저항 추세선(최근 두 고점 스윙 연결), 마지막 봉까지 연장
//       ③ 빗각: 지지 추세선과 같은 기울기로 그 뒤 가장 두드러진 스윙 고점을 지나는 평행선(위쪽 빗각),
//          저항 추세선과 같은 기울기로 가장 두드러진 스윙 저점을 지나는 평행선(아래쪽 빗각)
//       ④ 수평 지지/저항: 스윙 고점·저점 가격을 묶어(허용폭 = 평균 봉 길이×0.8, 최소 가격 범위의 2%)
//          여러 번 닿은 가격대 우선, 현재가 아래 가까운 2개 = 지지, 위 가까운 2개 = 저항
// 과매수·과매도: RSI(14, 와일더 방식) 70 이상 = 과매수(빨강 ▲ 봉 위), 30 이하 = 과매도(파랑 ▼ 봉 아래) → OBOS 에서 기준 수정
const TREND_CFG = { '5m': [156, 6], '1d': [120, 5], '1wk': [104, 3], '1mo': [60, 2] };
function trendLines(pts, lookback, k) {
  const d = pts.slice(-lookback);
  const n = d.length;
  if (n < 10) return null;
  const ys = d.map((p) => p.value ?? p.close);
  const mx = (n - 1) / 2;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0;
  ys.forEach((y, i) => { sxy += (i - mx) * (y - my); sxx += (i - mx) ** 2; });
  const slope = sxy / sxx;
  const icpt = my - slope * mx;
  const sd = Math.sqrt(ys.reduce((a, y, i) => a + (y - (icpt + slope * i)) ** 2, 0) / n);
  const at = (i) => icpt + slope * i;
  const out = {
    reg: [{ time: d[0].time, value: at(0) }, { time: d[n - 1].time, value: at(n - 1) }],
    up: [{ time: d[0].time, value: at(0) + 2 * sd }, { time: d[n - 1].time, value: at(n - 1) + 2 * sd }],
    dn: [{ time: d[0].time, value: at(0) - 2 * sd }, { time: d[n - 1].time, value: at(n - 1) - 2 * sd }],
    rising: slope > 0,
  };
  // 스윙 고점/저점: 좌우 k봉보다 높은(낮은) 봉
  const hi = d.map((p) => p.high ?? p.value);
  const lo = d.map((p) => p.low ?? p.value);
  const piv = (arr, cmp) => {
    const r = [];
    for (let i = k; i < n - k; i++) {
      let okp = true;
      for (let j = i - k; j <= i + k && okp; j++) if (j !== i && !cmp(arr[i], arr[j])) okp = false;
      if (okp) r.push(i);
    }
    return r;
  };
  const line = (idx, arr) => {
    if (idx.length < 2) return null;
    const [a, b] = idx.slice(-2);
    const s = (arr[b] - arr[a]) / (b - a);
    return { a, s, pts: [{ time: d[a].time, value: arr[a] }, { time: d[n - 1].time, value: arr[a] + s * (n - 1 - a) }] };
  };
  const loP = piv(lo, (x, y) => x <= y), hiP = piv(hi, (x, y) => x >= y);
  const sup = line(loP, lo), res = line(hiP, hi);
  out.support = sup?.pts || null;
  out.resist = res?.pts || null;
  // 빗각 (평행선): 기준선 시작점 이후 스윙 중 기준선에서 가장 멀리 떨어진 점을 지남
  const parallel = (base, idx, arr, far) => {
    if (!base) return null;
    const cand = idx.filter((i) => i >= base.a);
    if (!cand.length) return null;
    const off = (i) => arr[i] - base.s * i;
    const p = cand.reduce((m, i) => (far(off(i), off(m)) ? i : m));
    const at2 = (i) => arr[p] + base.s * (i - p);
    return [{ time: d[base.a].time, value: at2(base.a) }, { time: d[n - 1].time, value: at2(n - 1) }];
  };
  out.angUp = parallel(sup, hiP, hi, (x, y) => x > y);
  out.angDn = parallel(res, loP, lo, (x, y) => x < y);
  // 수평 지지/저항
  const last = ys[n - 1];
  const rng = Math.max(...hi) - Math.min(...lo);
  const avgBar = d.reduce((t, p) => t + ((p.high ?? p.value) - (p.low ?? p.value)), 0) / n;
  const tol = Math.max(avgBar * 0.8, rng * 0.02) || last * 0.01;
  const prices = [...hiP.map((i) => hi[i]), ...loP.map((i) => lo[i])].sort((x, y) => x - y);
  const groups = [];
  for (const p of prices) {
    const g = groups[groups.length - 1];
    if (g && p - g.max <= tol) { g.sum += p; g.n++; g.max = p; } else groups.push({ sum: p, n: 1, max: p });
  }
  const lv = groups.map((g) => ({ price: g.sum / g.n, touches: g.n }));
  const pick = (arr, near) => { const multi = arr.filter((x) => x.touches >= 2); return (multi.length ? multi : arr).sort(near).slice(0, 2); };
  out.hSup = pick(lv.filter((x) => x.price < last - tol * 0.25), (a, b) => b.price - a.price);
  out.hRes = pick(lv.filter((x) => x.price > last + tol * 0.25), (a, b) => a.price - b.price);
  out.from = d[0].time; out.to = d[n - 1].time;
  // 가격 범위에서 크게 벗어나는 선(가격이면 0 이하 포함)은 화면 축을 망가뜨리므로 버림
  const minLo = Math.min(...lo), maxHi = Math.max(...hi);
  const sane = (ln) => ln && ln.every((p) => p.value >= minLo - rng * 0.5 && p.value <= maxHi + rng * 0.5 && !(minLo > 0 && p.value <= 0)) ? ln : null;
  for (const k of ['up', 'dn', 'support', 'resist', 'angUp', 'angDn']) out[k] = sane(out[k]);
  return out;
}
/** 차트에 추세선 시리즈 추가 → 만든 시리즈 배열 반환 (끄기 할 때 제거용) */
function drawTrend(chart, pts, interval, { color = '#e3e7ef', pf, swing = true, channel = true, ang = true, hlines = true, axisLabels = false, scaleId } = {}) {
  const [lb, k] = TREND_CFG[interval] || TREND_CFG['1d'];
  const t = trendLines(pts, lb, k);
  if (!t) return [];
  const made = [];
  const add = (data, c, style, width = 1) => {
    if (!data) return;
    const s = chart.addSeries(LC.LineSeries, { color: c, lineWidth: width, lineStyle: style, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, ...(pf ? { priceFormat: pf } : {}), ...(scaleId ? { priceScaleId: scaleId } : {}) });
    s.setData(data);
    made.push(s);
  };
  add(t.reg, color, LC.LineStyle.Dashed, 2);
  if (channel) { add(t.up, color + '66', LC.LineStyle.Dotted); add(t.dn, color + '66', LC.LineStyle.Dotted); }
  if (swing) { add(t.support, '#3ddc84', LC.LineStyle.Solid, 2); add(t.resist, '#ff8c42', LC.LineStyle.Solid, 2); }
  if (ang) { add(t.angUp, TA_COLOR.ang, LC.LineStyle.LargeDashed, 1); add(t.angDn, TA_COLOR.ang, LC.LineStyle.LargeDashed, 1); }
  if (hlines) {
    const h = (lvl, c, name) => {
      const sr = chart.addSeries(LC.LineSeries, { color: c, lineWidth: 1, lineStyle: LC.LineStyle.Dashed, priceLineVisible: false, lastValueVisible: axisLabels, title: axisLabels ? `${name}${lvl.touches > 1 ? '×' + lvl.touches : ''}` : '', crosshairMarkerVisible: false, ...(pf ? { priceFormat: pf } : {}), ...(scaleId ? { priceScaleId: scaleId } : {}) });
      sr.setData([{ time: t.from, value: lvl.price }, { time: t.to, value: lvl.price }]);
      made.push(sr);
    };
    t.hSup.forEach((l) => h(l, TA_COLOR.sup, '지지'));
    t.hRes.forEach((l) => h(l, TA_COLOR.res, '저항'));
  }
  return made;
}
const TA_COLOR = { ang: '#e599f7', sup: '#3ddc84', res: '#ff8c42' };
// ---------- 볼린저 밴드: 20봉 이동평균 ± 표준편차×2 (BB 에서 수정) ----------
const BB = { n: 20, k: 2, color: '#74c0fc' };
function bollinger(pts, n = BB.n, k = BB.k) {
  const v = pts.map((p) => p.close ?? p.value);
  const mid = [], up = [], dn = [];
  for (let i = n - 1; i < v.length; i++) {
    const w = v.slice(i - n + 1, i + 1);
    const m = w.reduce((a, b) => a + b, 0) / n;
    const sd = Math.sqrt(w.reduce((a, b) => a + (b - m) ** 2, 0) / n);
    const t = pts[i].time;
    mid.push({ time: t, value: m }); up.push({ time: t, value: m + k * sd }); dn.push({ time: t, value: m - k * sd });
  }
  return { mid, up, dn };
}
/** 볼린저 밴드 선 3개(상단·중심·하단) 추가 → 시리즈 배열 반환 */
function drawBoll(chart, pts, { color = BB.color, pf } = {}) {
  const b = bollinger(pts);
  if (!b.mid.length) return [];
  const opt = (extra) => ({ color, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, ...(pf ? { priceFormat: pf } : {}), ...extra });
  const out = [
    chart.addSeries(LC.LineSeries, opt({ color: color + 'cc' })),
    chart.addSeries(LC.LineSeries, opt({ color: color + '88', lineStyle: LC.LineStyle.Dotted })),
    chart.addSeries(LC.LineSeries, opt({ color: color + 'cc' })),
  ];
  out[0].setData(b.up); out[1].setData(b.mid); out[2].setData(b.dn);
  return out;
}
// ---------- 과매수·과매도 (RSI) ----------
const OBOS = { n: 14, hi: 70, lo: 30 };
function rsiValues(closes, n = OBOS.n) {
  const out = new Array(closes.length).fill(null);
  if (closes.length <= n) return out;
  let g = 0, l = 0;
  for (let i = 1; i <= n; i++) { const d = closes[i] - closes[i - 1]; if (d > 0) g += d; else l -= d; }
  g /= n; l /= n;
  out[n] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  for (let i = n + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    g = (g * (n - 1) + Math.max(d, 0)) / n;
    l = (l * (n - 1) + Math.max(-d, 0)) / n;
    out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  }
  return out;
}
/** 과매수 봉 = 빨강 ▲(봉 위), 과매도 봉 = 파랑 ▼(봉 아래) 마커 → 플러그인 반환 (끄기: setMarkers([])) */
function addObosMarkers(series, pts) {
  const r = rsiValues(pts.map((p) => p.close ?? p.value));
  const mk = [];
  pts.forEach((p, i) => {
    if (r[i] == null) return;
    if (r[i] >= OBOS.hi) mk.push({ time: p.time, position: 'aboveBar', color: UP, shape: 'arrowUp', size: 0.6 });
    else if (r[i] <= OBOS.lo) mk.push({ time: p.time, position: 'belowBar', color: DOWN, shape: 'arrowDown', size: 0.6 });
  });
  return LC.createSeriesMarkers(series, mk);
}

function toast(msg) {
  const t = $('#toast');
  t.innerHTML = msg;
  t.classList.remove('hidden');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.add('hidden'), 6000);
}

// ---------- 차트 공통 ----------
const UP = '#f04452';
const DOWN = '#3485fa';
const PALETTE = ['#f5b400', '#3ddc84', '#c77dff', '#ff8c42', '#22b8cf', '#ff6b9a', '#a3e635'];
/** 매물대(가격대별 거래량): bins 개 가격 칸 [{lo, hi, vol}] + poc(거래가 가장 많은 칸 번호) */
function volumeProfile(candles, bins = 24, lo, hi) {
  const c = candles.filter((x) => x.close != null && x.volume > 0);
  if (c.length < 2) return null;
  lo = lo ?? Math.min(...c.map((x) => x.low ?? x.close));
  hi = hi ?? Math.max(...c.map((x) => x.high ?? x.close));
  if (!(hi > lo)) return null;
  const step = (hi - lo) / bins;
  const out = Array.from({ length: bins }, (_, i) => ({ lo: lo + i * step, hi: lo + (i + 1) * step, vol: 0 }));
  for (const x of c) {
    const l = Math.max(lo, x.low ?? x.close), h = Math.min(hi, x.high ?? x.close);
    const i0 = Math.min(bins - 1, Math.max(0, Math.floor((l - lo) / step)));
    const i1 = Math.min(bins - 1, Math.max(0, Math.floor((h - lo) / step)));
    const share = x.volume / (i1 - i0 + 1);
    for (let i = i0; i <= i1; i++) out[i].vol += share;
  }
  let poc = 0;
  out.forEach((b, i) => { if (b.vol > out[poc].vol) poc = i; });
  return { bins: out, poc, max: out[poc].vol };
}

function makeChart(el, opts = {}) {
  el.innerHTML = '';
  return LC.createChart(el, {
    autoSize: true,
    layout: { background: { color: 'transparent' }, textColor: '#8b8d96', fontSize: 11, fontFamily: "'Pretendard Variable', Pretendard, -apple-system, 'Malgun Gothic', sans-serif" },
    grid: { vertLines: { color: 'rgba(255,255,255,0.035)' }, horzLines: { color: 'rgba(255,255,255,0.035)' } },
    rightPriceScale: { borderColor: 'rgba(255,255,255,0.06)' },
    timeScale: { borderColor: 'rgba(255,255,255,0.06)', rightOffset: 4 },
    crosshair: { mode: LC.CrosshairMode.Normal },
    localization: { locale: 'ko-KR' },
    ...opts,
  });
}
function sma(data, n) {
  const out = [];
  let sum = 0;
  for (let i = 0; i < data.length; i++) {
    sum += data[i].close;
    if (i >= n) sum -= data[i - n].close;
    if (i >= n - 1) out.push({ time: data[i].time, value: sum / n });
  }
  return out;
}

// ---------- 상태 ----------
const state = {
  symbol: null,
  stock: null,
  interval: '1d',
  mas: new Set([20, 60]),
  showFair: true,
  showTrend: localStorage.getItem('mystock.trend.main') !== '0',
  showObos: localStorage.getItem('mystock.obos.main') !== '0',
  showBB: localStorage.getItem('mystock.bb.main') === '1',
  showVP: localStorage.getItem('mystock.vp.main') !== '0', // 매물대 (기본 켜짐)
  fx: null,
  compare: [],
  tab: 'overview',
  chart: null,
  series: {},
  candles: [],
  fair: null,
  seenFilings: new Set(),
  timers: [],
};
const WL_KEY = 'mystock.watchlist';
const watchlist = () => JSON.parse(localStorage.getItem(WL_KEY) || 'null') || ['005930.KS', '000660.KS', 'NVDA', 'TSLA', 'AAPL', 'PLTR'];
const setWatchlist = (l) => localStorage.setItem(WL_KEY, JSON.stringify(l));

// ---------- 상단: 세션/시계/지수 ----------
async function refreshSession() {
  try {
    const s = await api('/api/session');
    $$('.sess').forEach((el) => el.classList.toggle('on', s[el.dataset.mkt] === el.dataset.s));
  } catch {}
}
function tickClock() {
  const now = new Date();
  const f = (tz) => now.toLocaleTimeString('ko-KR', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false });
  $('#clock').textContent = `서울 ${f('Asia/Seoul')}\n뉴욕 ${f('America/New_York')}`;
}
async function refreshIndices() {
  try {
    const list = await api('/api/indices');
    const macroSym = (x) => /^\^VIX$|^\^TNX$|=F$|=X$|-USD$/.test(x);
    $('#indices').innerHTML = list
      .map((q, i) => `${i && macroSym(q.symbol) && !macroSym(list[i - 1].symbol) ? '<div class="tick-sep" title="왼쪽 = 주요 지수 · 오른쪽 = 변동성·선물·금리·환율·원자재·코인"></div>' : ''}<div class="tick${macroSym(q.symbol) ? ' tick-m' : ''}" data-sym="${esc(q.symbol)}"><div class="n">${ko(q.name)}</div>
        <div class="p">${fmtNum(q.regularMarketPrice, q.regularMarketPrice > 1000 ? 2 : 2)}</div>
        <div class="c ${cls(q.regularMarketChange)}">${pct(q.regularMarketChangePercent)}</div></div>`)
      .join('');
    $$('#indices .tick').forEach((el) => (el.onclick = () => openStock(el.dataset.sym)));
  } catch {}
}

// ---------- 검색 ----------
const toggleFav = (sym) => {
  const l = watchlist();
  setWatchlist(l.includes(sym) ? l.filter((s) => s !== sym) : [...l, sym]);
  renderWatchlist();
  if (!$('#home-view').classList.contains('hidden')) renderFavs();
  if (state.symbol === sym) $('#star').textContent = watchlist().includes(sym) ? '★' : '☆';
  toast(watchlist().includes(sym) ? `★ 즐겨찾기에 추가: ${sym}` : `즐겨찾기에서 뺌: ${sym}`);
};
function bindSearch(input, box, onPick, withStar = false) {
  let t;
  let sel = -1;
  let items = [];
  const render = () => {
    box.innerHTML = items
      .map((s, i) => `<div class="item ${i === sel ? 'sel' : ''}" data-i="${i}">
        <span>${s.country === 'KR' ? '🇰🇷' : '🇺🇸'}</span><b>${esc(s.code)}</b>
        <span class="nm">${withKo(s.name, s.nameKo)}</span><span class="badge">${esc(s.market)}${s.etf ? ' ETF' : ''}</span>${withStar ? `<span class="fav-star" data-fav="${esc(s.symbol)}" title="즐겨찾기 추가/해제">${watchlist().includes(s.symbol) ? '★' : '☆'}</span>` : ''}</div>`)
      .join('') || '<div class="item muted">결과 없음</div>';
    box.classList.remove('hidden');
    $$('.item', box).forEach((el) => (el.onmousedown = (e) => {
      if (e.target.dataset.fav) { e.preventDefault(); toggleFav(e.target.dataset.fav); render(); return; }
      pick(+el.dataset.i);
    }));
  };
  const pick = (i) => {
    const s = items[i];
    if (!s) return;
    box.classList.add('hidden');
    input.value = '';
    onPick(s.symbol);
  };
  input.addEventListener('input', () => {
    clearTimeout(t);
    const q = input.value.trim();
    if (!q) return box.classList.add('hidden');
    t = setTimeout(async () => {
      // ^로 시작하면 지수 등 직접 입력
      if (q.startsWith('^') || q.includes('=')) {
        items = [{ symbol: q.toUpperCase(), code: q.toUpperCase(), name: '직접 입력 심볼', market: 'INDEX', country: 'US' }];
      } else items = await api('/api/search?q=' + encodeURIComponent(q));
      sel = 0;
      render();
    }, 150);
  });
  input.addEventListener('keydown', (e) => {
    if (box.classList.contains('hidden')) return;
    if (e.key === 'ArrowDown') { sel = Math.min(items.length - 1, sel + 1); render(); e.preventDefault(); }
    if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); render(); e.preventDefault(); }
    if (e.key === 'Enter') pick(sel);
    if (e.key === 'Escape') box.classList.add('hidden');
  });
  input.addEventListener('blur', () => setTimeout(() => box.classList.add('hidden'), 150));
}

// ---------- 사이드바 ----------
async function renderWatchlist() {
  const list = watchlist();
  const ul = $('#watchlist');
  if (!list.length) return (ul.innerHTML = '<li class="muted">비어 있음</li>');
  let qs = [];
  try { qs = await api('/api/quotes?symbols=' + encodeURIComponent(list.join(','))); } catch {}
  ul.innerHTML = list
    .map((sym, i) => {
      const q = qs[i] || {};
      return `<li data-sym="${esc(sym)}" class="${sym === state.symbol ? 'active' : ''}">
        <div><div>${q.nameKo ? esc(q.nameKo) : esc(q.name || q.shortName || sym)}</div><div class="sub">${esc(sym)}${q.nameKo ? ' · ' + esc(q.name || '') : ''}</div></div>
        <div style="text-align:right"><div>${money(q.regularMarketPrice, sym, true)}</div><div class="sub ${cls(q.regularMarketChange)}">${pct(q.regularMarketChangePercent)}</div></div>
        <span class="rm" data-rm="${esc(sym)}">✕</span></li>`;
    })
    .join('');
  $$('#watchlist li').forEach((li) => (li.onclick = (e) => {
    if (e.target.dataset.rm) {
      setWatchlist(watchlist().filter((s) => s !== e.target.dataset.rm));
      renderWatchlist();
      e.stopPropagation();
      return;
    }
    openStock(li.dataset.sym);
  }));
}

// ---------- 화면 전환 ----------
function show(view) {
  for (const v of ['home-view', 'stock-view', 'theme-view', 'macro-view']) $('#' + v).classList.toggle('hidden', v !== view);
  $('#nav-macro')?.classList.toggle('active', view === 'macro-view');
}
function clearTimers() {
  state.timers.forEach(clearInterval);
  state.timers = [];
}

// ---------- 홈: 보유 종목 · 즐겨찾기 표 (앱을 켜면 가장 먼저 보임) ----------
// 보유 종목: [{symbol, shares, avg}] (avg=평단가, 한국 원 / 미국 $). 즐겨찾기와 별도, 시장 온도 화면과 공유
// 예전 형식(심볼 문자열 배열)은 수량·평단가 0으로 자동 변환
const HOLD_KEY = 'mystock.holdings';
const holdings = () => JSON.parse(localStorage.getItem(HOLD_KEY) || '[]').map((h) => (typeof h === 'string' ? { symbol: h, shares: 0, avg: 0 } : h));
const setHoldings = (l) => localStorage.setItem(HOLD_KEY, JSON.stringify(l));
const holdSyms = () => holdings().map((h) => h.symbol);
const addHolding = (sym) => { if (!holdSyms().includes(sym)) setHoldings([...holdings(), { symbol: sym, shares: 0, avg: 0 }]); };
const removeHolding = (sym) => setHoldings(holdings().filter((h) => h.symbol !== sym));

const favCache = { fair: {}, chart: {}, flow: {} }; // 5일 차트는 5분, 적정주가·수급 요약은 10분 보관
const homeState = { editing: null, Q: {} }; // editing = 수량 입력 중인 종목 (그동안 15초 갱신이 입력칸을 지우지 않게)

// 시장 온도 카드용 작은 추세 그래프
function sparkSvg(pts) {
  if (!pts || pts.length < 2) return '<div class="spark muted">차트 없음</div>';
  const w = 150, h = 40;
  const lo = Math.min(...pts), hi = Math.max(...pts), span = hi - lo || 1;
  const xy = pts.map((v, i) => `${((i / (pts.length - 1)) * w).toFixed(1)},${(h - 3 - ((v - lo) / span) * (h - 6)).toFixed(1)}`);
  const col = pts[pts.length - 1] >= pts[0] ? UP : DOWN;
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><polygon points="0,${h} ${xy.join(' ')} ${w},${h}" fill="${col}" opacity=".12"/><polyline points="${xy.join(' ')}" fill="none" stroke="${col}" stroke-width="1.6" vector-effect="non-scaling-stroke"/></svg>`;
}

// 금액: 미국 $ (소수 2자리), 한국 원. sign=true면 + 붙임
function cur(v, sym, sign = false) {
  if (v == null || !isFinite(v)) return '-';
  const s = v < 0 ? '−' : sign && v > 0 ? '+' : '';
  const a = Math.abs(v);
  return isUSD(sym) ? `${s}$${a.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : `${s}${Math.round(a).toLocaleString('ko-KR')}원`;
}
const won = (v, sign = false) => (v == null || !isFinite(v) ? '-' : `${v < 0 ? '−' : sign && v > 0 ? '+' : ''}${Math.round(Math.abs(v)).toLocaleString('ko-KR')}원`);
const toKrw = (v, sym) => (v == null ? null : isUSD(sym) ? (state.fx ? v * state.fx : null) : v);
const arrow = (v) => (v > 0 ? '▲ ' : v < 0 ? '▼ ' : '');
const shortCode = (sym) => sym.replace(/\.(KS|KQ)$/, '');
const flag = (sym) => (isKR(sym) ? '🇰🇷' : '🇺🇸');

/** 최근 5일 30분봉 가격선 + 거래량 막대. 직전 봉보다 오르면 빨강, 내리면 파랑 (선 구간·막대 모두). 날짜 경계는 세로 점선, avg>0 이면 평단가 점선 */
function priceVolSvg(candles, sym, avg = 0) {
  const c = (candles || []).filter((x) => x.close != null);
  if (c.length < 2) return '<div class="pv-empty muted">차트 없음</div>';
  const W = 240, PH = 40, GAP = 4, VH = 14, H = PH + GAP + VH;
  const n = c.length, step = W / n;
  const closes = c.map((x) => x.close);
  let lo = Math.min(...closes), hi = Math.max(...closes);
  const showAvg = avg > 0 && avg > lo * 0.8 && avg < hi * 1.25; // 너무 멀면 선이 납작해지므로 생략
  if (showAvg) { lo = Math.min(lo, avg); hi = Math.max(hi, avg); }
  const span = hi - lo || 1;
  const X = (i) => ((i + 0.5) * step).toFixed(1);
  const Y = (v) => (2 + (1 - (v - lo) / span) * (PH - 4)).toFixed(1);
  const vmax = Math.max(...c.map((x) => x.volume || 0)) || 1;
  const when = (t) => (typeof t === 'number' ? new Date(t * 1000).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit' }) : String(t));
  const dkey = (t) => (typeof t === 'number' ? new Date(t * 1000).toDateString() : String(t).slice(0, 10));
  let up = '', dn = '', vUp = '', vDn = '', hits = '', seps = '', dir = 1;
  for (let i = 0; i < n; i++) {
    const d = i ? c[i].close - c[i - 1].close : 0;
    if (d) dir = d > 0 ? 1 : -1; // 보합이면 직전 방향 유지
    if (i) {
      const seg = `M${X(i - 1)} ${Y(c[i - 1].close)}L${X(i)} ${Y(c[i].close)}`;
      if (dir > 0) up += seg; else dn += seg;
    }
    const bh = Math.max(0.8, ((c[i].volume || 0) / vmax) * VH);
    const bar = `<rect x="${(i * step + 0.3).toFixed(1)}" y="${(H - bh).toFixed(1)}" width="${Math.max(step - 0.6, 0.5).toFixed(2)}" height="${bh.toFixed(1)}"/>`;
    if (dir > 0) vUp += bar; else vDn += bar;
    if (i && dkey(c[i].time) !== dkey(c[i - 1].time)) seps += `<line x1="${(i * step).toFixed(1)}" x2="${(i * step).toFixed(1)}" y1="0" y2="${H}" stroke="#3a4356" stroke-width="1" stroke-dasharray="2 2" vector-effect="non-scaling-stroke"/>`;
    const chg = i ? (c[i].close / c[i - 1].close - 1) * 100 : null;
    const tip = `${when(c[i].time)} · ${cur(c[i].close, sym)}${chg != null ? ` (${pct(chg)})` : ''} · 거래량 ${(c[i].volume || 0).toLocaleString('ko-KR')}`;
    hits += `<rect x="${(i * step).toFixed(1)}" y="0" width="${step.toFixed(2)}" height="${H}" fill="transparent" data-tip="${esc(tip)}"/>`;
  }
  // 매물대: 5일 구간 가격대별 거래량, 왼쪽에서 오른쪽으로 희미한 가로 막대 (최다 거래 가격대는 노랑)
  const vp = volumeProfile(c, 14, lo, hi);
  const vpBars = vp ? vp.bins.map((b, i) => {
    if (!b.vol) return '';
    const y1 = +Y(b.hi), y2 = +Y(b.lo);
    return `<rect x="0" y="${(y1 + 0.3).toFixed(1)}" width="${((b.vol / vp.max) * W * 0.35).toFixed(1)}" height="${Math.max(0.6, y2 - y1 - 0.6).toFixed(1)}" fill="${i === vp.poc ? '#e0b341' : '#8a93a6'}" opacity="${i === vp.poc ? 0.28 : 0.16}"/>`;
  }).join('') : '';
  // 과매수(빨강 ▲ 점 위)·과매도(파랑 ▼ 점 아래), RSI(14) 30분봉 기준
  const rs = rsiValues(closes);
  let obos = '';
  rs.forEach((r, i) => {
    if (r == null) return;
    const x = +X(i), y = +Y(c[i].close);
    if (r >= OBOS.hi) obos += `<path d="M${x - 2.2} ${(y - 2.5).toFixed(1)}L${x + 2.2} ${(y - 2.5).toFixed(1)}L${x} ${(y - 5.5).toFixed(1)}Z" fill="${UP}"/>`;
    else if (r <= OBOS.lo) obos += `<path d="M${x - 2.2} ${(y + 2.5).toFixed(1)}L${x + 2.2} ${(y + 2.5).toFixed(1)}L${x} ${(y + 5.5).toFixed(1)}Z" fill="${DOWN}"/>`;
  });
  const tl = trendLines(c, n, 3);
  const hl = (l, col, name) => l && l.price >= lo && l.price <= hi ? `<line x1="0" x2="${W}" y1="${Y(l.price)}" y2="${Y(l.price)}" stroke="${col}" stroke-width="1" stroke-dasharray="4 3" opacity=".7" vector-effect="non-scaling-stroke"><title>${name} ${cur(l.price, sym)}</title></line>` : '';
  const srLines = tl ? hl(tl.hSup[0], TA_COLOR.sup, '지지') + hl(tl.hRes[0], TA_COLOR.res, '저항') : '';
  const avgLine = showAvg ? `<line x1="0" x2="${W}" y1="${Y(avg)}" y2="${Y(avg)}" stroke="#9aa3b5" stroke-width="1" stroke-dasharray="3 3" vector-effect="non-scaling-stroke"><title>평단가</title></line>` : '';
  return `<svg class="pv" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
    ${vpBars}${seps}<g fill="${UP}" opacity=".55">${vUp}</g><g fill="${DOWN}" opacity=".55">${vDn}</g>${srLines}${avgLine}
    <path d="${up}" fill="none" stroke="${UP}" stroke-width="1.6" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
    <path d="${dn}" fill="none" stroke="${DOWN}" stroke-width="1.6" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>${obos}${hits}</svg>`;
}
function paintCharts(sym) {
  const v = favCache.chart[sym]?.v;
  if (!v) return;
  $$(`.c-chart[data-sym="${CSS.escape(sym)}"]`).forEach((td) => (td.innerHTML = priceVolSvg(v, sym, +td.dataset.avg || 0)));
}
function paintFair(sym) {
  const fair = favCache.fair[sym]?.v;
  $$(`.c-fair[data-sym="${CSS.escape(sym)}"]`).forEach((td) => {
    const px = +td.dataset.px;
    if (fair === undefined || favCache.fair[sym]?.pending) return;
    if (!fair || !px) return (td.innerHTML = '<div class="m muted" data-tip="재무 데이터가 부족해 적정주가를 계산하지 못함">-</div>');
    const up = (fair / px - 1) * 100;
    td.innerHTML = `<div class="m">${cur(fair, sym)}</div><div class="s ${cls(up)}">${up >= 0 ? '상승여력' : '고평가'} ${pct(up, 0)}</div>`;
  });
}
// 옵션·공매도·다크풀 요약 칸: 매수 우위(긍정)=빨강, 매도 우위(부정)=파랑, 다크풀 급증(방향 없음)=노랑
function flowHtml(f) {
  if (!f) return '<div class="sk-lines"><i></i><i></i><i></i></div>';
  if (f.unsupported) return `<span class="bdg t-none" data-tip="${esc(f.unsupported)}">미연동 · 한국</span>`;
  const ic = { bull: '▲', bear: '▼', warn: '!', neutral: '–' };
  const line = (label, x, word, num) => (x
    ? `<div class="fl" data-tip="${esc(label + ': ' + x.headline)}"><span class="fl-l">${label}</span><span class="bdg t-${x.tone || 'neutral'}">${ic[x.tone] || '–'} ${word(x)}</span><span class="fl-n">${num(x)}</span></div>`
    : `<div class="fl" data-tip="${label}: 데이터 없음"><span class="fl-l">${label}</span><span class="bdg t-none">-</span></div>`);
  const p1 = (v) => (v * 100).toFixed(1) + '%';
  return line('옵션', f.options, (x) => ({ bull: '매수 우위', bear: '매도 우위' }[x.tone] || '중립'), (x) => (x.pcr != null ? 'P/C ' + x.pcr.toFixed(2) : ''))
    + line('공매도', f.short, (x) => ({ bull: '낮음', bear: x.pct >= 0.2 ? '매우 높음' : '높음' }[x.tone] || '보통'), (x) => p1(x.pct))
    + line('다크풀', f.darkpool, (x) => (x.tone === 'warn' ? '급증' : x.rel < -0.2 ? '한산' : '평소'), (x) => p1(x.ratio));
}
function paintFlow(sym) {
  const f = favCache.flow[sym]?.v;
  $$(`.c-flow[data-sym="${CSS.escape(sym)}"]`).forEach((td) => (td.innerHTML = flowHtml(f)));
}
function loadExtras(sym, withFair) {
  const now = Date.now();
  const ch = favCache.chart[sym];
  if (!ch || now - ch.t > 300000) { // 5분마다
    favCache.chart[sym] = { t: now, v: ch?.v };
    api(`/api/chart?symbol=${encodeURIComponent(sym)}&interval=30m&range=5d`)
      .then((r) => { favCache.chart[sym].v = r.candles; paintCharts(sym); })
      .catch(() => {});
  }
  paintCharts(sym);
  const fl = favCache.flow[sym];
  if (!fl || Date.now() - fl.t > 600000) {
    favCache.flow[sym] = { t: Date.now(), v: fl?.v };
    api('/api/flow?symbol=' + encodeURIComponent(sym))
      .then((r) => { favCache.flow[sym].v = r || { unsupported: '데이터 없음' }; paintFlow(sym); })
      .catch(() => { favCache.flow[sym].v = { options: null, short: null, darkpool: null }; paintFlow(sym); });
  }
  paintFlow(sym);
  if (!withFair) return;
  const fr = favCache.fair[sym];
  if (!fr || now - fr.t > 600000) {
    favCache.fair[sym] = { t: now, v: fr?.v, pending: !fr };
    api('/api/valuation?symbol=' + encodeURIComponent(sym))
      .then((r) => { favCache.fair[sym] = { t: now, v: typeof r.fair === 'number' ? r.fair : null }; paintFair(sym); })
      .catch(() => { favCache.fair[sym] = { t: now, v: null }; paintFair(sym); });
  }
  paintFair(sym);
}

const cell = (main, sub, cl = '') => `<td class="num ${cl}"><div class="m">${main}</div><div class="s">${sub}</div></td>`;
const nameCell = (sym, q, sub) => `<td class="c-name"><div class="m">${esc(q.nameKo || q.name || q.shortName || sym)}</div><div class="s">${sub}</div></td>`;
const infoCell = (sym) => `<td class="c-info"><span class="tk">${flag(sym)} ${esc(shortCode(sym))}</span></td>`;

// ---------- 보유 금액 변동: 지금 보유 수량을 과거 종가에 곱한 원화 평가금액 추이 ----------
// 일별 = 최근 30거래일, 주별 = 52주, 월별 = 36개월, 연별 = 10년(각 해 마지막 월말). 미국 종목은 그 시점 원/달러 환율로 환산
const PF_HIST = {
  d: { label: '일별', interval: '1d', range: '6mo', take: 30, unit: '전일' },
  w: { label: '주별', interval: '1wk', range: '2y', take: 52, unit: '전주' },
  m: { label: '월별', interval: '1mo', range: '5y', take: 36, unit: '전월' },
  y: { label: '연별', interval: '1mo', range: '10y', take: 10, unit: '전년', year: true },
};
const pfHist = { p: localStorage.getItem('mystock.pfhist') || 'd', cache: {}, sig: '' };
async function pfChart(sym, P) {
  const key = `${sym}|${P.interval}|${P.range}`, c = pfHist.cache[key];
  if (c && Date.now() - c.t < 600000) return c.v;
  const v = await api(`/api/chart?symbol=${encodeURIComponent(sym)}&interval=${P.interval}&range=${P.range}`).then((r) => r.candles.filter((x) => x.close != null)).catch(() => null);
  pfHist.cache[key] = { t: Date.now(), v };
  return v;
}
async function loadPfHist() {
  const box = $('#pf-hist');
  if (!box) return;
  const hs = holdings().filter((h) => h.shares > 0);
  if (!hs.length) return (box.innerHTML = '');
  const p = pfHist.p, P = PF_HIST[p];
  const head = `<div class="ph-head"><h3>📈 보유 금액 변동</h3><div class="btn-group" id="ph-p">${Object.entries(PF_HIST).map(([k, x]) => `<button data-k="${k}" class="${k === p ? 'active' : ''}">${x.label}</button>`).join('')}</div></div>`;
  if (!box.innerHTML) box.innerHTML = head + '<div class="sk-block"></div>';
  const needFx = hs.some((h) => isUSD(h.symbol));
  const [series, fx] = await Promise.all([Promise.all(hs.map((h) => pfChart(h.symbol, P))), needFx ? pfChart('KRW=X', P) : null]);
  if (pfHist.p !== p) return;
  // 같은 주·같은 달은 한 칸으로 (한국·미국 봉 날짜가 달라도, 이번 주 진행 중인 봉 날짜가 달라도 합쳐지게)
  const monday = (d) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); return x.toISOString().slice(0, 10); };
  const key = (t) => { const d = String(t).slice(0, 10); return P.interval === '1wk' ? monday(d) : P.interval === '1mo' ? d.slice(0, 7) + '-01' : d; };
  const dates = [...new Set(series.flatMap((c) => (c || []).map((x) => key(x.time))))].sort();
  const maps = series.map((c) => new Map((c || []).map((x) => [key(x.time), x.close])));
  const fxMap = new Map((fx || []).map((x) => [key(x.time), x.close]));
  const missing = hs.filter((h, i) => !series[i]?.length).map((h) => shortCode(h.symbol));
  const last = hs.map(() => null);
  let lastFx = null;
  let pts = [];
  for (const d of dates) {
    maps.forEach((m, i) => { if (m.has(d)) last[i] = m.get(d); });
    if (fxMap.has(d)) lastFx = fxMap.get(d);
    if (last.some((v, i) => v == null && series[i]?.length)) continue; // 모든 종목 데이터가 시작된 뒤부터
    const rate = lastFx || state.fx;
    let v = 0;
    hs.forEach((h, i) => { if (last[i] != null) v += last[i] * h.shares * (isUSD(h.symbol) ? rate || 0 : 1); });
    pts.push({ d, v });
  }
  if (P.year) { const by = new Map(); pts.forEach((x) => by.set(x.d.slice(0, 4), x)); pts = [...by.entries()].map(([y, x]) => ({ d: y, v: x.v })); }
  pts = pts.slice(-(P.take + 1));
  if (pts.length < 2) { box.innerHTML = head + '<div class="muted">기간 데이터가 부족합니다</div>'; return bindPh(box); }
  const rows = pts.slice(1).map((x, i) => ({ ...x, ch: x.v - pts[i].v, pc: pts[i].v ? ((x.v - pts[i].v) / pts[i].v) * 100 : null }));
  const lab = (d) => (P.year ? d + '년' : p === 'm' ? d.slice(0, 7).replace('-', '.') : d.slice(5).replace('-', '/') + (p === 'w' ? ' 주' : ''));
  const first = pts[0].v, now = pts[pts.length - 1].v, tot = now - first, lastRow = rows[rows.length - 1];
  // 위: 평가금액 선 / 아래: 기간별 변동 막대 (축 하나씩, 이중축 없음)
  const W = 600, H1 = 110, H2 = 64, n = pts.length;
  const vs = pts.map((x) => x.v), lo = Math.min(...vs), hi = Math.max(...vs), span = hi - lo || 1;
  const X = (i) => ((i + 0.5) * W) / n;
  const Y = (v) => 6 + (1 - (v - lo) / span) * (H1 - 12);
  const line = pts.map((x, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(x.v).toFixed(1)}`).join('');
  const area = line + `L${X(n - 1).toFixed(1)} ${H1}L${X(0).toFixed(1)} ${H1}Z`;
  const col = tot >= 0 ? UP : DOWN;
  const hitsV = pts.map((x, i) => `<rect x="${(X(i) - W / n / 2).toFixed(1)}" y="0" width="${(W / n).toFixed(1)}" height="${H1}" fill="transparent" data-tip="${esc(`${lab(x.d)} · 평가금액 ${won(x.v)}`)}"/>`).join('');
  const mx = Math.max(...rows.map((r) => Math.abs(r.ch))) || 1, bw = W / n;
  const bars = rows.map((r, j) => {
    const i = j + 1, h = Math.max(1, (Math.abs(r.ch) / mx) * (H2 / 2 - 2)), y = r.ch >= 0 ? H2 / 2 - h : H2 / 2;
    return `<rect x="${(X(i) - bw * 0.35).toFixed(1)}" y="${y.toFixed(1)}" width="${(bw * 0.7).toFixed(1)}" height="${h.toFixed(1)}" rx="1.5" fill="${r.ch >= 0 ? UP : DOWN}"/><rect x="${(X(i) - bw / 2).toFixed(1)}" y="0" width="${bw.toFixed(1)}" height="${H2}" fill="transparent" data-tip="${esc(`${lab(r.d)} · ${P.unit} 대비 ${won(r.ch, true)} (${pct(r.pc)})`)}"/>`;
  }).join('');
  box.innerHTML = head + `<div class="ph-sum">
      <div class="pf-stat"><div class="l">최근 ${P.label.replace('별', '')} 변동 (${lab(lastRow.d)})</div><div class="v ${cls(lastRow.ch)}">${won(lastRow.ch, true)} <small>${arrow(lastRow.ch)}${pct(lastRow.pc)}</small></div></div>
      <div class="pf-stat"><div class="l">${lab(pts[0].d)} → 지금 (${rows.length}${P.year ? '년' : p === 'd' ? '거래일' : p === 'w' ? '주' : '개월'})</div><div class="v ${cls(tot)}">${won(tot, true)} <small>${arrow(tot)}${pct((tot / first) * 100)}</small></div></div>
      <div class="pf-stat"><div class="l">기간 최고 / 최저</div><div class="v small">${won(hi)} <small>/ ${won(lo)}</small></div></div></div>
    <div class="ph-cap">평가금액</div>
    <svg class="ph-svg" viewBox="0 0 ${W} ${H1}" preserveAspectRatio="none"><path d="${area}" fill="${col}" opacity=".08"/><path d="${line}" fill="none" stroke="${col}" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>${hitsV}</svg>
    <div class="ph-cap">${P.label} 변동 <span class="muted">(빨강 증가 · 파랑 감소)</span></div>
    <svg class="ph-svg ph-bars" viewBox="0 0 ${W} ${H2}" preserveAspectRatio="none"><line x1="0" x2="${W}" y1="${H2 / 2}" y2="${H2 / 2}" stroke="rgba(255,255,255,.15)" vector-effect="non-scaling-stroke"/>${bars}</svg>
    <div class="ph-axis"><span>${lab(pts[0].d)}</span><span>${lab(pts[n - 1].d)}</span></div>
    <details class="ph-tbl"><summary>${P.label} 표 보기</summary><table class="mini-tbl"><thead><tr><th>기간</th><th>평가금액</th><th>${P.unit} 대비</th><th>%</th></tr></thead><tbody>
      ${rows.slice().reverse().map((r) => `<tr><td>${lab(r.d)}</td><td class="num">${won(r.v)}</td><td class="num ${cls(r.ch)}">${won(r.ch, true)}</td><td class="num ${cls(r.ch)}">${pct(r.pc)}</td></tr>`).join('')}</tbody></table></details>
    <div class="mc-src">지금 보유 수량을 그 기간에도 들고 있었다고 가정한 원화 평가금액입니다 (매수·매도 기록이 없어 실제 계좌 손익과 다를 수 있음). 미국 종목은 각 시점 원/달러 환율로 환산${missing.length ? ` · 차트를 못 받은 종목 제외: ${esc(missing.join(', '))}` : ''}</div>`;
  bindPh(box);
}
function bindPh(box) {
  $$('#ph-p button', box).forEach((b) => (b.onclick = () => { pfHist.p = b.dataset.k; localStorage.setItem('mystock.pfhist', b.dataset.k); box.innerHTML = ''; loadPfHist(); }));
}

function paintPortfolio() {
  const box = $('#pf-table');
  if (!box) return;
  const hs = holdings(), Q = homeState.Q;
  $('#pf-sub').textContent = hs.length ? `${hs.length}종목 · 15초마다 갱신 · 행 클릭=상세, ✎=수량·평단가` : '';
  const sig = hs.map((h) => h.symbol + ':' + h.shares).join(',');
  if (sig !== pfHist.sig) { pfHist.sig = sig; loadPfHist(); }
  if (!hs.length) {
    $('#pf-sum').innerHTML = '';
    return (box.innerHTML = '<div class="muted home-empty">아직 보유 종목이 없습니다. 오른쪽 위 칸에서 검색해 추가한 뒤 ✎ 를 눌러 수량·평단가를 입력하세요.</div>');
  }
  let tv = 0, tvc = 0, tc = 0, td = 0, noFx = false;
  const rows = hs.map((h) => {
    const sym = h.symbol, q = Q[sym] || {};
    const px = q.regularMarketPrice, ch = q.regularMarketChange;
    const val = h.shares > 0 && px != null ? px * h.shares : null;
    const cost = h.shares > 0 && h.avg > 0 ? h.avg * h.shares : null;
    const pl = val != null && cost != null ? val - cost : null;
    const plp = pl != null ? (pl / cost) * 100 : null;
    const dpl = val != null && ch != null ? ch * h.shares : null;
    if (val != null) {
      const k = toKrw(val, sym);
      if (k == null) noFx = true;
      else {
        tv += k;
        if (cost != null) { tvc += k; tc += toKrw(cost, sym); }
        if (dpl != null) td += toKrw(dpl, sym);
      }
    }
    const sharesTxt = h.shares > 0 ? `${h.shares.toLocaleString('ko-KR')}주` : '<span class="need">수량 미입력</span>';
    let html = `<tr data-sym="${esc(sym)}">${nameCell(sym, q, sharesTxt)}
      ${cell(pl != null ? arrow(plp) + pct(plp) : '-', pl != null ? cur(pl, sym, true) : '평단가 입력 필요', cls(pl))}
      ${cell(cur(px, sym), h.avg > 0 ? cur(h.avg, sym) : '-')}
      ${cell(cur(val, sym), cost != null ? cur(cost, sym) : '-')}
      ${cell(arrow(ch) + pct(q.regularMarketChangePercent), dpl != null ? cur(dpl, sym, true) : `${cur(ch, sym, true)} /주`, cls(ch))}
      <td class="num c-fair" data-sym="${esc(sym)}" data-px="${px || ''}"><div class="sk-lines r"><i></i><i></i></div></td>
      <td class="c-flow" data-sym="${esc(sym)}"></td>${infoCell(sym)}<td class="c-chart" data-sym="${esc(sym)}" data-avg="${h.avg || ''}"></td>
      <td class="c-act"><span data-edit="${esc(sym)}" title="수량·평단가 입력">✎</span><span data-rm="${esc(sym)}" title="보유 종목에서 빼기">✕</span></td></tr>`;
    if (homeState.editing === sym) {
      const unit = isUSD(sym) ? '$' : '원';
      html += `<tr class="edit-row"><td colspan="10"><form class="pf-edit" data-sym="${esc(sym)}">
        <b>${esc(q.nameKo || q.name || sym)}</b>
        <label>수량 <input name="shares" type="number" min="0" step="any" value="${h.shares || ''}" placeholder="0" /> 주</label>
        <label>평단가 <input name="avg" type="number" min="0" step="any" value="${h.avg || ''}" placeholder="0" /> ${unit}</label>
        <button type="submit" class="primary">저장</button><button type="button" data-cancel="1">취소</button>
        <span class="muted">이 브라우저에만 저장됩니다</span></form></td></tr>`;
    }
    return html;
  });
  const totPl = tc ? tvc - tc : null;
  const prevV = tv - td;
  $('#pf-sum').innerHTML = `
    <div class="pf-stat"><div class="l">총 평가금액</div><div class="v">${tv ? won(tv) : '-'}</div></div>
    <div class="pf-stat"><div class="l">총 수익</div><div class="v ${cls(totPl)}">${totPl != null ? `${won(totPl, true)} <small>${arrow(totPl)}${pct((totPl / tc) * 100)}</small>` : '-'}</div></div>
    <div class="pf-stat"><div class="l">오늘 수익</div><div class="v ${cls(td)}">${tv ? `${won(td, true)} <small>${arrow(td)}${pct(prevV ? (td / prevV) * 100 : null)}</small>` : '-'}</div></div>
    <div class="pf-note muted">${hs.some((h) => isUSD(h.symbol)) ? (state.fx ? `미국 종목은 환율 ${fmtNum(state.fx, 1)}원으로 원화 환산해 합산` : '환율을 아직 못 받아 미국 종목은 합계에서 빠짐') : ''}</div>`;
  box.innerHTML = `<div class="tbl-wrap home-tbl-wrap"><table class="home-tbl"><thead><tr>
    <th class="c-name">종목명<div class="s">보유 수량</div></th><th>총 수익<div class="s">평가손익</div></th><th>1주 가격<div class="s">평단가</div></th>
    <th>평가금액<div class="s">원금</div></th><th>일간 수익<div class="s">오늘 손익</div></th><th>적정주가<div class="s">현재가 대비</div></th><th class="c-flow">옵션 · 공매도 · 다크풀<div class="s">▲빨강 매수 우위 · ▼파랑 매도 우위</div></th><th class="c-info">정보</th><th class="c-chart">5일 가격 &amp; 거래량<div class="s">30분봉 · 점선=날짜 경계 · 왼쪽 희미한 막대=매물대</div></th><th></th></tr></thead>
    <tbody>${rows.join('')}</tbody></table></div>`;
  hs.forEach((h) => loadExtras(h.symbol, true));
  const f = $('.pf-edit', box);
  if (f) {
    f.querySelector('input').focus();
    f.onsubmit = (e) => {
      e.preventDefault();
      const shares = Math.max(0, +f.shares.value || 0), avg = Math.max(0, +f.avg.value || 0);
      setHoldings(holdings().map((h) => (h.symbol === f.dataset.sym ? { ...h, shares, avg } : h)));
      homeState.editing = null;
      paintPortfolio();
    };
    $('[data-cancel]', f).onclick = () => { homeState.editing = null; paintPortfolio(); };
  }
}

// ---------- 🌡 시장 온도 요약 카드 (3단계: 점수 + 지표별 신호 + 보유 종목 경고) ----------
const SIG = { green: '🟢', yellow: '🟡', red: '🔴' };
const SIG_KO = { green: '안정', yellow: '주의', red: '위험' };
const MACRO_SHORT = { t10y2y: '금리차', us10y: '10년물', us2y: '2년물', hy: '하이일드', walcl: '연준 자산', rrp: '역레포', tga: 'TGA', vix: 'VIX', dxy: '달러', cot_es: 'S&P500 COT', cot_nq: '나스닥 COT' };
// 레버리지·인버스 ETF: 대표 티커 + 이름에 2x/3x/Ultra/레버리지/인버스 등
const LEV_TICKERS = new Set('TQQQ SQQQ SOXL SOXS UPRO SPXU SPXL SPXS TNA TZA TECL TECS FNGU FNGD LABU LABD NVDL NVDX NVDD TSLL TSLQ TSLT TSLZ CONL MSTU MSTX MSTZ QLD QID SSO SDS USD ROM UVXY SVXY BITX ETHU YINN YANG FAS FAZ DPST NAIL GUSH ERX KORU WEBL BULZ AMDL AAPU GGLL AMZU METU MSFU'.split(' '));
const isLev = (sym) => LEV_TICKERS.has(sym) || /(\b[23]x\b|ultra|leveraged|레버리지|인버스|bull 3|bear 3|2배|3배)/i.test(`${homeState.Q[sym]?.name || ''} ${homeState.Q[sym]?.nameKo || ''}`);
function macroValueShort(m) {
  if (m.value == null) return '-';
  if (m.vunit === '계약') return (m.value > 0 ? '+' : '') + (m.value / 1000).toFixed(0) + 'K';
  const d = m.digits ?? 2;
  return m.value.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d }) + (m.vunit && !m.vunit.startsWith('%') ? m.vunit.replace(' ', '') : m.vunit || '');
}
/** 보유 종목 × 지표 신호 → 경고 목록 */
function holdingWarnings(d) {
  const hs = holdSyms();
  if (!hs.length || !d) return [];
  const S = Object.fromEntries(d.indicators.map((m) => [m.id, m]));
  const lvl = (id) => S[id]?.signal?.level;
  const out = [];
  const lev = hs.filter(isLev), kr = hs.filter(isKR), us = hs.filter((s) => !isKR(s));
  if (lev.length && (lvl('vix') === 'yellow' || lvl('vix') === 'red'))
    out.push({ level: lvl('vix'), syms: lev, text: `VIX ${S.vix.value.toFixed(1)} — 변동성이 크면 레버리지·인버스 ETF는 매일 재조정 때문에 지수가 제자리여도 손실이 쌓임(변동성 끌림). 비중·보유 기간 점검` });
  if (us.length && lvl('us10y') === 'red') out.push({ level: 'red', syms: us, text: `미 10년물 ${S.us10y.value.toFixed(2)}% — 금리 부담 구간. 성장주·기술주·나스닥 레버리지에 특히 역풍` });
  if (kr.length && (lvl('dxy') === 'red' || lvl('dxy') === 'yellow')) out.push({ level: lvl('dxy'), syms: kr, text: '강달러 — 외국인 자금이 빠져나가기 쉬워 한국 주식에 부담' });
  if (lvl('hy') === 'red') out.push({ level: 'red', syms: hs, text: '하이일드 스프레드 확대 — 신용 경색 신호. 부채 많은 기업·고위험 종목 비중 점검' });
  if (lvl('t10y2y') === 'red') out.push({ level: 'red', syms: hs, text: '장단기 금리 역전 — 경기침체 선행 신호 (보통 수개월~1년 이상 앞서 나타남)' });
  if (d.score?.level === 'red') out.push({ level: 'red', syms: hs, text: `시장 온도 ${d.score.value}점 — 위험회피 신호가 많음. 포트폴리오 전체 위험 점검` });
  return out;
}
function tempCardHtml(d, compact) {
  if (!d) return '<div class="loading">시장 온도 불러오는 중…</div>';
  const sc = d.score || {};
  const warns = holdingWarnings(d);
  const all = localStorage.getItem('mystock.temp.all') === '1';
  const NEG_N = 4, POS_N = 2, WARN_N = 1; // 접힌 상태에서 보이는 개수
  const short = (t) => String(t || '').split(' — ')[0];
  // 칩 = 신호·이름·값·짧은 판단 한 줄 / 자세한 판단·의미·기준은 툴팁 (폰은 누르면 표시)
  const chip = (m, extra) => {
    const lv = m.signal?.level || 'none';
    const tip = [`${MACRO_SHORT[m.id] || m.name} ${macroValueShort(m)}`, m.signal?.text && '판단: ' + m.signal.text, m.signal?.mean ? '의미: ' + m.signal.mean : !m.signal && '데이터 부족으로 신호 없음', m.rule && '기준: ' + m.rule].filter(Boolean).join('\n');
    return `<div class="sig-chip sig-${lv}${extra ? ' t-extra' : ''}" data-tip="${esc(tip)}"><span class="sc-dot">${m.signal ? SIG[lv] : '⚪'}</span><span class="sc-nm">${esc(MACRO_SHORT[m.id] || m.name)}</span><b class="sc-v">${esc(macroValueShort(m))}</b>${m.signal ? `<span class="sc-j">${esc(short(m.signal.text))}</span>` : ''}</div>`;
  };
  const ord = { red: 0, yellow: 1, none: 2 };
  const neg = d.indicators.filter((m) => m.signal?.level !== 'green').sort((a, b) => ord[a.signal?.level || 'none'] - ord[b.signal?.level || 'none']);
  const pos = d.indicators.filter((m) => m.signal?.level === 'green');
  const hidden = Math.max(0, neg.length - NEG_N) + Math.max(0, pos.length - POS_N) + (holdSyms().length ? Math.max(0, warns.length - WARN_N) : 0);
  const warnHtml = !holdSyms().length ? '<div class="tw muted">보유 종목을 추가하면 지표와 연결된 경고가 여기에 표시됩니다</div>'
    : warns.length ? warns.map((w, i) => `<div class="tw tw-${w.level}${i >= WARN_N ? ' t-extra' : ''}" data-tip="${esc(w.text + ' · 해당: ' + w.syms.map(shortCode).join(', '))}">${SIG[w.level]} <span class="tw-t">${esc(short(w.text))}</span> <span class="tw-syms">${w.syms.slice(0, 4).map((x) => `<a href="#/stock/${encodeURIComponent(x)}">${esc(shortCode(x))}</a>`).join('')}${w.syms.length > 4 ? `<span class="muted">+${w.syms.length - 4}</span>` : ''}</span></div>`).join('')
    : '<div class="tw tw-green">🟢 <span class="tw-t">보유 종목에 해당하는 경고 없음</span></div>';
  return `<div class="temp-wrap${all ? ' temp-all' : ''}"><div class="temp-top">
    <div class="temp-score sig-${sc.level || 'none'}">
      <div class="ts-row"><div class="ts-label">🌡 시장 온도</div><div class="ts-text" data-tip="${esc(sc.label || '')}">${sc.level ? SIG[sc.level] : ''} ${esc(short(sc.label))}</div></div>
      <div class="ts-val">${sc.value ?? '-'}<small>/100</small></div>
      <div class="ts-gauge"><i style="left:${sc.value ?? 50}%"></i></div>
      ${sc.comment ? `<div class="ts-comment" data-tip="${esc(sc.comment)}">${esc(sc.comment)}</div>` : ''}
      <div class="ts-count muted">🟢 ${sc.counts?.green ?? 0} · 🟡 ${sc.counts?.yellow ?? 0} · 🔴 ${sc.counts?.red ?? 0} (${sc.used}/${sc.total}개)</div>
    </div>
    <div class="temp-right">
      <div class="sig-split2">
        <div class="sig-col sig-col-neg"><div class="sc-head">⚠ 부정·주의 <b>${neg.length}</b></div><div class="chip-grid">${neg.map((m, i) => chip(m, i >= NEG_N)).join('') || '<div class="muted sc-empty">없음</div>'}</div></div>
        <div class="sig-col sig-col-pos"><div class="sc-head">✓ 긍정 <b>${pos.length}</b></div><div class="chip-grid one">${pos.map((m, i) => chip(m, i >= POS_N)).join('') || '<div class="muted sc-empty">없음</div>'}</div></div>
      </div>
      <div class="temp-warn"><span class="tw-title">💼 보유 종목 경고</span>${warnHtml}</div>
    </div></div>
    <div class="temp-foot">${hidden ? `<button class="temp-more" data-temp-more><span class="m-open">전체 보기 (+${hidden}) ▾</span><span class="m-close">접기 ▴</span></button>` : ''}
      <span class="mc-src">참고용 정보이며 매수·매도 추천이 아닙니다 · 칩에 마우스를 올리면(폰은 누르면) 자세한 의미 · ${compact ? '<a href="#/macro">지표별 자세히 보기 →</a> · ' : ''}<span data-tip="${esc('점수 기준: ' + (sc.rule || ''))}">점수 기준 ⓘ</span></span></div></div>`;
}
async function loadHomeMacro() {
  const box = $('#home-temp');
  if (!box) return;
  if (!homeState.macro) box.innerHTML = tempCardHtml(null);
  try {
    if (!homeState.macro || Date.now() - homeState.macroAt > 600000) { homeState.macro = await api('/api/macro'); homeState.macroAt = Date.now(); }
    paintHomeTemp();
  } catch (e) { if (!homeState.macro) box.innerHTML = `<div class="mc-err">시장 온도 불러오기 실패: ${esc(e.message)}</div>`; }
}
function paintHomeTemp() { const box = $('#home-temp'); if (box && homeState.macro) box.innerHTML = tempCardHtml(homeState.macro, true); }

function paintFavTable() {
  const box = $('#fav-table');
  if (!box) return;
  const list = watchlist(), Q = homeState.Q;
  $('#fav-sub').textContent = list.length ? `${list.length}종목 · 행 클릭=상세, ✕=삭제` : '';
  if (!list.length) return (box.innerHTML = '<div class="muted home-empty">아직 즐겨찾기가 없습니다. 오른쪽 위 칸이나 상단 검색에서 ☆ 를 눌러 추가하세요.</div>');
  box.innerHTML = `<div class="tbl-wrap home-tbl-wrap"><table class="home-tbl"><thead><tr>
    <th class="c-name">종목명<div class="s">영문명</div></th><th>현재가<div class="s">${state.fx ? '원화 환산' : ''}</div></th><th>일간 등락<div class="s">1주당</div></th>
    <th>적정주가<div class="s">현재가 대비</div></th><th class="c-flow">옵션 · 공매도 · 다크풀<div class="s">▲빨강 매수 우위 · ▼파랑 매도 우위</div></th><th class="c-info">정보</th><th class="c-chart">5일 가격 &amp; 거래량<div class="s">30분봉 · 점선=날짜 경계 · 왼쪽 희미한 막대=매물대</div></th><th></th></tr></thead><tbody>
    ${list.map((sym) => {
      const q = Q[sym] || {}, px = q.regularMarketPrice;
      return `<tr data-sym="${esc(sym)}">${nameCell(sym, q, esc(q.nameKo && q.name ? q.name : sym))}
        ${cell(cur(px, sym), isUSD(sym) ? krwText(px) || '' : '')}
        ${cell(arrow(q.regularMarketChange) + pct(q.regularMarketChangePercent), cur(q.regularMarketChange, sym, true), cls(q.regularMarketChange))}
        <td class="num c-fair" data-sym="${esc(sym)}" data-px="${px || ''}"><div class="sk-lines r"><i></i><i></i></div></td>
        <td class="c-flow" data-sym="${esc(sym)}"></td>${infoCell(sym)}<td class="c-chart" data-sym="${esc(sym)}"></td>
        <td class="c-act"><span data-rm="${esc(sym)}" title="즐겨찾기에서 빼기">✕</span></td></tr>`;
    }).join('')}</tbody></table></div>`;
  list.forEach((s) => loadExtras(s, true));
}

/** 홈 표 2개 갱신 (15초마다). 이름은 기존 호출부(toggleFav 등) 호환용 */
async function renderFavs() {
  if (homeState.editing) return; // 입력 중엔 다시 그리지 않음
  const syms = [...new Set([...holdSyms(), ...watchlist()])];
  if (syms.length) {
    try {
      const qs = await api('/api/quotes?symbols=' + encodeURIComponent(syms.join(',')));
      syms.forEach((s, i) => (homeState.Q[s] = qs[i] || homeState.Q[s] || {}));
    } catch {}
  }
  if (homeState.editing) return;
  paintPortfolio();
  paintFavTable();
  paintHomeTemp(); // 보유 종목 이름(레버리지 판별)이 들어오면 경고 다시 계산
}
function bindHomeTables() {
  for (const id of ['#pf-table', '#fav-table']) {
    $(id).onclick = (e) => {
      if (e.target.closest('.edit-row')) return;
      const d = e.target.dataset;
      if (d.edit) { homeState.editing = d.edit; return paintPortfolio(); }
      if (d.rm) {
        if (id === '#fav-table') return toggleFav(d.rm);
        if (!confirm(`${d.rm} 을(를) 보유 종목에서 뺄까요? (입력한 수량·평단가도 지워집니다)`)) return;
        removeHolding(d.rm);
        if (homeState.editing === d.rm) homeState.editing = null;
        return paintPortfolio();
      }
      const tr = e.target.closest('tr[data-sym]');
      if (tr) openStock(tr.dataset.sym);
    };
  }
}

// ---------- 홈: 지수 비교 ----------
// [심볼, 이름, 기본 표시 여부]
const HOME_SET = [
  ['^KS11', '코스피', true], ['^KQ11', '코스닥', true], ['^GSPC', 'S&P500', true], ['^IXIC', '나스닥', true], ['^SOX', '필라델피아 반도체', true],
  ['^DJI', '다우', false], ['^RUT', '러셀2000', false], ['^KS200', '코스피200', false], ['^N225', '니케이225', false],
];
const HOME_KEY = 'mystock.homeIdx';
const homeOn = () => {
  const saved = JSON.parse(localStorage.getItem(HOME_KEY) || 'null');
  return new Set(saved || HOME_SET.filter((x) => x[2]).map((x) => x[0]));
};
const home = { chart: null, lines: {}, trends: {}, marks: {}, bbs: {}, showBB: localStorage.getItem('mystock.bb.home') === '1', data: {}, interval: '1d', showTrend: localStorage.getItem('mystock.trend.home') === '1' };
const HOME_WINDOW = { '1d': 250, '1wk': 260, '1mo': 120 }; // 일봉 1년, 주봉 5년, 월봉 10년
const HOME_RANGE = { '1d': '1y', '1wk': '5y', '1mo': '10y' }; // 위 봉 개수만큼만 서버에 요청 (속도)

async function openHome(interval = home.interval) {
  clearTimers();
  history.replaceState(null, '', '#/');
  state.symbol = null;
  home.interval = interval;
  show('home-view');
  renderFavs();
  loadHomeMacro();
  state.timers.push(setInterval(renderFavs, 15000), setInterval(loadHomeMacro, 600000));
  $$('#home-intervals button').forEach((b) => b.classList.toggle('active', b.dataset.i === interval));
  $('#home-trend').classList.toggle('active', home.showTrend);
  const on = homeOn();
  home.chart = makeChart($('#home-chart'));
  home.lines = {};
  home.trends = {};
  home.marks = {};
  home.bbs = {};
  $('#home-bb').classList.toggle('active', home.showBB);
  const pf = { type: 'custom', formatter: (v) => (v > 0 ? '+' : '') + v.toFixed(1) + '%' };
  const res = await Promise.all(HOME_SET.map(([s]) => api(`/api/chart?symbol=${encodeURIComponent(s)}&interval=${interval}&range=${HOME_RANGE[interval]}`).catch(() => null)));
  if (state.symbol) return;
  res.forEach((r, i) => {
    const [sym, name] = HOME_SET[i];
    if (!r || !r.candles.length) return;
    // 표시 구간 첫 봉 = 0% 기준으로 수익률 환산
    const c = r.candles.slice(-HOME_WINDOW[interval]);
    const base = c[0].close;
    const pts = c.map((x) => ({ time: x.time, value: (x.close / base - 1) * 100 }));
    home.data[sym] = pts;
    const color = PALETTE[i % PALETTE.length];
    const s = home.chart.addSeries(LC.LineSeries, { color, lineWidth: 2, priceLineVisible: false, title: name, priceFormat: pf, visible: on.has(sym) });
    s.setData(pts);
    home.lines[sym] = s;
  });
  if (home.showTrend) drawHomeTrends();
  if (home.showBB) drawHomeBB();
  home.chart.timeScale().fitContent();
  renderHomeLegend();
}
function drawHomeTrends() {
  const on = homeOn();
  const pf = { type: 'custom', formatter: (v) => v.toFixed(1) + '%' };
  HOME_SET.forEach(([sym], i) => {
    if (!home.data[sym] || !on.has(sym)) return;
    home.trends[sym] = drawTrend(home.chart, home.data[sym], home.interval, { color: PALETTE[i % PALETTE.length], pf, channel: false, hlines: false });
    home.marks[sym] = addObosMarkers(home.lines[sym], home.data[sym]);
  });
}
function drawHomeBB() {
  const on = homeOn();
  const pf = { type: 'custom', formatter: (v) => v.toFixed(1) + '%' };
  HOME_SET.forEach(([sym], i) => {
    if (!home.data[sym] || !on.has(sym)) return;
    home.bbs[sym] = drawBoll(home.chart, home.data[sym], { color: PALETTE[i % PALETTE.length], pf });
  });
}
function clearHomeBB() {
  for (const list of Object.values(home.bbs)) list.forEach((x) => home.chart.removeSeries(x));
  home.bbs = {};
}
function clearHomeTrends() {
  for (const list of Object.values(home.trends)) list.forEach((s) => home.chart.removeSeries(s));
  for (const m of Object.values(home.marks)) m.setMarkers([]);
  home.trends = {};
  home.marks = {};
}
function renderHomeLegend() {
  const on = homeOn();
  $('#home-legend').innerHTML =
    HOME_SET.map(([sym, n], i) => {
      const c = PALETTE[i % PALETTE.length];
      const active = on.has(sym);
      return `<span class="cchip idx-toggle" data-sym="${sym}" style="border-color:${c};${active ? `background:${c};color:#000` : `color:${c};opacity:.55`}">${active ? '✓ ' : ''}${ko(n)}</span>`;
    }).join('') + '<span>· 클릭해서 지수 켜기/끄기 · 세로축 = 표시 구간 첫 봉 대비 수익률(%)</span>';
  $$('.idx-toggle').forEach((el) => (el.onclick = () => {
    const set = homeOn();
    set.has(el.dataset.sym) ? set.delete(el.dataset.sym) : set.add(el.dataset.sym);
    localStorage.setItem(HOME_KEY, JSON.stringify([...set]));
    home.lines[el.dataset.sym]?.applyOptions({ visible: set.has(el.dataset.sym) });
    if (home.showTrend) { clearHomeTrends(); drawHomeTrends(); }
    if (home.showBB) { clearHomeBB(); drawHomeBB(); }
    renderHomeLegend();
  }));
}

// ---------- 카테고리 ----------
// 카테고리 겹쳐보기: 나라별 시총 상위 7종목(대표 종목 우선) + 카테고리 평균(동일가중, 흰 굵은 선)
// 색은 CVD 검증된 7색 순서 고정 (8색 초과 금지 규칙)
const THEME_COLORS = ['#338ced', '#e76624', '#00a888', '#eb6263', '#9887ef', '#0aac23', '#e24d8b'];
const THEME_N = 7;
const themeView = { interval: '1d', charts: {}, lines: {}, hidden: new Set() };
function pickThemeMembers(t, country) {
  const list = t.members.filter((m) => m.country === country && m.quote?.regularMarketPrice);
  const cap = (m) => m.quote?.marketCap || 0;
  return [...list.filter((m) => m.curated).sort((a, b) => cap(b) - cap(a)), ...list.filter((m) => !m.curated).sort((a, b) => cap(b) - cap(a))].slice(0, THEME_N);
}
async function drawThemeCharts(t) {
  const interval = themeView.interval;
  $$('#th-int button').forEach((b) => b.classList.toggle('active', b.dataset.i === interval));
  const pf = { type: 'custom', formatter: (v) => (v > 0 ? '+' : '') + v.toFixed(1) + '%' };
  for (const country of ['KR', 'US']) {
    const el = $(`#th-chart-${country}`);
    const leg = $(`#th-leg-${country}`);
    const mem = pickThemeMembers(t, country);
    if (!mem.length) { el.innerHTML = '<div class="muted" style="padding:30px">이 카테고리에 해당 나라 종목이 없습니다</div>'; leg.innerHTML = ''; continue; }
    el.innerHTML = '<div class="loading">차트 불러오는 중…</div>';
    const res = await Promise.all(mem.map((m) => api(`/api/chart?symbol=${encodeURIComponent(m.symbol)}&interval=${interval}&range=${HOME_RANGE[interval]}`).catch(() => null)));
    if (themeView.id !== t.id || themeView.interval !== interval) return;
    const chart = makeChart(el);
    themeView.charts[country] = chart;
    const series = [];
    const sum = new Map();
    res.forEach((r, i) => {
      if (!r?.candles?.length) return;
      const c = r.candles.slice(-HOME_WINDOW[interval]);
      const base = c[0].close;
      const pts = c.map((x) => ({ time: x.time, value: (x.close / base - 1) * 100 }));
      for (const p of pts) { const s = sum.get(p.time) || [0, 0]; sum.set(p.time, [s[0] + p.value, s[1] + 1]); }
      const m = mem[i];
      const name = m.quote?.nameKo || (m.name.length > 14 ? m.code : m.name);
      const s = chart.addSeries(LC.LineSeries, { color: THEME_COLORS[i], lineWidth: 2, priceLineVisible: false, lastValueVisible: false, priceFormat: pf, visible: !themeView.hidden.has(m.symbol) });
      s.setData(pts);
      themeView.lines[m.symbol] = s;
      series.push({ sym: m.symbol, name, color: THEME_COLORS[i], last: pts[pts.length - 1].value });
    });
    // 평균: 그 시점에 데이터가 있는 종목만 평균 (상장일이 다른 종목 대비)
    const avg = [...sum.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([time, [s, n]]) => ({ time, value: s / n }));
    const avgKey = 'avg-' + country;
    if (avg.length) {
      const s = chart.addSeries(LC.LineSeries, { color: '#ffffff', lineWidth: 4, priceLineVisible: false, title: '카테고리 평균', priceFormat: pf, visible: !themeView.hidden.has(avgKey) });
      s.setData(avg);
      themeView.lines[avgKey] = s;
    }
    chart.timeScale().fitContent();
    const avgLast = avg[avg.length - 1]?.value;
    const chip = (key, color, label, last, thick) => {
      const on = !themeView.hidden.has(key);
      return `<span class="cchip th-toggle" data-key="${esc(key)}" style="border-color:${color};${on ? `background:${color};color:#000` : `color:${color};opacity:.5`}${thick ? ';font-weight:700' : ''}">${on ? '✓ ' : ''}${esc(label)} <span class="${on ? '' : cls(last)}">${last != null ? pct(last, 1) : ''}</span></span>`;
    };
    leg.innerHTML = chip(avgKey, '#ffffff', '카테고리 평균', avgLast, true) + series.sort((a, b) => b.last - a.last).map((s) => chip(s.sym, s.color, s.name, s.last)).join('');
    $$('.th-toggle', leg).forEach((c) => (c.onclick = () => {
      const k = c.dataset.key;
      themeView.hidden.has(k) ? themeView.hidden.delete(k) : themeView.hidden.add(k);
      themeView.lines[k]?.applyOptions({ visible: !themeView.hidden.has(k) });
      const on = !themeView.hidden.has(k);
      const color = c.style.borderColor;
      c.style.background = on ? color : '';
      c.style.color = on ? '#000' : color;
      c.style.opacity = on ? 1 : 0.5;
      c.firstChild.textContent = (on ? '✓ ' : '') + c.firstChild.textContent.replace(/^✓ /, '');
    }));
  }
}

// ---------- 카테고리 (8차 디자인) ----------
// 목록 화면(#/themes): 카드 그리드, 오늘 대표 종목 평균 등락률 순 / 상세 화면(#/theme/id): 요약 + 수익률 비교 차트 + 종목 순위 목록
const themeSum = { v: null, at: 0 };
async function loadThemeSummary(force) {
  if (!force && themeSum.v && Date.now() - themeSum.at < 120000) return themeSum.v;
  try { themeSum.v = await api('/api/themes/summary'); themeSum.at = Date.now(); } catch {}
  return themeSum.v;
}
const chgPill = (v, d = 2) => `<span class="pill ${cls(v)}">${v == null ? '-' : `${v > 0 ? '+' : ''}${v.toFixed(d)}%`}</span>`;
const AVATAR_COLORS = ['#3182f6', '#f04452', '#00a888', '#e76624', '#9887ef', '#e24d8b', '#0aac23', '#f5a524'];
function avatar(name, sym) {
  let h = 0;
  for (const ch of sym) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const c = AVATAR_COLORS[h % AVATAR_COLORS.length];
  const t = (name || sym).replace(/^\(주\)/, '').trim().charAt(0).toUpperCase();
  return `<span class="avatar" style="background:${c}22;color:${c}">${esc(t)}</span>`;
}
// 상승(빨강)·하락(파랑) 비율 막대
const upDownBar = (up, down) => {
  const n = up + down || 1;
  return `<div class="ud-bar"><i class="u" style="width:${(up / n) * 100}%"></i><i class="d" style="width:${(down / n) * 100}%"></i></div><div class="ud-txt"><span class="up">상승 ${up}</span><span class="down">하락 ${down}</span></div>`;
};

async function renderThemes() {
  const ul = $('#themes');
  const paint = (list, sum) => {
    const S = new Map((sum || []).map((x) => [x.id, x]));
    ul.innerHTML = `<li class="th-all" data-all="1"><span class="th-ic">🗂️</span><span class="th-nm">전체 카테고리</span><span class="sub">›</span></li>` + list.map((t) => {
      const s = S.get(t.id);
      return `<li data-id="${t.id}"><span class="th-ic">${t.icon || '📁'}</span><span class="th-nm">${esc(t.name)}</span><span class="sub ${s ? cls(s.avg) : ''}">${s?.avg != null ? pct(s.avg) : ''}</span></li>`;
    }).join('');
    $$('#themes li').forEach((li) => (li.onclick = () => (li.dataset.all ? openThemes() : openTheme(li.dataset.id))));
    const cur = location.hash.split('/');
    $$('#themes li').forEach((li) => li.classList.toggle('active', cur[1] === 'theme' ? li.dataset.id === cur[2] : cur[1] === 'themes' && !!li.dataset.all));
  };
  const list = await api('/api/themes');
  paint(list, themeSum.v);
  const sum = await loadThemeSummary();
  paint(list, sum);
}

// 카테고리 순위: 일간·주간·월간 × 수익률·거래량 변화·수급 (/api/themes/flows, 30분 캐시)
const themeFlow = { v: null, at: 0 };
async function loadThemeFlows() {
  if (themeFlow.v && Date.now() - themeFlow.at < 1800000) return themeFlow.v;
  try { themeFlow.v = await api('/api/themes/flows'); themeFlow.at = Date.now(); } catch (e) { themeFlow.err = e.message; }
  return themeFlow.v;
}
const RANK_P = { d: '일간', w: '주간', m: '월간' };
const RANK_M = { ret: '수익률', vol: '거래량', flow: '수급' };
const RANK_NOTE = {
  ret: '기간 시작 종가 대비 대표 종목 평균 수익률 (일간 = 전 거래일 대비, 주간 = 5거래일, 월간 = 21거래일)',
  vol: '기간 하루 평균 거래량이 평소(직전 20거래일, 월간은 직전 21거래일)보다 몇 % 많은지 · 늘었다고 좋은 것도 나쁜 것도 아님 (관심이 몰림)',
  flow: '🇰🇷 한국 = 외국인+기관 순매수 금액 합계 (실제, 네이버) · 🇺🇸 미국 = 투자자별 매매가 공개되지 않아 "자금 유입 추정"(오른 날 거래대금 +, 내린 날 − 합계 ÷ 전체 거래대금)',
};
const eok = (v) => { const a = Math.abs(v) / 1e8; return (v > 0 ? '+' : v < 0 ? '−' : '') + (a >= 10000 ? (a / 10000).toFixed(2) + '조' : Math.round(a).toLocaleString() + '억'); };
function rankListHtml(rows, metric, cty) {
  // rows: [{t, val, sub}] 이미 정렬됨
  const max = Math.max(...rows.map((r) => Math.abs(r.val)), 1e-9);
  return rows.map((r, i) => {
    const w = (Math.abs(r.val) / max) * 50;
    const c = metric === 'vol' ? (r.val >= 0 ? 'vol-up' : 'vol-dn') : r.val >= 0 ? 'up' : 'down';
    const main = metric === 'flow' && cty === 'KR' ? eok(r.net) : `${r.val > 0 ? '+' : ''}${r.val.toFixed(metric === 'vol' ? 0 : 2)}%`;
    return `<div class="rk-row" data-id="${r.t.id}"><span class="rk-no">${i + 1}</span><span class="rk-ic">${r.t.icon}</span><span class="rk-name">${esc(r.t.name)}</span>
      <span class="rk-bar"><i class="${c}" style="${r.val >= 0 ? 'left:50%' : `right:50%`};width:${w}%"></i></span>
      <span class="rk-val ${metric === 'vol' ? '' : cls(r.val)}">${main}${r.sub ? `<small>${r.sub}</small>` : ''}</span></div>`;
  }).join('') || '<div class="muted">데이터 없음</div>';
}
function paintThemeRank() {
  const box = $('#th-rank');
  if (!box) return;
  const f = themeFlow.v;
  if (!f) { box.innerHTML = themeFlow.err ? `<div class="mc-err">카테고리 순위 불러오기 실패: ${esc(themeFlow.err)}</div>` : '<div class="loading">카테고리 순위 계산 중… (처음 한 번 수십 초)</div>'; return; }
  const p = localStorage.getItem('mystock.rank.p') || 'w';
  const met = localStorage.getItem('mystock.rank.m') || 'ret';
  const mode = localStorage.getItem('mystock.themes.mode') || 'avg';
  const cty = { avg: 'ALL', avgKR: 'KR', avgUS: 'US' }[mode] || 'ALL';
  const build = (c) => {
    const rows = f.themes.map((t) => {
      const x = t[p]?.[c];
      if (!x || !x.n) return null;
      let val = x[met];
      if (met === 'flow' && c === 'ALL') return null;
      if (val == null) return null;
      const sub = met === 'flow' ? (c === 'KR' ? `거래대금의 ${val > 0 ? '+' : ''}${val.toFixed(1)}%` : '추정') : '';
      // 한국 수급은 금액 순으로 정렬
      return { t, val, net: x.net, key: met === 'flow' && c === 'KR' ? x.net : val, sub };
    }).filter(Boolean).sort((a, b) => b.key - a.key);
    if (met === 'flow' && c === 'KR') { const mx = Math.max(...rows.map((r) => Math.abs(r.net)), 1); rows.forEach((r) => (r.val = (r.net / mx) * 100)); }
    return rows;
  };
  const lists = met === 'flow' && cty === 'ALL'
    ? `<div class="rk-two"><div><div class="rk-cap">🇰🇷 한국 · 외국인+기관 순매수</div>${rankListHtml(build('KR'), met, 'KR')}</div><div><div class="rk-cap">🇺🇸 미국 · 자금 유입 추정</div>${rankListHtml(build('US'), met, 'US')}</div></div>`
    : `${met === 'flow' ? `<div class="rk-cap">${cty === 'KR' ? '🇰🇷 한국 · 외국인+기관 순매수' : '🇺🇸 미국 · 자금 유입 추정'}</div>` : ''}${rankListHtml(build(cty), met, cty)}`;
  box.innerHTML = `<div class="rk-head"><h2>카테고리 순위</h2>
      <div class="rk-ctrls"><div class="btn-group" id="rk-p">${Object.entries(RANK_P).map(([k, n]) => `<button data-k="${k}" class="${k === p ? 'active' : ''}">${n}</button>`).join('')}</div>
      <div class="btn-group" id="rk-m">${Object.entries(RANK_M).map(([k, n]) => `<button data-k="${k}" class="${k === met ? 'active' : ''}">${n}</button>`).join('')}</div></div></div>
    <div class="muted rk-sub">${RANK_P[p]} ${RANK_M[met]} 높은 순 · ${{ ALL: '한국+미국', KR: '한국', US: '미국' }[cty]} 대표 종목 기준 (위 전체/한국/미국 버튼으로 전환)</div>
    ${lists}
    <div class="mc-src">${esc(RANK_NOTE[met])} · 기준 ${new Date(f.updatedAt).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })} (30분마다 갱신) · 참고용 정보이며 매수·매도 추천이 아닙니다</div>`;
  $$('#rk-p button', box).forEach((b) => (b.onclick = () => { localStorage.setItem('mystock.rank.p', b.dataset.k); paintThemeRank(); }));
  $$('#rk-m button', box).forEach((b) => (b.onclick = () => { localStorage.setItem('mystock.rank.m', b.dataset.k); paintThemeRank(); }));
  $$('.rk-row', box).forEach((r) => (r.onclick = () => openTheme(r.dataset.id)));
}

async function openThemes() {
  clearTimers();
  history.replaceState(null, '', '#/themes');
  state.symbol = null;
  show('theme-view');
  $$('#themes li').forEach((li) => li.classList.toggle('active', !!li.dataset.all));
  themeView.id = null;
  const v = $('#theme-view');
  const mode = localStorage.getItem('mystock.themes.mode') || 'avg';
  v.innerHTML = `<div class="th-hub-head"><div><h1>카테고리</h1><div class="muted">오늘 많이 오른 순서 · 카테고리별 대표 종목의 평균 등락률</div></div>
    <div class="btn-group" id="th-mode"><button data-m="avg">전체</button><button data-m="avgKR">🇰🇷 한국</button><button data-m="avgUS">🇺🇸 미국</button></div></div>
    <div class="card th-rank-card" id="th-rank"><div class="loading">카테고리 순위 계산 중…</div></div>
    <h2 class="th-sub-title">오늘 카테고리</h2>
    <div id="th-grid" class="th-grid"><div class="loading">카테고리 시세 계산 중…</div></div>`;
  const paint = (m) => {
    localStorage.setItem('mystock.themes.mode', m);
    paintThemeRank();
    $$('#th-mode button', v).forEach((b) => b.classList.toggle('active', b.dataset.m === m));
    const sum = themeSum.v || [];
    const rows = [...sum].sort((a, b) => (b[m] ?? -999) - (a[m] ?? -999));
    $('#th-grid', v).innerHTML = rows.map((t, i) => `<div class="th-card" data-id="${t.id}">
      <div class="thc-top"><span class="thc-ic">${t.icon}</span><span class="thc-rank">${i + 1}</span></div>
      <div class="thc-name">${esc(t.name)}</div><div class="thc-desc">${esc(t.desc)}</div>
      <div class="thc-chg ${cls(t[m])}">${t[m] == null ? '<span class="muted">해당 종목 없음</span>' : `${t[m] > 0 ? '+' : ''}${t[m].toFixed(2)}%`}</div>
      ${upDownBar(t.up, t.down)}
      <div class="thc-top3">${t.top.map((x) => `<span>${esc(x.name.length > 9 ? x.name.slice(0, 9) + '…' : x.name)} <b class="${cls(x.ch)}">${pct(x.ch, 1)}</b></span>`).join('')}</div></div>`).join('') || '<div class="muted">불러오지 못했습니다</div>';
    $$('.th-card', v).forEach((c) => (c.onclick = () => openTheme(c.dataset.id)));
  };
  $$('#th-mode button', v).forEach((b) => (b.onclick = () => paint(b.dataset.m)));
  loadThemeFlows().then(() => location.hash === '#/themes' && paintThemeRank());
  await loadThemeSummary();
  if (location.hash !== '#/themes') return;
  paint(mode);
  renderThemes();
  state.timers.push(setInterval(async () => { await loadThemeSummary(true); if (location.hash === '#/themes') paint(localStorage.getItem('mystock.themes.mode') || 'avg'); }, 120000));
}

async function openTheme(id) {
  clearTimers();
  history.replaceState(null, '', `#/theme/${id}`);
  state.symbol = null;
  show('theme-view');
  $$('#themes li').forEach((li) => li.classList.toggle('active', li.dataset.id === id));
  const v = $('#theme-view');
  v.innerHTML = '<div class="loading">불러오는 중…</div>';
  themeView.id = id;
  themeView.lines = {};
  const ls = { country: localStorage.getItem('mystock.theme.country') || 'ALL', sort: localStorage.getItem('mystock.theme.sort') || 'cap' };
  let first = true, T = null;
  const SORTS = { cap: ['시가총액순', (q) => q.marketCap || 0], up: ['상승률순', (q) => q.regularMarketChangePercent ?? -999], down: ['하락률순', (q) => -(q.regularMarketChangePercent ?? 999)], vol: ['거래량순', (q) => q.regularMarketVolume || 0] };
  const paintList = () => {
    const box = $('#th-list', v);
    if (!box || !T) return;
    $$('#th-cty button', v).forEach((b) => b.classList.toggle('active', b.dataset.c === ls.country));
    $$('#th-sort button', v).forEach((b) => b.classList.toggle('active', b.dataset.s === ls.sort));
    // 시가총액은 나라별 통화가 달라 원화로 맞춰 비교
    const capKrw = (m) => (m.country === 'US' ? (m.quote?.marketCap || 0) * (state.fx || 1300) : m.quote?.marketCap || 0);
    const key = ls.sort === 'cap' ? (m) => capKrw(m) : (m) => SORTS[ls.sort][1](m.quote || {});
    const list = T.members.filter((m) => m.quote?.regularMarketPrice && (ls.country === 'ALL' || m.country === ls.country)).sort((a, b) => key(b) - key(a));
    box.innerHTML = list.length ? list.map((m, i) => {
      const q = m.quote || {};
      const nm = q.nameKo || m.name;
      return `<div class="srow" data-sym="${esc(m.symbol)}">
        <span class="sr-rank">${i + 1}</span>${avatar(nm, m.symbol)}
        <div class="sr-name"><div class="m">${esc(nm)}</div><div class="s">${m.country === 'KR' ? '🇰🇷' : '🇺🇸'} ${esc(m.code)} · ${esc(m.market)}${m.curated ? ' · <span class="tag">대표</span>' : ''}${ls.sort === 'vol' ? ` · 거래량 ${fmtBig(q.regularMarketVolume)}` : ls.sort === 'cap' ? ` · 시총 ${m.country === 'KR' ? fmtBig(q.marketCap, true) : '$' + fmtBig(q.marketCap)}` : ''}</div></div>
        <div class="sr-px"><div class="m">${m.country === 'US' ? '$' + fmtPrice(q.regularMarketPrice, m.symbol) : fmtPrice(q.regularMarketPrice, m.symbol) + '원'}</div>${chgPill(q.regularMarketChangePercent)}</div>
        <span class="fav-star sr-star" data-fav="${esc(m.symbol)}" title="즐겨찾기">${watchlist().includes(m.symbol) ? '★' : '☆'}</span></div>`;
    }).join('') : '<div class="muted home-empty">이 나라에는 해당 종목이 없습니다</div>';
  };
  const render = async () => {
    const t = await api('/api/theme?id=' + id);
    if (themeView.id !== id) return;
    T = t;
    const cur = t.members.filter((m) => m.curated && m.quote?.regularMarketChangePercent != null);
    const avg = (a) => (a.length ? a.reduce((s, m) => s + m.quote.regularMarketChangePercent, 0) / a.length : null);
    const aAll = avg(cur), aKR = avg(cur.filter((m) => m.country === 'KR')), aUS = avg(cur.filter((m) => m.country === 'US'));
    const up = cur.filter((m) => m.quote.regularMarketChangePercent > 0).length, down = cur.filter((m) => m.quote.regularMarketChangePercent < 0).length;
    const hasKR = t.members.some((m) => m.country === 'KR'), hasUS = t.members.some((m) => m.country === 'US');
    if (first) {
      first = false;
      if (!hasKR && ls.country === 'KR') ls.country = 'ALL';
      if (!hasUS && ls.country === 'US') ls.country = 'ALL';
      themeView.chartCountry = hasKR ? (localStorage.getItem('mystock.theme.chart') === 'US' && hasUS ? 'US' : 'KR') : 'US';
      v.innerHTML = `<a class="th-back" href="#/themes">‹ 전체 카테고리</a>
      <div class="card th-hero">
        <div class="thh-left"><span class="thh-ic">${t.icon}</span><div><h1>${esc(t.name)}</h1><div class="muted">${esc(t.desc)}</div></div></div>
        <div class="thh-stats" id="thh-stats"></div>
      </div>
      <div class="card"><div class="th-sec-head"><h2>수익률 비교</h2>
        <div class="th-ctl"><div class="btn-group" id="th-cc">${hasKR ? '<button data-c="KR">🇰🇷 한국</button>' : ''}${hasUS ? '<button data-c="US">🇺🇸 미국</button>' : ''}</div>
        <div class="btn-group" id="th-int"><button data-i="1d">1년</button><button data-i="1wk">5년</button><button data-i="1mo">10년</button></div></div></div>
        <div class="muted th-note">시가총액 상위 ${THEME_N}종목(대표 종목 우선) · 흰 굵은 선 = 카테고리 평균 · 아래 이름을 눌러 켜기/끄기</div>
        <div class="th-cbox" data-c="KR"><div id="th-chart-KR" class="chart th-chart"></div><div id="th-leg-KR" class="legend"></div></div>
        <div class="th-cbox" data-c="US"><div id="th-chart-US" class="chart th-chart"></div><div id="th-leg-US" class="legend"></div></div>
      </div>
      <div class="card"><div class="th-sec-head"><h2>종목 <span class="muted" id="th-count"></span></h2>
        <div class="th-ctl"><div class="btn-group" id="th-cty"><button data-c="ALL">전체</button>${hasKR ? '<button data-c="KR">한국</button>' : ''}${hasUS ? '<button data-c="US">미국</button>' : ''}</div>
        <div class="btn-group" id="th-sort">${Object.entries(SORTS).map(([k, [l]]) => `<button data-s="${k}">${l}</button>`).join('')}</div></div></div>
        <div id="th-list" class="slist"></div>
        <div class="muted th-note" style="margin-top:12px">대표 종목은 server/themes.json 에서 편집 · 한국 종목은 업종·주요제품 키워드로 자동 편입</div></div>`;
      const showCountry = (c) => {
        themeView.chartCountry = c;
        localStorage.setItem('mystock.theme.chart', c);
        $$('#th-cc button', v).forEach((b) => b.classList.toggle('active', b.dataset.c === c));
        $$('.th-cbox', v).forEach((b) => b.classList.toggle('hidden', b.dataset.c !== c));
        setTimeout(() => themeView.charts[c]?.timeScale().fitContent(), 50);
      };
      $$('#th-cc button', v).forEach((b) => (b.onclick = () => showCountry(b.dataset.c)));
      showCountry(themeView.chartCountry);
      $$('#th-int button', v).forEach((b) => (b.onclick = () => { themeView.interval = b.dataset.i; drawThemeCharts(t); }));
      $$('#th-cty button', v).forEach((b) => (b.onclick = () => { ls.country = b.dataset.c; localStorage.setItem('mystock.theme.country', ls.country); paintList(); }));
      $$('#th-sort button', v).forEach((b) => (b.onclick = () => { ls.sort = b.dataset.s; localStorage.setItem('mystock.theme.sort', ls.sort); paintList(); }));
      $('#th-list', v).onclick = (e) => {
        if (e.target.dataset.fav) { toggleFav(e.target.dataset.fav); e.target.textContent = watchlist().includes(e.target.dataset.fav) ? '★' : '☆'; return; }
        const r = e.target.closest('.srow');
        if (r) openStock(r.dataset.sym);
      };
      drawThemeCharts(t);
    }
    const stat = (label, val) => `<div class="thh-stat"><div class="l">${label}</div><div class="v ${cls(val)}">${val == null ? '-' : `${val > 0 ? '+' : ''}${val.toFixed(2)}%`}</div></div>`;
    $('#thh-stats', v).innerHTML = `${stat('오늘 평균', aAll)}${hasKR ? stat('🇰🇷 한국', aKR) : ''}${hasUS ? stat('🇺🇸 미국', aUS) : ''}<div class="thh-ud">${upDownBar(up, down)}<div class="muted thh-cap">대표 종목 ${cur.length}개 기준</div></div>`;
    $('#th-count', v).textContent = `${t.members.filter((m) => m.quote?.regularMarketPrice).length}개`;
    paintList();
  };
  await render();
  state.timers.push(setInterval(render, 30000));
}

// ---------- 종목 ----------
async function openStock(sym) {
  clearTimers();
  history.replaceState(null, '', `#/stock/${encodeURIComponent(sym)}/${state.tab}`);
  state.symbol = sym;
  state.compare = [];
  state.fair = null;
  state.seenFilings = new Set();
  show('stock-view');
  $$('#themes li').forEach((li) => li.classList.remove('active'));
  $$('#watchlist li').forEach((li) => li.classList.toggle('active', li.dataset.sym === sym));
  $('#compare-chips').innerHTML = '';
  $('#s-name').textContent = sym;
  const us = !isKR(sym) && !sym.startsWith('^K');
  $$('.us-only').forEach((b) => b.classList.toggle('hidden', !us));
  if (!us && state.interval === '5m') state.interval = '1d';
  $$('#intervals button').forEach((b) => b.classList.toggle('active', b.dataset.i === state.interval));

  await refreshQuote();
  loadChart();
  openTab(state.tab);
  // 공시는 탭과 무관하게 백그라운드 확인
  pollFilings(true);
  state.timers.push(setInterval(refreshQuote, 5000));
  state.timers.push(setInterval(() => pollFilings(false), 60000));
  state.timers.push(setInterval(() => state.interval === '5m' && loadChart(true), 30000));
}

async function refreshQuote() {
  const sym = state.symbol;
  const s = await api('/api/stock?symbol=' + encodeURIComponent(sym)).catch(() => null);
  if (!s || sym !== state.symbol) return;
  state.stock = s;
  const q = s.quote || {};
  $('#s-name').innerHTML = withKo(s.name !== sym ? s.name : q.shortName || q.longName || sym, s.nameKo);
  $('#s-code').textContent = s.code;
  $('#s-market').textContent = s.market + (s.industry || s.industryKo ? ` · ${s.industry || s.industryKo}` : '');
  $('#s-themes').innerHTML = (s.themes || []).map((t) => `<span class="chip">${esc(t)}</span>`).join('');
  $('#star').textContent = watchlist().includes(sym) ? '★' : '☆';
  $('#s-price').innerHTML = isUSD(sym) ? `$${fmtPrice(q.regularMarketPrice, sym)}<span class="krw big">(${krwText(q.regularMarketPrice)} · 환율 ${fmtNum(state.fx, 1)}원)</span>` : fmtPrice(q.regularMarketPrice, sym);
  $('#s-price').className = 'price ' + cls(q.regularMarketChange);
  $('#s-change').innerHTML = `<span class="${cls(q.regularMarketChange)}">${q.regularMarketChange > 0 ? '▲' : q.regularMarketChange < 0 ? '▼' : ''} ${money(Math.abs(q.regularMarketChange), sym)} (${pct(q.regularMarketChangePercent)})</span>`;
  const STATE_KO = { PRE: '프리장', PREPRE: '장전', REGULAR: '정규장', POST: '애프터장', POSTPOST: '장마감', CLOSED: '장마감' };
  $('#s-state').textContent = STATE_KO[q.marketState] || q.marketState || '';
  // 프리/애프터/데이장/NXT
  const seg = (label, color, p, c, t) =>
    p ? `<span class="seg"><b style="color:${color}">${label}</b>${money(p, sym)} <span class="${cls(c)}">${pct(c)}</span> <span class="muted">${t ? dateKST(t) : ''}</span></span>` : '';
  let ext = '';
  ext += seg('데이장', 'var(--day)', q.overnightMarketPrice, q.overnightMarketChangePercent, q.overnightMarketTime);
  // 네이버 해외주식 시간외 시세 (데이장/프리/애프터) — Yahoo 에 없는 세션만 보충
  const nv = q.naverOver;
  if (nv) {
    const t = String(nv.session || '').toUpperCase();
    const kind = /OVERNIGHT|DAY/.test(t) ? ['데이장', 'var(--day)', 'overnightMarketPrice'] : /PRE/.test(t) ? ['프리장', 'var(--pre)', 'preMarketPrice'] : /AFTER|POST/.test(t) ? ['애프터장', 'var(--post)', 'postMarketPrice'] : ['시간외', 'var(--post)', '_'];
    if (!q[kind[2]]) ext += `<span class="seg"><b style="color:${kind[1]}">${kind[0]}</b>${money(nv.price, sym)} <span class="${cls(nv.changePercent)}">${pct(nv.changePercent)}</span> <span class="muted">네이버</span></span>`;
  }
  ext += seg('프리장', 'var(--pre)', q.preMarketPrice, q.preMarketChangePercent, q.preMarketTime);
  ext += seg('애프터장', 'var(--post)', q.postMarketPrice, q.postMarketChangePercent, q.postMarketTime);
  if (q.nxt) ext += `<span class="seg"><b style="color:var(--post)">${ko('NXT')}</b>${fmtPrice(q.nxt.price, sym)} <span class="${cls(q.nxt.changePercent)}">${pct(q.nxt.changePercent)}</span></span>`;
  $('#s-ext').innerHTML = ext;
  const krw = /\.(KS|KQ)$/.test(sym);
  const ks = [
    ['시가', money(q.regularMarketOpen, sym)], ['고가', money(q.regularMarketDayHigh, sym)], ['저가', money(q.regularMarketDayLow, sym)],
    ['거래량', fmtBig(q.regularMarketVolume)], ['시가총액', q.marketCapText || (krw ? fmtBig(q.marketCap, true) : moneyBig(q.marketCap, sym))],
    ['PER', q.trailingPE ? q.trailingPE.toFixed(2) : '-'], ['선행PER', q.forwardPE ? q.forwardPE.toFixed(2) : '-'], ['PBR', q.priceToBook ? q.priceToBook.toFixed(2) : '-'],
    ['EPS', money(q.epsTrailingTwelveMonths, sym)], ['52주', `${money(q.fiftyTwoWeekLow, sym)} ~ ${money(q.fiftyTwoWeekHigh, sym)}`],
  ];
  if (q.foreignRate) ks.push(['외국인', esc(q.foreignRate)]);
  $('#s-keystats').innerHTML = ks.map(([k, v]) => `<span>${ko(k)}<b>${v}</b></span>`).join('');
  // 일/주/월봉 마지막 봉 실시간 갱신
  const main = state.series.main;
  if (main && state.candles.length && state.interval !== '5m' && !state.compare.length && q.regularMarketPrice) {
    const last = { ...state.candles[state.candles.length - 1] };
    last.close = q.regularMarketPrice;
    last.high = Math.max(last.high, last.close);
    last.low = Math.min(last.low, last.close);
    try { main.update(last); } catch {}
  }
}

// ---------- 메인 차트 ----------
const SESSION_COLOR = { pre: '#8b7cf6', post: '#22b8cf', overnight: '#f59f00' };
async function loadChart(keepRange = false) {
  const sym = state.symbol;
  const interval = state.interval;
  const el = $('#chart');
  let range = null;
  if (keepRange && state.chart) range = state.chart.timeScale().getVisibleLogicalRange();
  if (!keepRange) el.innerHTML = '<div class="loading">차트 불러오는 중…</div>';
  let data;
  try {
    data = await api(`/api/chart?symbol=${encodeURIComponent(sym)}&interval=${interval}`);
  } catch (e) {
    el.innerHTML = `<div class="loading">차트 오류: ${esc(e.message)}</div>`;
    return;
  }
  if (sym !== state.symbol) return;
  state.candles = data.candles;
  const intraday = interval === '5m';
  const krw = /\.(KS|KQ)$/.test(sym);
  if (state.chart) state.chart.remove();
  const chart = (state.chart = makeChart(el, { timeScale: { borderColor: 'rgba(255,255,255,0.06)', timeVisible: intraday, secondsVisible: false, rightOffset: 4 } }));
  state.series = {};
  const pf = { type: 'price', precision: krw ? 0 : 2, minMove: krw ? 1 : 0.01 };
  const comparing = state.compare.length > 0;

  if (comparing) {
    chart.priceScale('right').applyOptions({ mode: LC.PriceScaleMode.Percentage });
    state.series.main = chart.addSeries(LC.LineSeries, { color: '#e3e7ef', lineWidth: 2, priceFormat: pf, title: state.stock?.name || sym });
    state.series.main.setData(data.candles.map((c) => ({ time: c.time, value: c.close })));
  } else {
    state.series.main = chart.addSeries(LC.CandlestickSeries, {
      upColor: UP, downColor: DOWN, wickUpColor: UP, wickDownColor: DOWN, borderVisible: false, priceFormat: pf,
    });
    state.series.main.setData(
      data.candles.map((c) => {
        const col = intraday && SESSION_COLOR[c.session];
        return col ? { ...c, color: col, wickColor: col } : c;
      })
    );
  }
  // 거래량
  const vol = chart.addSeries(LC.HistogramSeries, { priceFormat: { type: 'volume' }, priceScaleId: 'vol', lastValueVisible: false, priceLineVisible: false });
  chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
  vol.setData(data.candles.map((c) => ({ time: c.time, value: c.volume, color: (intraday && SESSION_COLOR[c.session] ? SESSION_COLOR[c.session] : c.close >= c.open ? UP : DOWN) + '66' })));
  // 이동평균
  const MA_COLORS = { 5: '#f5b400', 20: '#3ddc84', 60: '#c77dff', 120: '#ff8c42' };
  if (!comparing) {
    for (const n of state.mas) {
      const s = chart.addSeries(LC.LineSeries, { color: MA_COLORS[n], lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
      s.setData(sma(data.candles, n));
    }
  }
  // 비교 종목
  const legend = [];
  for (let i = 0; i < state.compare.length; i++) {
    const c = state.compare[i];
    try {
      const d = await api(`/api/chart?symbol=${encodeURIComponent(c)}&interval=${interval}`);
      const s = chart.addSeries(LC.LineSeries, { color: PALETTE[i % PALETTE.length], lineWidth: 2, priceLineVisible: false, title: c });
      s.setData(d.candles.map((x) => ({ time: x.time, value: x.close })));
      legend.push(`<span><i style="background:${PALETTE[i % PALETTE.length]}"></i>${esc(c)}</span>`);
    } catch {}
  }
  // 매물대 (비교 모드에서는 % 축이라 생략)
  if (state.showVP && !comparing) attachVolumeProfile(chart, state.series.main, data.candles, el, sym);
  // 추세선 (비교 모드에서는 % 축이라 생략)
  if (state.showTrend && !comparing) drawTrend(chart, data.candles, interval, { pf, axisLabels: true });
  if (state.showObos && !comparing) addObosMarkers(state.series.main, data.candles);
  if (state.showBB && !comparing) drawBoll(chart, data.candles, { pf });
  drawFairLines();

  const n = data.candles.length;
  if (range) chart.timeScale().setVisibleLogicalRange(range);
  else {
    const show = intraday ? 78 * 2 * 2 : interval === '1d' ? 180 : interval === '1wk' ? 156 : 120;
    chart.timeScale().setVisibleLogicalRange({ from: n - show, to: n + 3 });
  }
  if (comparing) legend.unshift(`<span><i style="background:#e3e7ef"></i>${esc(state.stock?.name || sym)}</span><span>· 비교 모드: 세로축 = 화면 첫 봉 대비 %</span>`);
  else {
    legend.push(...[...state.mas].map((m) => `<span><i style="background:${MA_COLORS[m]}"></i>MA${m}<span class="tr">(${m}${intraday ? '봉' : interval === '1d' ? '일' : interval === '1wk' ? '주' : '개월'} 이동평균)</span></span>`));
    if (state.showVP) legend.push('<span><i style="background:#8a93a6"></i>매물대<span class="tr">(화면 구간 가격대별 거래량, 노란 막대=최다 거래 가격대)</span></span>');
    if (state.showTrend) {
      const [lb] = TREND_CFG[interval] || TREND_CFG['1d'];
      legend.push(`<span><i style="background:#e3e7ef"></i>회귀 추세선(최근 ${lb}봉)·점선=±2σ 채널</span><span><i style="background:#3ddc84"></i>지지 추세선</span><span><i style="background:#ff8c42"></i>저항 추세선</span><span><i style="background:${TA_COLOR.ang}"></i>빗각(추세선 평행선)</span><span><i style="background:#3ddc84"></i><i style="background:#ff8c42"></i>가로 점선 = 지지·저항 가격대(×n = 닿은 횟수)</span>`);
    }
    if (state.showBB) legend.push(`<span><i style="background:${BB.color}"></i>볼린저 밴드(${BB.n}봉 평균 ± 표준편차×${BB.k}, 점선=중심선)</span>`);
    if (state.showObos) legend.push(`<span><b class="up">▲</b> 과매수(RSI ${OBOS.n} ≥ ${OBOS.hi})</span><span><b class="down">▼</b> 과매도(RSI ≤ ${OBOS.lo})</span>`);
  }
  if (intraday) legend.push('<span><i style="background:#8b7cf6"></i>프리장</span><span><i style="background:#f04452"></i><i style="background:#3485fa"></i>정규장</span><span><i style="background:#22b8cf"></i>애프터장</span><span><i style="background:#f59f00"></i>데이장(데이터 있을 때)</span><span>· 시간축: 미 동부시간(ET)</span>');
  $('#chart-legend').innerHTML = legend.join('');
}

function attachVolumeProfile(chart, series, candles, el, sym) {
  const layer = document.createElement('div');
  layer.className = 'vprofile';
  el.appendChild(layer);
  let raf = 0;
  const draw = () => {
    raf = 0;
    if (!layer.isConnected) return;
    const lr = chart.timeScale().getVisibleLogicalRange();
    if (!lr) return (layer.innerHTML = '');
    const vis = candles.slice(Math.max(0, Math.floor(lr.from)), Math.min(candles.length, Math.ceil(lr.to) + 1));
    const vp = volumeProfile(vis, 28);
    if (!vp) return (layer.innerHTML = '');
    const plotW = chart.timeScale().width();
    const maxW = plotW * 0.28;
    layer.innerHTML = vp.bins.map((b, i) => {
      const y1 = series.priceToCoordinate(b.hi), y2 = series.priceToCoordinate(b.lo);
      if (y1 == null || y2 == null || !b.vol) return '';
      const top = Math.min(y1, y2) + 0.5, h = Math.max(1, Math.abs(y2 - y1) - 1);
      const tip = `매물대 ${fmtPrice(b.lo, sym)} ~ ${fmtPrice(b.hi, sym)} · 거래량 ${Math.round(b.vol).toLocaleString('ko-KR')} (화면 구간의 ${((b.vol / vp.bins.reduce((s, x) => s + x.vol, 0)) * 100).toFixed(1)}%)${i === vp.poc ? ' · 가장 많이 거래된 가격대' : ''}`;
      return `<i class="${i === vp.poc ? 'poc' : ''}" style="top:${top.toFixed(1)}px;height:${h.toFixed(1)}px;width:${((b.vol / vp.max) * maxW).toFixed(1)}px" data-tip="${esc(tip)}"></i>`;
    }).join('');
  };
  const later = () => { if (!raf) raf = requestAnimationFrame(draw); };
  chart.timeScale().subscribeVisibleLogicalRangeChange(later);
  chart.subscribeCrosshairMove(later); // 세로축 끌기 등 가격 축이 바뀔 때도 다시 그림
  new ResizeObserver(later).observe(el);
  setTimeout(later, 0);
}

async function drawFairLines() {
  const main = state.series.main;
  if (!main || !state.showFair || state.compare.length) return;
  if (!state.fair) {
    try { state.fair = await api('/api/valuation?symbol=' + encodeURIComponent(state.symbol)); } catch { return; }
  }
  const f = state.fair;
  if (!f.fair || main !== state.series.main) return;
  const line = (price, title, color, style = LC.LineStyle.Dashed) => price && main.createPriceLine({ price, color, lineWidth: 1, lineStyle: style, axisLabelVisible: true, title });
  line(f.fair, '적정주가', '#f5b400', LC.LineStyle.Solid);
  line(f.low, '적정 하단', '#f5b40088');
  line(f.high, '적정 상단', '#f5b40088');
}

function addCompare(sym) {
  if (sym === state.symbol || state.compare.includes(sym)) return;
  state.compare.push(sym);
  renderCompareChips();
  loadChart();
}
function renderCompareChips() {
  $('#compare-chips').innerHTML = state.compare
    .map((c, i) => `<span class="cchip" style="border-color:${PALETTE[i % PALETTE.length]};color:${PALETTE[i % PALETTE.length]}" data-c="${esc(c)}">${esc(c)} ✕</span>`)
    .join('');
  $$('#compare-chips .cchip').forEach((el) => (el.onclick = () => {
    state.compare = state.compare.filter((x) => x !== el.dataset.c);
    renderCompareChips();
    loadChart();
  }));
}

// ---------- 탭 ----------
const TABS = {};
function openTab(tab) {
  state.tab = tab;
  if (state.symbol) history.replaceState(null, '', `#/stock/${encodeURIComponent(state.symbol)}/${tab}`);
  $$('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  if (tab === 'filings') $('#new-dot').classList.add('hidden');
  const body = $('#tab-body');
  body.innerHTML = '<div class="loading">불러오는 중…</div>';
  const sym = state.symbol;
  TABS[tab](body, sym).catch((e) => {
    if (sym === state.symbol) body.innerHTML = `<div class="notice">데이터를 불러오지 못했습니다: ${esc(e.message)}</div>`;
  });
}

// 개요
// 화면 이름 → 서버 stats 키 (대체 소스로 채운 값에 * 표시용)
const STAT_KEY = { '시가총액': 'marketCap', '베타': 'beta', 'PER(TTM)': 'trailingPE', 'PBR': 'pbr', 'PSR': 'psr', 'ROE': 'roe', 'ROA': 'roa', '매출총이익률': 'grossMargin', '영업이익률': 'operatingMargin', '순이익률': 'profitMargin', '매출성장률(YoY)': 'revenueGrowth', '이익성장률(YoY)': 'earningsGrowth', '부채비율(D/E)': 'debtToEquity', '유동비율': 'currentRatio', '배당수익률': 'dividendYield', '선행 PER': 'forwardPE', 'PEG': 'pegRatio', 'EV/EBITDA': 'evToEbitda' };
const STAT_PCT = new Set(['roe', 'roa', 'grossMargin', 'operatingMargin', 'profitMargin', 'revenueGrowth', 'earningsGrowth', 'dividendYield']);
// 개요
TABS.overview = async (body, sym) => {
  const p = await api('/api/profile?symbol=' + encodeURIComponent(sym));
  if (sym !== state.symbol) return;
  const krw = /\.(KS|KQ)$/.test(sym);
  const st = p.stats || {};
  const stats = krw
    ? []
    : [
        ['시가총액', moneyBig(st.marketCap, sym, true)], ['베타', st.beta?.toFixed(2)], ['PER(TTM)', st.trailingPE?.toFixed(2)], ['선행 PER', st.forwardPE?.toFixed(2)],
        ['PBR', st.pbr?.toFixed(2)], ['PSR', st.psr?.toFixed(2)], ['PEG', st.pegRatio?.toFixed(2)], ['EV/EBITDA', st.evToEbitda?.toFixed(2)],
        ['ROE', pct1(st.roe)], ['ROA', pct1(st.roa)], ['매출총이익률', pct1(st.grossMargin)], ['영업이익률', pct1(st.operatingMargin)],
        ['순이익률', pct1(st.profitMargin)], ['매출성장률(YoY)', pct1(st.revenueGrowth)], ['이익성장률(YoY)', pct1(st.earningsGrowth)], ['부채비율(D/E)', st.debtToEquity?.toFixed(1)],
        ['유동비율', st.currentRatio?.toFixed(2)], ['배당수익률', pct1(st.dividendYield)], ['배당성향', pct1(st.payoutRatio)], st.floatShares ? ['유통주식수', fmtBig(st.floatShares) + '주'] : ['상장주식수', st.sharesOutstanding ? fmtBig(st.sharesOutstanding) + '주' : '-'],
        ['내부자 보유', pct1(st.heldByInsiders)], ['기관 보유', pct1(st.heldByInstitutions)],
      ];
  const c = p.consensus || {};
  const rec = c.trend ? `강력매수 ${c.trend.strongBuy} · 매수 ${c.trend.buy} · 보유 ${c.trend.hold} · 매도 ${c.trend.sell} · 강력매도 ${c.trend.strongSell}` : '';
  let html = `<div class="two-col"><div>
    <h2>기업 개요</h2>
    <div class="muted" style="margin-bottom:6px">${[withKo(p.sector, p.sectorKo || SECTOR_KO[p.sector]), withKo(p.industry, p.industryKo), esc(p.products || '')].filter(Boolean).join(' · ')}</div>
    ${p.description || !p.descriptionKo ? `<div class="desc">${esc(Array.isArray(p.description) ? p.description.join(' ') : p.description || '설명 없음')}</div>` : ''}
    ${p.descriptionKo && p.descriptionKo !== p.description ? `<div class="desc-ko">(한글 개요) ${esc(p.descriptionKo)}</div>` : ''}
    ${p.website ? `<p><a href="${esc(p.website)}" target="_blank">${esc(p.website)}</a></p>` : ''}
    ${p.earningsDate?.length ? `<p>다음 실적발표: <b>${esc(p.earningsDate.join(' ~ '))}</b></p>` : ''}
  </div><div>
    <h2>애널리스트 컨센서스</h2>
    <div class="grid">
      <div class="stat"><div class="k">목표주가 평균</div><div class="v">${money(c.targetMean, sym, true)}</div></div>
      ${c.targetHigh ? `<div class="stat"><div class="k">최고 / 최저</div><div class="v">${money(c.targetHigh, sym, true)} / ${money(c.targetLow, sym, true)}</div></div>` : ''}
      ${c.analysts ? `<div class="stat"><div class="k">애널리스트 수</div><div class="v">${c.analysts}명 · ${withKo(c.recommendation, REC_KO[c.recommendation])}</div></div>` : ''}
      ${c.recommMean ? `<div class="stat"><div class="k">투자의견(5점 만점)</div><div class="v">${c.recommMean}</div></div>` : ''}
    </div>
    ${rec ? `<p class="muted">${rec}</p>` : ''}
  </div></div>`;
  // 한국: 네이버 종합정보 + FnGuide 최근 결산 / 미국: Yahoo (막히면 네이버·SEC 로 대체 계산)
  const shown = krw ? (p.keyStats || []) : stats;
  const filled = new Set(p.statsFilled || []);
  if (shown.length) html += `<h2 style="margin-top:16px">핵심 지표 <span class="muted" style="font-size:12px;font-weight:400">${krw ? '출처: 네이버 증권 · 괄호 연도 = 최근 결산 기준' : p.statsNote ? '* 표시 = 대체 소스로 계산' : '출처: Yahoo Finance'}</span></h2><div class="grid">${shown.map(([k, v]) => { const key = STAT_KEY[k]; const raw = krw ? numOf(v) : st[key] == null ? null : STAT_PCT.has(key) ? st[key] * 100 : st[key]; return `<div class="stat${gradeAttr(finGrade(k, raw))}"><div class="k">${ko(k)}${filled.has(STAT_KEY[k]) ? ' *' : ''}</div><div class="v">${v ?? '-'}</div></div>`; }).join('')}</div><div class="fin-legend"><span class="fin-good">■ 진한 파랑 = 양호</span><span class="fin-bad">■ 빨강 = 부정적·과열</span><span class="muted">카드에 마우스를 올리면 기준 표시 · 업종마다 적정 수준이 달라 참고용</span></div>${p.statsNote ? `<div class="muted" style="font-size:12px;margin-top:6px">ℹ ${esc(p.statsNote)}</div>` : ''}`;
  else html += '<h2 style="margin-top:16px">핵심 지표</h2><div class="notice">핵심 지표를 불러오지 못했습니다 (데이터 소스 응답 없음)</div>';
  if (p.dealTrend?.length) {
    html += `<h2 style="margin-top:16px">투자자별 순매수 (주)</h2><div class="tbl-wrap"><table><thead><tr><th>일자</th><th>종가</th><th>외국인</th><th>기관</th><th>개인</th><th>외국인 보유율</th></tr></thead><tbody>
      ${p.dealTrend.map((d) => `<tr><td>${d.date.replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3')}</td><td>${fmtNum(d.close)}</td><td class="${cls(d.foreign)}">${fmtNum(d.foreign)}</td><td class="${cls(d.organ)}">${fmtNum(d.organ)}</td><td class="${cls(d.individual)}">${fmtNum(d.individual)}</td><td>${esc(d.foreignHold)}</td></tr>`).join('')}</tbody></table></div>`;
  }
  if (p.peers?.length) {
    html += `<h2 style="margin-top:16px">동종업종 비교</h2><table><thead><tr><th>종목</th><th>현재가</th><th>등락률</th><th>시가총액</th></tr></thead><tbody>
      ${p.peers.map((x) => `<tr class="clickable" data-code="${esc(x.code)}"><td>${esc(x.name)}</td><td>${esc(x.price)}</td><td class="${cls(parseFloat(x.change))}">${esc(x.change)}%</td><td>${esc(x.marketCap)}</td></tr>`).join('')}</tbody></table>`;
  }
  if (p.researches?.length) {
    html += `<h2 style="margin-top:16px">증권사 리포트</h2><ul class="list feed">${p.researches.map((r) => `<li>${esc(r.title)} <span class="meta">${esc(r.broker)} · ${esc(r.date)}</span></li>`).join('')}</ul>`;
  }
  body.innerHTML = html;
  $$('tr[data-code]', body).forEach((tr) => (tr.onclick = async () => {
    const r = await api('/api/search?q=' + tr.dataset.code);
    if (r[0]) openStock(r[0].symbol);
  }));
};

// 재무제표 — 그래프(작은 차트 여러 개) + 표
// 색: 검증된 3색 (dark, 배경 #141922 기준 CVD·대비 통과)
const FIN_COLORS = ['#338ced', '#e76624', '#00a888'];

/** 막대(묶음) 또는 선 차트 SVG. 축은 하나만, 값은 마우스를 올리면 툴팁 */
function svgChart({ cols, est = [], series, type = 'bar', fmt, tip }) {
  const all = series.flatMap((s) => s.values).filter((v) => v != null && isFinite(v));
  if (!all.length) return '<div class="muted" style="padding:30px;text-align:center">데이터 없음</div>';
  // 막대 위 값 라벨: 막대 폭에 들어가면 가로, 안 들어가면 세로(-90°). 라벨 자리만큼 위/아래 여백 확보
  const textW = (s) => [...s].reduce((w, ch) => w + (ch.charCodeAt(0) > 255 ? 9.5 : 5.6), 0);
  const W = 560, L = 62, R = type === 'line' ? 92 : 12;
  const n = cols.length;
  const gw = (W - L - R) / n;
  const k = series.length;
  const groupW = gw * 0.72;
  const bw = Math.max(3, groupW / k - 2); // 막대 사이 2px 간격
  let rotate = false, padTop = 0, padBot = 0;
  if (type === 'bar') {
    const labs = all.map((v) => [v, textW(fmt(v))]);
    rotate = labs.some(([, w]) => w > bw + 4);
    const need = (pos) => Math.max(0, ...labs.filter(([v]) => (pos ? v >= 0 : v < 0)).map(([, w]) => (rotate ? w + 6 : 14)));
    padTop = need(true);
    padBot = need(false);
  }
  const H = 230 + (rotate ? 30 : 0), T = 12 + padTop, B = 30 + padBot;
  const pw = W - L - R, ph = H - T - B;
  let lo = Math.min(0, ...all), hi = Math.max(0, ...all);
  if (type === 'line' && lo >= 0) lo = Math.min(...all) * 0.9 > 0 ? 0 : Math.min(...all);
  const span = hi - lo || 1;
  const raw = span / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
  lo = Math.floor(lo / step) * step;
  hi = Math.ceil(hi / step) * step;
  const y = (v) => T + ph - ((v - lo) / (hi - lo)) * ph;
  let g = '';
  for (let t = lo; t <= hi + step / 2; t += step) {
    g += `<line x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}" stroke="${Math.abs(t) < step / 1e6 ? '#3a4356' : '#1f2635'}" stroke-width="1"/>`;
    g += `<text x="${L - 6}" y="${y(t) + 3}" text-anchor="end" class="ax">${esc(fmt(t))}</text>`;
  }
  cols.forEach((c, i) => {
    g += `<text x="${L + gw * i + gw / 2}" y="${H - 10}" text-anchor="middle" class="ax">${esc(c)}</text>`;
  });
  const y0 = y(Math.max(lo, Math.min(0, hi)));
  if (type === 'bar') {
    const labels = [];
    series.forEach((s, si) => {
      s.values.forEach((v, i) => {
        if (v == null || !isFinite(v)) return;
        const x = L + gw * i + (gw - groupW) / 2 + si * (bw + 2);
        const yv = y(v);
        const top = Math.min(yv, y0), h = Math.max(1, Math.abs(yv - y0));
        const r = Math.min(4, bw / 2, h);
        // 데이터 끝(기준선 반대쪽)만 둥글게
        const d = v >= 0
          ? `M${x},${top + h} V${top + r} Q${x},${top} ${x + r},${top} H${x + bw - r} Q${x + bw},${top} ${x + bw},${top + r} V${top + h} Z`
          : `M${x},${top} V${top + h - r} Q${x},${top + h} ${x + r},${top + h} H${x + bw - r} Q${x + bw},${top + h} ${x + bw},${top + h - r} V${top} Z`;
        g += `<path d="${d}" fill="${s.color}" opacity="${est[i] ? 0.4 : 1}" data-tip="${esc(`${cols[i]} · ${s.name}: ${tip(v)}${est[i] ? ' (컨센서스 추정)' : ''}`)}"/>`;
        const cx = x + bw / 2;
        const lab = esc(fmt(v));
        const op = est[i] ? ' opacity=".6"' : '';
        labels.push(rotate
          ? `<text transform="translate(${cx},${v >= 0 ? yv - 4 : yv + 4}) rotate(-90)" dy=".35em" text-anchor="${v >= 0 ? 'start' : 'end'}" class="bl"${op}>${lab}</text>`
          : `<text x="${cx}" y="${v >= 0 ? yv - 4 : yv + 11}" text-anchor="middle" class="bl"${op}>${lab}</text>`);
      });
    });
    g += labels.join(''); // 라벨은 막대 위에 그려지도록 마지막에
  } else {
    series.forEach((s) => {
      const pts = s.values.map((v, i) => (v == null || !isFinite(v) ? null : [L + gw * i + gw / 2, y(v), v, i])).filter(Boolean);
      if (!pts.length) return;
      g += `<path d="${pts.map((p, j) => `${j ? 'L' : 'M'}${p[0]},${p[1]}`).join(' ')}" fill="none" stroke="${s.color}" stroke-width="2"/>`;
      for (const [px, py, v, i] of pts) {
        g += `<circle cx="${px}" cy="${py}" r="4" fill="${s.color}" stroke="#131A26" stroke-width="2" opacity="${est[i] ? 0.5 : 1}"/>`;
        g += `<circle cx="${px}" cy="${py}" r="11" fill="transparent" data-tip="${esc(`${cols[i]} · ${s.name}: ${tip(v)}${est[i] ? ' (컨센서스 추정)' : ''}`)}"/>`;
      }
      const lp = pts[pts.length - 1];
      g += `<text x="${lp[0] + 9}" y="${lp[1] + 4}" class="dl">${esc(s.name)} ${esc(fmt(lp[2]))}</text>`;
    });
  }
  const legend = series.length > 1 ? `<div class="vlegend">${series.map((s) => `<span><i style="background:${s.color}"></i>${ko(s.name)}</span>`).join('')}${est.some(Boolean) ? '<span><i style="background:#888;opacity:.4"></i>흐린 색 = 컨센서스 추정(E)</span>' : ''}</div>` : '';
  return `${legend}<svg viewBox="0 0 ${W} ${H}" class="vchart" role="img">${g}</svg>`;
}

function finCharts(f, sym) {
  const krw = /\.(KS|KQ)$/.test(sym);
  const row = (k) => f.rows.find((r) => r.key === k)?.values || null;
  const est = f.columns.map((c) => String(c).includes('(E)'));
  const cols = f.columns.map((c) => String(c).replace('(E)', 'E').replace(/^(\d{4})-(\d{2})-\d{2}$/, '$1.$2').replace(/\.$/, ''));
  const charts = [];
  const add = (title, type, list, fmt, tip, note = '') => {
    const series = list.filter(([, v]) => v && v.some((x) => x != null)).map(([name, values], i) => ({ name, values, color: FIN_COLORS[i] }));
    if (series.length) charts.push(`<div class="vcard"><div class="vtitle">${title}${note ? ` <span class="muted">${note}</span>` : ''}</div>${svgChart({ cols, est, series, type, fmt, tip })}</div>`);
  };
  const pctF = (v) => `${v.toFixed(Math.abs(v) < 10 ? 1 : 0)}%`;
  if (krw) {
    const eok = (v) => fmtBig(v * 1e8, true);
    add('실적', 'bar', [['매출액', row('매출액')], ['영업이익', row('영업이익')], ['순이익', row('당기순이익')]], eok, eok);
    add('수익성', 'line', [['영업이익률', row('영업이익률')], ['순이익률', row('순이익률')]], pctF, pctF, '(%)');
    add('주당 지표', 'bar', [['EPS', row('EPS')], ['BPS', row('BPS')], ['주당배당금', row('주당배당금')]], (v) => fmtBig(v, true) + '원', (v) => fmtNum(v) + '원');
    add('ROE · 부채비율', 'line', [['ROE', row('ROE')], ['부채비율', row('부채비율')]], pctF, pctF, '(%)');
  } else {
    const usd = (v) => '$' + fmtBig(v);
    const usdTip = (v) => `$${fmtBig(v)} (${krwText(v)})`;
    const rev = row('TotalRevenue');
    const margin = (k) => { const a = row(k); return a && rev ? a.map((v, i) => (v != null && rev[i] ? (v / rev[i]) * 100 : null)) : null; };
    add('실적', 'bar', [['매출액', rev], ['영업이익', row('OperatingIncome')], ['순이익', row('NetIncome')]], usd, usdTip);
    add('수익성', 'line', [['영업이익률', margin('OperatingIncome')], ['순이익률', margin('NetIncome')]], pctF, pctF, '(%)');
    add('EPS (희석, 주당순이익)', 'bar', [['EPS', row('DilutedEPS')]], (v) => '$' + v.toFixed(2), (v) => `$${v.toFixed(2)} (${krwText(v)})`);
    add('재무상태', 'bar', [['자산', row('TotalAssets')], ['부채', row('TotalLiabilitiesNetMinorityInterest')], ['자본', row('StockholdersEquity')]], usd, usdTip);
    add('현금흐름', 'bar', [['영업현금흐름', row('OperatingCashFlow')], ['CAPEX', row('CapitalExpenditure')], ['FCF', row('FreeCashFlow')]], usd, usdTip, '(CAPEX는 지출이라 음수)');
  }
  return charts.length ? `<div class="vgrid">${charts.join('')}</div>` : '';
}

// 시장 온도 전체 보기 / 접기 (홈·시장 온도 화면 공통, 선택은 기억)
document.addEventListener('click', (e) => {
  const b = e.target.closest?.('[data-temp-more]');
  if (!b) return;
  const on = localStorage.getItem('mystock.temp.all') !== '1';
  localStorage.setItem('mystock.temp.all', on ? '1' : '0');
  $$('.temp-wrap').forEach((w) => w.classList.toggle('temp-all', on));
});
// 마우스가 없는 기기(폰): data-tip 이 있는 곳을 누르면 4초간 툴팁
if (matchMedia('(hover: none)').matches) {
  document.addEventListener('click', (e) => {
    const tipEl = $('#viz-tip') || document.body.appendChild(Object.assign(document.createElement('div'), { id: 'viz-tip', className: 'viz-tip hidden' }));
    const t = e.target.closest?.('[data-tip]');
    if (!t || !t.dataset.tip || e.target.closest('a')) return tipEl.classList.add('hidden');
    tipEl.textContent = t.dataset.tip;
    tipEl.classList.remove('hidden');
    tipEl.style.left = Math.max(8, Math.min(e.clientX - tipEl.offsetWidth / 2, innerWidth - tipEl.offsetWidth - 8)) + 'px';
    tipEl.style.top = Math.min(e.clientY + 16, innerHeight - tipEl.offsetHeight - 8) + 'px';
    clearTimeout(tipEl._t);
    tipEl._t = setTimeout(() => tipEl.classList.add('hidden'), 4000);
  }, true);
}
// 차트 툴팁 (data-tip 속성이 있는 도형 위에서 표시)
document.addEventListener('mousemove', (e) => {
  const tipEl = $('#viz-tip') || document.body.appendChild(Object.assign(document.createElement('div'), { id: 'viz-tip', className: 'viz-tip hidden' }));
  const t = e.target.closest?.('[data-tip]');
  if (!t) return tipEl.classList.add('hidden');
  tipEl.textContent = t.dataset.tip;
  tipEl.classList.remove('hidden');
  tipEl.style.left = Math.min(e.clientX + 14, innerWidth - tipEl.offsetWidth - 8) + 'px';
  tipEl.style.top = e.clientY + 14 + 'px';
});

// ---------- 재무 지표 평가: 진한 파랑 = 양호(긍정) / 빨강 = 부정적·과열 ----------
// [항목 이름 패턴, 판정(v) → 'good' | 'bad' | null, 기준 설명]. v 는 % 지표면 % 숫자(예: 15 = 15%), 배수 지표면 배수
// 기준값은 여기서 직접 고치면 됨. 업종마다 적정 수준이 달라 참고용
const FIN_RULES = [
  [/매출총이익률/, (v) => (v >= 40 ? 'good' : v < 15 ? 'bad' : null), '매출총이익률: 40% 이상 양호 · 15% 미만 부정'],
  [/영업이익률/, (v) => (v >= 15 ? 'good' : v < 0 ? 'bad' : null), '영업이익률: 15% 이상 양호 · 적자(0 미만) 부정'],
  [/순이익률/, (v) => (v >= 10 ? 'good' : v < 0 ? 'bad' : null), '순이익률: 10% 이상 양호 · 적자 부정'],
  [/^ROE/, (v) => (v >= 15 ? 'good' : v < 0 ? 'bad' : null), 'ROE: 15% 이상 양호 · 적자 부정'],
  [/^ROA/, (v) => (v >= 8 ? 'good' : v < 0 ? 'bad' : null), 'ROA: 8% 이상 양호 · 적자 부정'],
  [/매출성장률/, (v) => (v >= 10 ? 'good' : v < 0 ? 'bad' : null), '매출성장률: 10% 이상 양호 · 역성장 부정'],
  [/이익성장률/, (v) => (v >= 10 ? 'good' : v < -10 ? 'bad' : null), '이익성장률: 10% 이상 양호 · −10% 미만 부정'],
  [/부채비율/, (v) => (v <= 100 ? 'good' : v > 200 ? 'bad' : null), '부채비율: 100% 이하 양호 · 200% 초과 부정'],
  [/당좌비율/, (v) => (v >= 100 ? 'good' : v < 50 ? 'bad' : null), '당좌비율: 100% 이상 양호 · 50% 미만 부정'],
  [/유동비율/, (v) => { const x = v > 20 ? v / 100 : v; return x >= 1.5 ? 'good' : x < 1 ? 'bad' : null; }, '유동비율: 1.5배(150%) 이상 양호 · 1배 미만 부정'],
  [/유보율/, (v) => (v >= 1000 ? 'good' : v < 100 ? 'bad' : null), '유보율: 1000% 이상 양호 · 100% 미만 부정'],
  [/^(추정 |선행 )?PER/, (v) => (v < 0 ? 'bad' : v > 40 ? 'bad' : v <= 15 ? 'good' : null), 'PER: 15배 이하 양호(저평가) · 40배 초과 과열 · 적자(음수) 부정'],
  [/^PBR/, (v) => (v > 8 ? 'bad' : v <= 1.5 ? 'good' : null), 'PBR: 1.5배 이하 양호 · 8배 초과 과열'],
  [/^PSR/, (v) => (v > 15 ? 'bad' : v <= 2 ? 'good' : null), 'PSR: 2배 이하 양호 · 15배 초과 과열'],
  [/^PEG/, (v) => (v < 0 ? 'bad' : v < 1 ? 'good' : v > 2.5 ? 'bad' : null), 'PEG: 1 미만 양호 · 2.5 초과 과열'],
  [/EV\/EBITDA/, (v) => (v < 0 ? 'bad' : v < 10 ? 'good' : v > 30 ? 'bad' : null), 'EV/EBITDA: 10배 미만 양호 · 30배 초과 과열'],
  [/^베타/, (v) => (v > 2 ? 'bad' : null), '베타: 2 초과면 시장보다 2배 넘게 출렁임(변동성 과열)'],
  [/배당수익률/, (v) => (v >= 3 ? 'good' : null), '배당수익률: 3% 이상 양호'],
];
// 금액 항목: 적자(음수)면 부정. 전년 대비 증감은 이익·매출 계열만 평가
const FIN_PROFIT_ROW = /매출|이익|EBIT|EBITDA|EPS|영업현금흐름|잉여현금흐름|FCF|당기순/;
function finGrade(label, v) {
  if (v == null || !isFinite(v)) return null;
  const rule = FIN_RULES.find(([re]) => re.test(label));
  if (rule) { const g = rule[1](v); return g ? { g, why: rule[2] } : null; }
  if (FIN_PROFIT_ROW.test(label) && !/률/.test(label) && v < 0) return { g: 'bad', why: '적자(음수)' };
  return null;
}
const gradeAttr = (gr) => (gr ? ` fin-${gr.g}" data-tip="${esc((gr.g === 'good' ? '양호 — ' : '주의 — ') + gr.why)}` : '');
const numOf = (s) => (s == null ? null : typeof s === 'number' ? s : parseFloat(String(s).replace(/,/g, '').replace(/[^\d.\-]/g, '')));

TABS.financials = async (body, sym, period = 'annual') => {
  const f = await api(`/api/financials?symbol=${encodeURIComponent(sym)}&period=${period}`);
  if (sym !== state.symbol) return;
  const krw = /\.(KS|KQ)$/.test(sym);
  if (!krw) {
    // 미국: 금액 행으로 비율 계산해 표 아래에 추가 (평가 색 표시용)
    const R = (k) => f.rows.find((x) => x.key === k)?.values || [];
    const ratio = (key, label, n, d, k = 100) => {
      const vals = f.columns.map((_, i) => (n[i] != null && d[i] ? (n[i] / d[i]) * k : null));
      if (vals.some((v) => v != null)) f.rows.push({ key, label, values: vals, ratio: true, unit: k === 100 ? '%' : '배' });
    };
    const rev = R('TotalRevenue'), ni = R('NetIncome'), eq = R('StockholdersEquity');
    ratio('gm', '매출총이익률', R('GrossProfit'), rev);
    ratio('om', '영업이익률', R('OperatingIncome'), rev);
    ratio('nm', '순이익률', ni, rev);
    ratio('roe', 'ROE', ni, eq.map((v) => (v > 0 ? v : null)));
    ratio('de', '부채비율', R('TotalLiabilitiesNetMinorityInterest'), eq.map((v) => (v > 0 ? v : null)));
    ratio('cr', '유동비율', R('CurrentAssets'), R('CurrentLiabilities'), 1);
  }
  const fmtCell = (row, v) => {
    if (v == null) return '-';
    if (row.ratio) return fmtNum(v, 2) + row.unit;
    if (krw) return /률|ROE|비율|PER|PBR/.test(row.label) ? fmtNum(v, 2) : fmtNum(v);
    if (/주식수/.test(row.label)) return fmtBig(v) + '주';
    return /EPS/.test(row.label) ? money(v, sym, true) : moneyBig(v, sym, true);
  };
  body.innerHTML = `<div class="chart-toolbar"><div class="btn-group" id="fin-period">
      <button data-p="annual" class="${period === 'annual' ? 'active' : ''}">연간</button>
      <button data-p="quarterly" class="${period === 'quarterly' ? 'active' : ''}">분기</button></div>
      <span class="muted">단위: ${krw ? esc(f.unit) : `USD (괄호는 현재 환율 ${fmtNum(state.fx, 1)}원 기준 원화 환산)`} · 출처: ${krw ? '네이버 증권(FnGuide)' : ko('Yahoo Finance + SEC XBRL')} · (E)=컨센서스 추정 · 그래프에 마우스를 올리면 값 표시</span></div>
    ${finCharts(f, sym)}
    <h2 style="margin-top:6px">재무제표 표</h2>
    <div class="fin-legend"><span class="fin-good">■ 진한 파랑 = 양호(긍정)</span><span class="fin-bad">■ 빨강 = 부정적·과열</span><span class="muted">칸에 마우스를 올리면 기준 표시 · 업종마다 적정 수준이 달라 참고용</span></div>
    <div class="tbl-wrap"><table><thead><tr><th>항목</th>${f.columns.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>
    ${f.rows
      .map((r) => {
        const vals = r.values;
        return `<tr><td>${ko(r.label)}</td>${vals
          .map((v, i) => {
            const prev = vals[i - 1];
            const yoy = prev && v != null && prev > 0 && !r.ratio && !/률|ROE|비율|PER|PBR/.test(r.label) ? (v / prev - 1) * 100 : null;
            // 이익·매출 계열의 전년 대비: +10% 이상 양호(파랑), −10% 이하 부정(빨강). 부채 등은 평가하지 않음
            const yg = yoy != null && FIN_PROFIT_ROW.test(r.label) ? (yoy >= 10 ? 'good' : yoy <= -10 ? 'bad' : '') : '';
            return `<td class="${gradeAttr(finGrade(r.label, v))}">${fmtCell(r, v)}${yoy != null ? `<div class="yoy ${yg ? 'fin-' + yg : 'muted'}" style="font-size:10px">전년비 ${pct(yoy, 1)}</div>` : ''}</td>`;
          })
          .join('')}</tr>`;
      })
      .join('')}</tbody></table></div>`;
  $$('#fin-period button', body).forEach((b) => (b.onclick = () => TABS.financials(body, sym, b.dataset.p)));
};

// 공시·뉴스
async function pollFilings(first) {
  const sym = state.symbol;
  let d;
  try { d = await api('/api/filings?symbol=' + encodeURIComponent(sym)); } catch { return; }
  if (sym !== state.symbol) return;
  const fresh = d.filings.filter((f) => !state.seenFilings.has(f.id));
  d.filings.forEach((f) => state.seenFilings.add(f.id));
  if (!first && fresh.length) {
    toast(`📢 <b>새 공시</b> ${esc(state.stock?.name || sym)}<br>${esc(fresh[0].title)}`);
    if (state.tab !== 'filings') $('#new-dot').classList.remove('hidden');
    if (state.tab === 'filings') renderFilings($('#tab-body'), d, new Set(fresh.map((f) => f.id)));
  }
  state.lastFilings = d;
}
function renderFilings(body, d, freshIds = new Set()) {
  body.innerHTML = `<div class="two-col"><div><h2>공시 <span class="muted">${ko(d.source)} · 60초마다 자동 확인</span></h2>
    <ul class="list feed">${d.filings.map((f) => `<li class="${freshIds.has(f.id) ? 'new' : ''}"><a href="${esc(f.url)}" target="_blank">${esc(f.title)}</a><div class="meta">${esc(new Date(f.date).toLocaleString('ko-KR'))} · ${esc(f.source)}</div></li>`).join('') || '<li class="muted">공시 없음</li>'}</ul></div>
    <div><h2>뉴스</h2><ul class="list feed">${d.news.map((n) => `<li><a href="${esc(n.url)}" target="_blank">${esc(n.title)}</a><div class="meta">${esc(n.source)} · ${esc(String(n.date).replace(/(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})/, '$1-$2-$3 $4:$5'))}</div></li>`).join('') || `<li class="muted">${isKR(state.symbol) ? '뉴스 없음' : '미국 종목 뉴스 소스는 아직 미연동 (SAVE 등 연동 후보)'}</li>`}</ul></div></div>`;
}
TABS.filings = async (body, sym) => {
  const d = state.lastFilings && state.symbol === sym ? state.lastFilings : await api('/api/filings?symbol=' + encodeURIComponent(sym));
  if (sym !== state.symbol) return;
  renderFilings(body, d);
};

// 적정주가
// 주요 7개 방법은 고유 색 (검증된 순서), 보조 7개는 회색 점선 — 8색 이상은 구분이 안 되므로
const METHOD_COLORS = { per: '#338ced', srim: '#e76624', dcf: '#00a888', analyst: '#eb6263', evEbitda: '#9887ef', owner: '#0aac23', pbr: '#e24d8b' };
const MINOR_COLOR = '#7d8699';
const AVG_COLOR = '#ffd400';
const colorOf = (k) => METHOD_COLORS[k] || MINOR_COLOR;
const stars = (s) => { const n = Math.round(s / 20); return '★'.repeat(n) + '☆'.repeat(5 - n); };
const FISHER = [
  '앞으로 수년간 매출이 크게 늘 수 있는 제품·시장을 가졌나',
  '지금 제품의 성장이 끝나도 새 제품을 개발하려는 경영진의 의지가 있나',
  '매출 대비 연구개발 성과가 효과적인가',
  '평균 이상의 영업 조직을 갖췄나',
  '이익률이 충분히 높은가',
  '이익률을 유지·개선하려고 무엇을 하고 있나',
  '노사 관계가 좋은가',
  '임원 간 관계가 좋은가',
  '경영진의 인재층이 두터운가',
  '원가 분석과 회계 관리가 철저한가',
  '업종 특유의 경쟁우위가 있나',
  '장기 이익을 보고 경영하나',
  '가까운 시일에 증자로 주주 가치가 희석되지 않나',
  '경영진이 나쁜 소식도 솔직하게 알리나',
  '경영진이 의심할 여지 없이 정직한가',
];
const PARAM_GROUPS = [
  ['공통', [['reliabilityWeighting', '신뢰도를 비중에 반영', 'bool'], ['requiredReturn', '요구수익률 r'], ['targetPER', '목표 PER'], ['perBand', 'PER 밴드(±)'], ['srimRoeCap', 'ROE 상한 (S-RIM·적정PBR)']]],
  ['배수 방식', [['targetEvEbitda', '목표 EV/EBITDA'], ['targetPSR', '목표 PSR'], ['lynchMultiple', '린치 이익선 배수']]],
  ['성장·배당', [['pegGrowthCap', 'PEG 성장률 상한'], ['grahamGrowthCap', '그레이엄 성장률 상한'], ['aaaYield', '우량채 금리 (빈칸=자동)'], ['aaaSpread', '자동 시 국채+가산'], ['pbrGrowth', '적정 PBR 성장률 g'], ['ddmGrowth', '배당 성장률'], ['maintenanceCapexRatio', '유지보수 CAPEX 비율']]],
  ['DCF', [['dcf.growth', 'DCF 성장률 (빈칸=자동)'], ['dcf.growthCap', 'DCF 성장률 상한'], ['dcf.discountRate', 'DCF 할인율'], ['dcf.terminalGrowth', 'DCF 영구성장률'], ['dcf.years', 'DCF 기간(년)']]],
];

TABS.valuation = async (body, sym, extra) => {
  const v = await api(`/api/valuation?symbol=${encodeURIComponent(sym)}${extra ? '&p=' + encodeURIComponent(JSON.stringify(extra)) : ''}`);
  if (sym !== state.symbol) return;
  if (!extra) state.fair = v;
  const p = v.params;
  const inp = v.inputs;
  const ms = v.methods; // 서버에서 신뢰도 순 정렬됨
  const valid = ms.filter((m) => m.value != null);
  const maxV = Math.max(inp.price || 0, v.fair || 0, ...valid.map((m) => m.value));
  const bar = (val, color, h = 8) => `<span class="bar" style="height:${h}px;width:${Math.max(2, Math.min(1, val / maxV) * 240)}px;background:${color}"></span>${val > maxV ? '' : ''}`;
  const vs = (val) => (val ? `<span class="${cls(val / inp.price - 1)}">${pct((val / inp.price - 1) * 100, 1)}</span>` : '-');
  const ind = v.indicators;
  const mk = v.market;

  body.innerHTML = `
    <div class="fair-big">
      <div><div class="muted">현재가</div><div style="font-size:22px;font-weight:700">${money(inp.price, sym, true)}</div></div>
      <div><div class="muted">종합 적정주가 (가중평균)</div><div class="v">${money(v.fair, sym, true)}</div></div>
      <div><div class="muted">적정 범위</div><div style="font-size:16px">${money(v.low, sym)} ~ ${money(v.high, sym)}</div></div>
      <div><div class="muted">상승여력</div><div style="font-size:22px;font-weight:700" class="${cls(v.upside)}">${pct(v.upside * 100, 1)}</div></div>
      <div><div class="muted">계산된 방법</div><div style="font-size:16px">${valid.length} / ${ms.length}개</div></div>
    </div>

    <div class="chart-toolbar">
      <h2 style="margin:0">적정주가 밴드 차트</h2>
      <span class="muted">결산연도별 재계산 · <b style="color:${AVG_COLOR}">굵은 노란선 = 가중평균</b> · 아래 항목 클릭으로 켜기/끄기 (처음엔 신뢰도 상위 5개만 표시)</span>
      <button class="toggle ${state.fairTrend ? 'active' : ''}" id="fair-trend">추세선</button>
      <button class="toggle ${state.fairBB ? 'active' : ''}" id="fair-bb" title="월봉 20개월 평균 ± 표준편차×2">볼린저</button>
    </div>
    <div id="fair-chart" class="chart"></div>
    <div class="legend" id="fair-legend"></div>
    <p class="muted" style="font-size:11px;margin:4px 0 14px">과거 시점은 그해 실적으로 다시 계산했습니다. 애널리스트 목표가는 과거 자료가 없어 오늘 시점에만 점으로 표시됩니다. 회색 점선은 보조 방법입니다.</p>

    <h2>방법별 산출 — 신뢰도 높은 순</h2>
    <div class="tbl-wrap" style="max-height:none"><table class="rank-tbl"><thead><tr><th>순위</th><th style="text-align:left">방법</th><th style="text-align:left">신뢰도</th><th>적정가</th><th>범위</th><th>반영 비중</th><th>vs 현재가</th></tr></thead><tbody>
      <tr class="avg-row"><td>★</td><td style="text-align:left"><b style="color:${AVG_COLOR}">■ 가중평균 (종합 적정주가)</b><div class="formula">아래 ${valid.length}개 방법을 ${p.reliabilityWeighting ? '설정 가중치 × 신뢰도' : '설정 가중치'}로 평균</div></td>
        <td></td><td><b style="color:${AVG_COLOR}">${money(v.fair, sym, true)}</b></td><td>${money(v.low, sym)}<br>${money(v.high, sym)}</td><td>100%</td><td>${vs(v.fair)}</td></tr>
      ${ms
        .map((m, i) => `<tr class="vm-row ${m.value == null ? 'na' : ''}">
          <td>${m.value == null ? '-' : i + 1}</td>
          <td style="text-align:left"><b style="color:${colorOf(m.key)}">${METHOD_COLORS[m.key] ? '■' : '┅'}</b> <b>${ko(m.name)}</b> <span class="muted">${esc(m.who)}</span><div class="formula">${ko(m.formula || m.note || '')}</div></td>
          <td style="text-align:left">${m.value == null ? '<span class="muted">계산 불가</span>' : `<span class="stars">${stars(m.reliability)}</span> ${m.reliability}<div class="formula">${esc(m.relNotes.join(' · '))}</div>`}</td>
          <td>${m.value != null ? money(m.value, sym, true) : '<span class="muted">제외</span>'}</td>
          <td>${m.value != null ? `${money(m.low, sym)}<br>${money(m.high, sym)}` : '-'}</td>
          <td>${m.value != null ? (m.effectiveWeight * 100).toFixed(1) + '%' : '-'}<div class="muted" style="font-size:10px">설정 ${(m.weight * 100).toFixed(0)}%</div></td>
          <td>${vs(m.value)}</td></tr>`)
        .join('')}</tbody></table></div>

    <div class="two-col" style="margin-top:16px"><div>
      <h2>방법별 비교 (막대, 신뢰도 순)</h2>
      <table>${[['<b>가중평균</b>', v.fair, AVG_COLOR, 14], ['현재가', inp.price, '#e3e7ef', 8], ...valid.map((m) => [ko(m.name), m.value, colorOf(m.key), 8])]
        .map(([n, val, c, h]) => `<tr><td>${n}</td><td style="text-align:left">${bar(val, c, h)} ${money(val, sym)}</td></tr>`)
        .join('')}</table>
    </div><div>
      <h2>판단 지표 <span class="muted">(가중평균에는 넣지 않음)</span></h2>
      <div class="ind-grid">
        <div class="stat"><div class="k">역 DCF (마이클 모부신) — 주가에 반영된 연 성장률</div>
          <div class="v">${ind.reverseDcf.value != null ? pct1(ind.reverseDcf.value) : '-'}</div>
          <div class="formula">${ind.reverseDcf.value != null ? `추정 성장률 ${ind.reverseDcf.estimate != null ? pct1(ind.reverseDcf.estimate) : '없음'} · <b>${esc(ind.reverseDcf.verdict || '')}</b>` : esc(ind.reverseDcf.note || '')}</div></div>
        <div class="stat"><div class="k">마법공식 (조엘 그린블라트)</div>
          <div class="v">${ind.magic.earningsYield != null ? `이익수익률 ${pct1(ind.magic.earningsYield)}` : '-'}${ind.magic.roic != null ? ` · ROIC ${pct1(ind.magic.roic)}` : ''}</div>
          <div class="formula">${ind.magic.grade ? `판정: <b>${esc(ind.magic.grade)}</b> · 기준: 이익수익률 10%↑ & ROIC 20%↑ = 싸고 좋은 회사` : esc(ind.magic.note || '')}</div></div>
        <div class="stat"><div class="k">버핏 지수 (${v.country === 'KR' ? '한국' : '미국'} 시장 전체, 시가총액÷GDP)</div>
          <div class="v">${mk.buffett.value != null ? mk.buffett.value.toFixed(0) + '%' : '-'} ${mk.buffett.grade ? `<span class="muted" style="font-size:13px">${esc(mk.buffett.grade)}</span>` : ''}</div>
          <div class="formula">${esc(mk.buffett.formula || mk.buffett.note || '')} · 기준: 75%↓ 저평가, 90~115% 약간 고평가, 140%↑ 매우 고평가 (미국 기준)</div></div>
        <div class="stat"><div class="k">실러 CAPE (경기조정 PER)</div>
          <div class="v">-</div><div class="formula">${esc(mk.cape.note)}</div></div>
        <div class="stat"><div class="k">피터 린치 이익선</div>
          <div class="v">${ms.find((m) => m.key === 'lynch')?.value ? money(ms.find((m) => m.key === 'lynch').value, sym) : '-'}</div>
          <div class="formula">EPS × ${p.lynchMultiple}. 위 밴드 차트에서 '린치 이익선'을 켜면 주가와 겹쳐 볼 수 있습니다.</div></div>
      </div>
    </div></div>

    <h2 style="margin-top:18px">필립 피셔 15가지 체크리스트 <span class="muted">(직접 판단해서 체크 · 브라우저에 종목별로 저장)</span></h2>
    <div id="fisher"></div>

    <div class="two-col" style="margin-top:18px"><div>
      <h2>입력값 <span class="muted">(자동 수집, 1주당)</span></h2>
      <div class="grid">
        ${[['EPS(TTM)', inp.epsTTM], ['EPS(선행)', inp.epsForward], ['BPS', inp.bps], ['ROE', inp.roe != null ? pct1(inp.roe) + ` (${inp.roeBasis || ''})` : null],
          ['성장률 추정', inp.growthEstimate != null ? pct1(inp.growthEstimate) : null], ['FCF', inp.fcfPerShare], ['매출', inp.revenuePerShare], ['EBITDA', inp.ebitda != null && inp.shares ? inp.ebitda / inp.shares : null],
          ['순부채', inp.netDebt != null && inp.shares ? inp.netDebt / inp.shares : null], ['감가상각', inp.daPerShare], ['CAPEX', inp.capexPerShare != null ? Math.abs(inp.capexPerShare) : null], ['DPS(주당배당)', inp.dps],
          ['미 10년물 금리', inp.bondYield != null ? pct1(inp.bondYield) : null]]
          .map(([k, val]) => `<div class="stat"><div class="k">${ko(k)}</div><div class="v" style="font-size:14px">${typeof val === 'number' ? money(val, sym, true) : val ?? '-'}</div></div>`)
          .join('')}
      </div>
    </div><div>
      <h2>계산 파라미터 수정</h2>
      <div id="params">
        ${PARAM_GROUPS.map(([g, list]) => `<div class="pgroup"><div class="pg-title">${g}</div><div class="params">${list
          .map(([k, l, t]) => {
            const [a, b] = k.split('.');
            const val = b ? p[a]?.[b] : p[a];
            return t === 'bool'
              ? `<label class="chk"><input type="checkbox" data-k="${k}" data-t="bool" ${val ? 'checked' : ''}/> ${esc(l)}</label>`
              : `<label>${esc(l)}<input data-k="${k}" value="${val ?? ''}" /></label>`;
          })
          .join('')}</div></div>`).join('')}
        <div class="pgroup"><div class="pg-title">가중치 (신뢰도와 곱해져 반영)</div><div class="params">
          ${ms.map((m) => `<label>${esc(m.name)}<input data-k="weights.${m.key}" value="${p.weights[m.key] ?? 0}" /></label>`).join('')}
        </div></div>
      </div>
      <div class="actions">
        <button class="btn" id="v-recalc">다시 계산 (미리보기)</button>
        <button class="btn primary" id="v-save-sym">이 종목 설정으로 저장</button>
        <button class="btn" id="v-save-country">${v.country === 'KR' ? '한국' : '미국'} 기본값으로 저장</button>
      </div>
      <p class="muted">저장 위치: server/valuation.config.json · 계산식: server/valuation.js</p>
    </div></div>`;

  // ---- 피셔 체크리스트 ----
  const fkey = 'mystock.fisher.' + sym;
  const fans = JSON.parse(localStorage.getItem(fkey) || '[]');
  const renderFisher = () => {
    const yes = fans.filter((x) => x === 1).length;
    const no = fans.filter((x) => x === 0).length;
    $('#fisher', body).innerHTML = `<div class="muted" style="margin-bottom:6px">예 <b class="up">${yes}</b> · 아니오 <b class="down">${no}</b> · 미정 ${15 - yes - no} — ${yes >= 11 ? '피셔 기준 우량 성장주' : yes >= 7 ? '보통' : yes + no === 0 ? '아직 체크 안 함' : '기준 미달'}</div>
      <div class="fisher-grid">${FISHER.map((q, i) => `<div class="fq"><span>${i + 1}. ${q}</span><span class="btn-group">
        <button data-i="${i}" data-a="1" class="${fans[i] === 1 ? 'active' : ''}">예</button><button data-i="${i}" data-a="0" class="${fans[i] === 0 ? 'active' : ''}">아니오</button></span></div>`).join('')}</div>`;
    $$('#fisher button', body).forEach((b) => (b.onclick = () => {
      const i = +b.dataset.i;
      const a = +b.dataset.a;
      fans[i] = fans[i] === a ? null : a;
      localStorage.setItem(fkey, JSON.stringify(fans));
      renderFisher();
    }));
  };
  renderFisher();

  // ---- 파라미터 ----
  const readParams = () => {
    const out = {};
    $$('#params input', body).forEach((i) => {
      const val = i.dataset.t === 'bool' ? i.checked : i.value.trim() === '' ? null : Number(i.value);
      const [a, b] = i.dataset.k.split('.');
      if (b) (out[a] ||= {})[b] = val;
      else out[a] = val;
    });
    return out;
  };
  $('#v-recalc', body).onclick = () => TABS.valuation(body, sym, readParams());
  const save = async (payload) => {
    await fetch('/api/valuation/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    toast('저장했습니다.');
    state.fair = null;
    TABS.valuation(body, sym);
    loadChart(true);
  };
  $('#v-save-sym', body).onclick = () => save({ symbol: sym, params: readParams() });
  $('#v-save-country', body).onclick = () => save({ country: v.country, params: readParams() });

  // ---- 밴드 차트 ----
  const ch = await api(`/api/chart?symbol=${encodeURIComponent(sym)}&interval=1mo`).catch(() => null);
  if (!ch || sym !== state.symbol) return;
  const chart = makeChart($('#fair-chart', body));
  const krw = /\.(KS|KQ)$/.test(sym);
  const pf = { type: 'price', precision: krw ? 0 : 2, minMove: krw ? 1 : 0.01 };
  const hist = v.history;
  const start = hist[0]?.date ? `${Number(hist[0].date.slice(0, 4)) - 1}-01-01` : '2015-01-01';
  const priceData = ch.candles.filter((c) => c.time >= start);
  const top5 = new Set(valid.slice(0, 5).map((m) => m.key));
  const vis = state.fairVis?.[sym] || { price: true, avg: true, ...Object.fromEntries(ms.map((m) => [m.key, top5.has(m.key)])) };
  (state.fairVis ||= {})[sym] = vis;
  const series = {};
  series.price = chart.addSeries(LC.LineSeries, { color: '#cfd6e4', lineWidth: 1, priceFormat: pf, title: '주가', visible: vis.price });
  series.price.setData(priceData.map((c) => ({ time: c.time, value: c.close })));
  const lineOf = (key, color, width, extraOpts = {}) => {
    const pts = hist.filter((h) => h[key] != null && h[key] > 0).map((h) => ({ time: h.date, value: h[key] }));
    if (!pts.length) return null;
    const s = chart.addSeries(LC.LineSeries, {
      color, lineWidth: width, lineType: LC.LineType.WithSteps, priceLineVisible: false, lastValueVisible: true, priceFormat: pf,
      pointMarkersVisible: pts.length === 1, pointMarkersRadius: 5, visible: vis[key] !== false, ...extraOpts,
    });
    s.setData(pts);
    return s;
  };
  for (const m of ms) {
    const major = !!METHOD_COLORS[m.key];
    series[m.key] = lineOf(m.key, colorOf(m.key), major ? 2 : 1, { title: m.name, ...(major ? {} : { lineStyle: LC.LineStyle.Dashed }) });
  }
  series.avg = lineOf('avg', AVG_COLOR, 4, { title: '가중평균' }); // 가장 굵고 진하게 — 맨 위에 그려지도록 마지막에 추가
  let trend = [], fairMarks = null, fairBB = [];
  const drawFB = () => {
    fairBB.forEach((x) => chart.removeSeries(x));
    fairBB = state.fairBB ? drawBoll(chart, priceData, { pf }) : [];
  };
  drawFB();
  const drawFT = () => {
    trend.forEach((s) => chart.removeSeries(s));
    trend = state.fairTrend ? drawTrend(chart, priceData, '1mo', { pf, color: '#cfd6e4' }) : [];
    fairMarks?.setMarkers([]);
    fairMarks = state.fairTrend ? addObosMarkers(series.price, priceData) : null;
  };
  drawFT();
  chart.timeScale().fitContent();
  $('#fair-bb', body).onclick = (e) => {
    state.fairBB = !state.fairBB;
    e.target.classList.toggle('active', state.fairBB);
    drawFB();
  };
  $('#fair-trend', body).onclick = (e) => {
    state.fairTrend = !state.fairTrend;
    e.target.classList.toggle('active', state.fairTrend);
    drawFT();
  };
  const items = [['avg', '가중평균', AVG_COLOR], ['price', '주가', '#cfd6e4'], ...ms.map((m) => [m.key, m.name, colorOf(m.key)])];
  const renderLegend = () => {
    $('#fair-legend', body).innerHTML = items
      .map(([k, n, c]) => {
        const none = !series[k];
        const on = !none && vis[k] !== false;
        const style = none ? 'opacity:.3' : on ? `background:${c};color:#000` : `color:${c};opacity:.6`;
        return `<span class="cchip fair-tg" data-k="${k}" style="border-color:${c};${style};${k === 'avg' ? 'font-weight:800' : ''}">${on ? '✓ ' : ''}${ko(n)}${none ? ' (없음)' : ''}</span>`;
      })
      .join('') + '<span class="cchip fair-all" style="border-color:#555">전체 켜기</span><span class="cchip fair-none" style="border-color:#555">평균만</span>';
    $$('.fair-tg', body).forEach((el) => (el.onclick = () => {
      const k = el.dataset.k;
      if (!series[k]) return;
      vis[k] = vis[k] === false;
      series[k].applyOptions({ visible: vis[k] });
      renderLegend();
    }));
    const setAll = (fn) => { for (const [k] of items) if (series[k]) { vis[k] = fn(k); series[k].applyOptions({ visible: vis[k] }); } renderLegend(); };
    $('.fair-all', body).onclick = () => setAll(() => true);
    $('.fair-none', body).onclick = () => setAll((k) => k === 'avg' || k === 'price');
  };
  renderLegend();
};

// 옵션
// 옵션·공매도·다크풀 한 줄 종합 의견 (서버 server/sentiment.js 에서 판단)
function opinionBanner(op) {
  if (!op) return '';
  const icon = { bull: '▲', bear: '▼', warn: '!', neutral: '■' }[op.tone] || '■';
  return `<div class="opinion ${op.tone}"><div class="op-head"><span class="op-ic">${icon}</span><b>${esc(op.headline)}</b><span class="op-tag">종합 의견</span></div>
    ${op.points?.length ? `<ul>${op.points.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}
    <div class="op-basis">${op.basis ? esc(op.basis) + ' · ' : ''}자동 판단 참고용 (투자 권유 아님) · 기준값은 server/sentiment.js 에서 수정</div></div>`;
}

TABS.options = async (body, sym, date) => {
  const o = await api(`/api/options?symbol=${encodeURIComponent(sym)}${date ? '&date=' + date : ''}`);
  if (sym !== state.symbol) return;
  if (o.unsupported) return (body.innerHTML = `<div class="notice">${esc(o.unsupported)}</div>`);
  if (!o.calls?.length && !o.puts?.length) return (body.innerHTML = '<div class="notice">옵션이 상장되지 않은 종목입니다.</div>');
  const px = o.underlying;
  const s = o.summary;
  const strikes = [...new Set([...o.calls, ...o.puts].map((x) => x.strike))].sort((a, b) => a - b);
  const atmIdx = strikes.findIndex((k) => k >= px);
  const near = strikes.slice(Math.max(0, atmIdx - 15), atmIdx + 15);
  const cm = new Map(o.calls.map((c) => [c.strike, c]));
  const pm = new Map(o.puts.map((p) => [p.strike, p]));
  const maxOI = Math.max(1, ...near.map((k) => Math.max(cm.get(k)?.openInterest || 0, pm.get(k)?.openInterest || 0)));
  const d = (ts) => new Date(ts * 1000).toISOString().slice(0, 10);
  const cell = (x) => (x ? `<td>${x.last?.toFixed(2)}</td><td>${x.bid?.toFixed(2)}/${x.ask?.toFixed(2)}</td><td>${fmtNum(x.volume)}</td><td>${fmtNum(x.openInterest)}</td><td>${pct1(x.iv)}</td>` : '<td></td><td></td><td></td><td></td><td></td>');
  body.innerHTML = `${opinionBanner(o.opinion)}<div class="chart-toolbar"><label class="muted">만기일 <select id="opt-exp">${o.expirations.map((e) => `<option value="${e}" ${e === o.expiration ? 'selected' : ''}>${d(e)}</option>`).join('')}</select></label>
      <span class="muted">기초자산 ${money(px, sym)} · ${o.source === 'nasdaq' ? 'Nasdaq.com (지연 · Yahoo 차단으로 대체, 내재변동성 IV 없음)' : ko('Yahoo Finance') + ' (15분 지연)'} · 옵션 가격은 1주 기준 달러</span></div>
    <div class="grid" style="margin-bottom:14px">
      <div class="stat"><div class="k">${ko('Put/Call')} 거래량 기준</div><div class="v">${s.pcrVolume?.toFixed(2) ?? '-'}</div></div>
      <div class="stat"><div class="k">${ko('Put/Call')} 미결제약정 기준</div><div class="v">${s.pcrOI?.toFixed(2) ?? '-'}</div></div>
      <div class="stat"><div class="k">${ko('Max Pain')}</div><div class="v">${money(s.maxPain, sym, true)}</div></div>
      <div class="stat"><div class="k">콜 거래량 / ${ko('OI')}</div><div class="v up">${fmtBig(s.callVolume)} / ${fmtBig(s.callOI)}</div></div>
      <div class="stat"><div class="k">풋 거래량 / ${ko('OI')}</div><div class="v down">${fmtBig(s.putVolume)} / ${fmtBig(s.putOI)}</div></div>
    </div>
    <div class="tbl-wrap"><table><thead><tr><th colspan="5" style="text-align:center;color:var(--up)">${ko('CALL')}</th><th style="text-align:center">행사가 · 미결제약정 분포</th><th colspan="5" style="text-align:center;color:var(--down)">${ko('PUT')}</th></tr>
      <tr><th>최종가</th><th>매수/매도호가</th><th>거래량</th><th>${ko('OI')}</th><th>${ko('IV')}</th><th style="text-align:center">${ko('Strike')}</th><th>최종가</th><th>매수/매도호가</th><th>거래량</th><th>${ko('OI')}</th><th>${ko('IV')}</th></tr></thead><tbody>
      ${near
        .map((k, i) => {
          const c = cm.get(k);
          const p = pm.get(k);
          return `<tr class="${i > 0 && near[i - 1] < px && k >= px ? 'atm' : ''}">${cell(c)}
          <td style="text-align:center;white-space:nowrap"><span class="bar call" style="width:${((c?.openInterest || 0) / maxOI) * 60}px"></span> <b>${k}</b><div class="krw">(${krwText(k)})</div> <span class="bar put" style="width:${((p?.openInterest || 0) / maxOI) * 60}px"></span></td>
          ${cell(p)}</tr>`;
        })
        .join('')}</tbody></table></div>`;
  $('#opt-exp', body).onchange = (e) => TABS.options(body, sym, e.target.value);
};

// 공매도
TABS.short = async (body, sym) => {
  const s = await api('/api/short?symbol=' + encodeURIComponent(sym));
  if (sym !== state.symbol) return;
  if (s.unsupported) return (body.innerHTML = `<div class="notice">${esc(s.unsupported)} ${s.link ? `<a href="${s.link}" target="_blank">KRX 정보데이터시스템</a>` : ''}</div>`);
  const i = s.interest;
  body.innerHTML = `${opinionBanner(s.opinion)}<div class="grid" style="margin-bottom:14px">
      <div class="stat"><div class="k">공매도 잔고 (${esc(i.date || '')}${i.source === 'nasdaq' ? ' · Nasdaq' : ''})</div><div class="v">${fmtBig(i.sharesShort)}</div></div>
      <div class="stat"><div class="k">전월 대비</div><div class="v ${cls(i.sharesShort - i.sharesShortPriorMonth)}">${i.sharesShortPriorMonth ? pct((i.sharesShort / i.sharesShortPriorMonth - 1) * 100, 1) : '-'}</div></div>
      <div class="stat"><div class="k">${i.approx ? '상장주식 대비' : '유통주식 대비'}</div><div class="v">${pct1(i.shortPercentOfFloat)}</div></div>
      <div class="stat"><div class="k">${ko('Days to Cover')}</div><div class="v">${i.shortRatio ?? '-'}</div></div>
    </div>
    <h2>일별 공매도 거래량 <span class="muted">${ko('FINRA Reg SHO')} (장외 보고분 기준) · 막대=공매도/장외거래량, 선=공매도 비율</span></h2>
    <div id="short-chart" class="chart sm"></div>
    <div class="tbl-wrap" style="margin-top:12px"><table><thead><tr><th>일자</th><th>공매도</th><th>면제</th><th>장외 총거래량</th><th>공매도 비율</th></tr></thead><tbody>
    ${s.daily.slice().reverse().map((d) => `<tr><td>${d.date}</td><td>${fmtNum(d.short)}</td><td>${fmtNum(d.exempt)}</td><td>${fmtNum(d.offExchange)}</td><td>${pct1(d.shortRatio)}</td></tr>`).join('')}</tbody></table></div>`;
  const chart = makeChart($('#short-chart', body));
  chart.addSeries(LC.HistogramSeries, { color: '#3a4a6a', priceFormat: { type: 'volume' } }).setData(s.daily.map((d) => ({ time: d.date, value: d.offExchange })));
  chart.addSeries(LC.HistogramSeries, { color: UP, priceFormat: { type: 'volume' } }).setData(s.daily.map((d) => ({ time: d.date, value: d.short })));
  const r = chart.addSeries(LC.LineSeries, { color: '#f5b400', priceScaleId: 'left', lineWidth: 2, priceFormat: { type: 'percent' } });
  chart.priceScale('left').applyOptions({ visible: true, borderColor: 'rgba(255,255,255,0.06)' });
  r.setData(s.daily.map((d) => ({ time: d.date, value: d.shortRatio * 100 })));
  chart.timeScale().fitContent();
};

// 다크풀
TABS.darkpool = async (body, sym) => {
  const d = await api('/api/darkpool?symbol=' + encodeURIComponent(sym));
  if (sym !== state.symbol) return;
  if (d.unsupported) return (body.innerHTML = `<div class="notice">${esc(d.unsupported)}</div>`);
  const lastW = d.weekly[d.weekly.length - 1];
  const lastD = d.offExchange.filter((x) => x.ratio).pop();
  body.innerHTML = `${opinionBanner(d.opinion)}<div class="grid" style="margin-bottom:14px">
      <div class="stat"><div class="k">최근 주간 ${ko('ATS')} 체결 (${esc(lastW?.week || '-')} 주)</div><div class="v">${fmtBig(lastW?.shares)}</div></div>
      <div class="stat"><div class="k">주간 전체 거래 대비 ATS 비중</div><div class="v">${pct1(lastW?.atsRatio)}</div></div>
      <div class="stat"><div class="k">최근 일 장외거래 비중 (${esc(lastD?.date || '-')})</div><div class="v">${pct1(lastD?.ratio)}</div></div>
      <div class="stat"><div class="k">${ko('ATS')} 평균 체결단가</div><div class="v">${lastW?.shares ? money(lastW.notional / lastW.shares, sym, true) : '-'}</div></div>
    </div>
    <div class="two-col"><div>
      <h2>주간 다크풀 체결량 <span class="muted">${ko('FINRA')} · 2~4주 지연</span></h2><div id="dp-weekly" class="chart sm"></div>
    </div><div>
      <h2>일별 장외거래 비중 <span class="muted">장외(${ko('TRF')}) / 전체 거래량</span></h2><div id="dp-daily" class="chart sm"></div>
    </div></div>
    <h2 style="margin-top:14px">다크풀 업체별 체결 (${esc(d.venues.week || '-')} 주)</h2>
    <div class="tbl-wrap"><table><thead><tr><th>${ko('ATS')} 업체</th><th>${ko('MPID')}</th><th>체결 주식수</th><th>체결 건수</th><th>평균 체결 규모</th></tr></thead><tbody>
    ${d.venues.venues.map((v) => `<tr><td>${esc(v.name)}</td><td>${esc(v.mpid)}</td><td>${fmtNum(v.shares)}</td><td>${fmtNum(v.trades)}</td><td>${v.trades ? fmtNum(v.shares / v.trades, 0) : '-'}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">데이터 없음</td></tr>'}</tbody></table></div>`;
  const c1 = makeChart($('#dp-weekly', body));
  c1.addSeries(LC.HistogramSeries, { color: '#c77dff', priceFormat: { type: 'volume' } }).setData(d.weekly.map((w) => ({ time: w.week, value: w.shares })));
  const r1 = c1.addSeries(LC.LineSeries, { color: '#f5b400', priceScaleId: 'left', priceFormat: { type: 'percent' } });
  c1.priceScale('left').applyOptions({ visible: true });
  r1.setData(d.weekly.filter((w) => w.atsRatio).map((w) => ({ time: w.week, value: w.atsRatio * 100 })));
  c1.timeScale().fitContent();
  const c2 = makeChart($('#dp-daily', body));
  c2.addSeries(LC.LineSeries, { color: '#22b8cf', lineWidth: 2, priceFormat: { type: 'percent' } }).setData(d.offExchange.filter((x) => x.ratio).map((x) => ({ time: x.date, value: x.ratio * 100 })));
  c2.timeScale().fitContent();
};

// ---------- 이벤트 ----------
function init() {
  bindSearch($('#search'), $('#search-results'), openStock, true);
  bindSearch($('#fav-input'), $('#fav-results'), (s) => { if (!watchlist().includes(s)) toggleFav(s); }, true);
  bindSearch($('#pf-input'), $('#pf-results'), async (s) => { addHolding(s); homeState.editing = null; await renderFavs(); homeState.editing = s; paintPortfolio(); toast(`💼 보유 종목에 추가: ${s} — 수량·평단가를 입력하세요`); });
  bindHomeTables();
  $('#pf-share').onclick = shareLists;
  bindSearch($('#compare-input'), $('#compare-results'), addCompare);
  $('.logo').onclick = () => openHome();
  $$('#home-intervals button').forEach((b) => (b.onclick = () => openHome(b.dataset.i)));
  $$('#intervals button').forEach((b) => (b.onclick = () => {
    state.interval = b.dataset.i;
    $$('#intervals button').forEach((x) => x.classList.toggle('active', x === b));
    loadChart();
  }));
  $$('#mas button').forEach((b) => (b.onclick = () => {
    const n = +b.dataset.ma;
    state.mas.has(n) ? state.mas.delete(n) : state.mas.add(n);
    b.classList.toggle('active', state.mas.has(n));
    loadChart(true);
  }));
  // 추세선 on/off — 메인 차트, 홈 지수 차트 (적정주가 차트는 탭 안에 버튼)
  $('#toggle-trend').classList.toggle('active', state.showTrend);
  $('#toggle-trend').onclick = () => {
    state.showTrend = !state.showTrend;
    localStorage.setItem('mystock.trend.main', state.showTrend ? '1' : '0');
    $('#toggle-trend').classList.toggle('active', state.showTrend);
    loadChart(true);
  };
  $('#toggle-vp').classList.toggle('active', state.showVP);
  $('#toggle-obos').classList.toggle('active', state.showObos);
  $('#toggle-bb').classList.toggle('active', state.showBB);
  $('#toggle-bb').onclick = () => {
    state.showBB = !state.showBB;
    localStorage.setItem('mystock.bb.main', state.showBB ? '1' : '0');
    $('#toggle-bb').classList.toggle('active', state.showBB);
    loadChart(true);
  };
  $('#toggle-obos').onclick = () => {
    state.showObos = !state.showObos;
    localStorage.setItem('mystock.obos.main', state.showObos ? '1' : '0');
    $('#toggle-obos').classList.toggle('active', state.showObos);
    loadChart(true);
  };
  $('#toggle-vp').onclick = () => {
    state.showVP = !state.showVP;
    localStorage.setItem('mystock.vp.main', state.showVP ? '1' : '0');
    $('#toggle-vp').classList.toggle('active', state.showVP);
    loadChart(true);
  };
  $('#home-bb').onclick = () => {
    home.showBB = !home.showBB;
    localStorage.setItem('mystock.bb.home', home.showBB ? '1' : '0');
    $('#home-bb').classList.toggle('active', home.showBB);
    clearHomeBB();
    if (home.showBB) drawHomeBB();
  };
  $('#home-trend').onclick = () => {
    home.showTrend = !home.showTrend;
    localStorage.setItem('mystock.trend.home', home.showTrend ? '1' : '0');
    $('#home-trend').classList.toggle('active', home.showTrend);
    clearHomeTrends();
    if (home.showTrend) drawHomeTrends();
  };
  $('#toggle-fair').classList.toggle('active', state.showFair);
  $('#toggle-fair').onclick = () => {
    state.showFair = !state.showFair;
    $('#toggle-fair').classList.toggle('active', state.showFair);
    loadChart(true);
  };
  $$('#tabs button').forEach((b) => (b.onclick = () => openTab(b.dataset.tab)));
  $('#star').onclick = () => toggleFav(state.symbol);
  $('#s-themes').onclick = async (e) => {
    if (!e.target.classList.contains('chip')) return;
    const t = (await api('/api/themes')).find((x) => x.name === e.target.textContent);
    if (t) openTheme(t.id);
  };

  // 모바일: ☰ 로 사이드바(즐겨찾기·카테고리) 열고, 항목을 누르면 닫힘
  $('#menu-btn').onclick = () => document.body.classList.toggle('side-open');
  $('#nav-macro').onclick = () => openMacro();
  $('.sidebar').addEventListener('click', (e) => { if (e.target.closest('li')) document.body.classList.remove('side-open'); });
  $('.layout').addEventListener('click', (e) => { if (document.body.classList.contains('side-open') && !e.target.closest('.sidebar')) document.body.classList.remove('side-open'); });
  tickClock();
  setInterval(tickClock, 10000);
  refreshSession();
  setInterval(refreshSession, 30000);
  refreshIndices();
  setInterval(refreshIndices, 15000);
  renderWatchlist();
  setInterval(renderWatchlist, 15000);
  renderThemes();
  setInterval(refreshFx, 60000);
  refreshFx().finally(route);
  window.addEventListener('hashchange', route);
}

// ---------- 🌡 시장 온도 (기관 투자자 관점 대시보드) ----------
// 보유 종목: 즐겨찾기와 별도 목록 (3단계에서 지표와 연결된 경고에 사용)
// (보유 종목 저장 함수 holdings/addHolding/removeHolding 은 홈 화면 코드에 있음)

function macroCard(m) {
  const d = m.digits ?? 2;
  const num = (v) => (d === 0 ? Math.round(v).toLocaleString() : v.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d }));
  const sp = (u) => (u && !u.startsWith('%') ? ' ' + u : u || '');
  const fmtV = (v) => (v == null ? '-' : (m.vunit === '계약' && v > 0 ? '+' : '') + num(v) + `<span class="mc-unit">${esc(sp(m.vunit))}</span>`);
  const fmtC = (v) => (v == null ? '-' : `${v > 0 ? '▲ +' : v < 0 ? '▼ ' : ''}${num(v)}${sp(m.cunit)}`);
  const day = (t) => (t ? new Date(t).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
  let status;
  if (m.error && m.value == null) status = `<div class="mc-err">⚠ ${m.noKey ? 'FRED API 키가 아직 없습니다 — 키를 등록하면 자동으로 채워집니다' : '불러오기 실패: ' + esc(m.error)}</div>`;
  else if (m.error) status = `<div class="mc-err">⚠ 업데이트 실패 (${day(m.failedAt)}) — 마지막 성공(${day(m.okAt)}) 값을 표시 중</div>`;
  else status = `<div class="mc-src">기준일 ${esc(m.date || '-')} · 출처 ${esc(m.source)} · 갱신 ${day(m.okAt)}</div>${m.note ? `<div class="mc-src">ℹ ${esc(m.note)}</div>` : ''}`;
  return `<div class="mcard">
    <div class="mc-head"><span class="mc-group">${esc(m.group)}</span><b>${esc(m.name)}</b></div>
    <div class="mc-row"><div class="mc-val">${fmtV(m.value)}</div>
      <div class="mc-chg"><div>1주 <span class="${cls(m.change1w)}">${fmtC(m.change1w)}</span></div><div>1개월 <span class="${cls(m.change1m)}">${fmtC(m.change1m)}</span></div></div></div>
    ${m.extra ? `<div class="mc-extra">${esc(m.extra)}</div>` : ''}
    <div class="mc-spark">${m.spark?.length > 1 ? sparkSvg(m.spark) + `<div class="mc-src">최근 약 6개월${m.weekly ? ' · 주간 데이터' : ''}</div>` : ''}</div>
    ${m.signal ? `<div class="mc-signal sig-${m.signal.level}">${SIG[m.signal.level]} <b>${SIG_KO[m.signal.level]}</b> — ${esc(m.signal.text)}</div>` : '<div class="mc-signal muted">⚪ 신호 없음 (데이터 부족)</div>'}
    ${m.signal?.mean ? `<div class="mc-mean">→ ${esc(m.signal.mean)}</div>` : ''}
    ${m.rule ? `<div class="mc-rule">기준: ${esc(m.rule)}</div>` : ''}
    <div class="mc-why">💡 ${esc(m.why)}</div>
    ${status}</div>`;
}

function renderHoldings() {
  const box = $('#hold-chips');
  if (!box) return;
  const l = holdSyms();
  box.innerHTML = l.length
    ? l.map((s) => `<span class="hold-chip" data-sym="${esc(s)}">${esc(s)} <span class="rm" data-rm="${esc(s)}" title="빼기">✕</span></span>`).join('')
    : '<span class="muted">아직 없음 — 오른쪽 칸에서 종목을 검색해 추가하세요 (예: TQQQ)</span>';
  $$('.hold-chip', box).forEach((c) => (c.onclick = (e) => {
    if (e.target.dataset.rm) { removeHolding(e.target.dataset.rm); return renderHoldings(); }
    openStock(c.dataset.sym);
  }));
  loadInsiders();
}

// 보유 종목 내부자 거래 (SEC Form 4, 최근 90일 장내 매수·매도)
async function loadInsiders() {
  const box = $('#hold-insiders');
  if (!box) return;
  const l = holdSyms();
  if (!l.length) return (box.innerHTML = '');
  box.innerHTML = '<div class="loading">내부자 거래(SEC Form 4) 불러오는 중…</div>';
  try {
    const rows = await api('/api/macro/insiders?symbols=' + encodeURIComponent(l.join(',')));
    if (!$('#hold-insiders')) return;
    const usd = (v) => (v ? '$' + fmtBig(v) : '-');
    box.innerHTML = `<h3 class="hi-title">🏛 내부자 거래 <span class="muted">SEC Form 4 · 최근 90일 · 장내 매수(P)·매도(S)만 (스톡옵션 행사·증여 제외)</span></h3>
      <div class="tbl-wrap"><table><thead><tr><th style="text-align:left">종목</th><th>내부자 매수</th><th>내부자 매도</th><th style="text-align:left">최근 매수</th></tr></thead><tbody>
      ${rows.map((r) => {
        if (r.none || r.error) return `<tr><td style="text-align:left"><b>${esc(r.symbol)}</b></td><td colspan="3" class="muted" style="text-align:left">${esc(r.none || '불러오기 실패: ' + r.error)}</td></tr>`;
        const b = r.buys, s = r.sells;
        const last = b.latest[0];
        return `<tr><td style="text-align:left"><b>${esc(r.symbol)}</b></td>
          <td class="${b.count ? 'up' : ''}">${b.count ? `<b>${b.count}건</b> · ${usd(b.value)}<div class="sub">${b.people}명</div>` : '없음'}</td>
          <td>${s.count ? `${s.count}건 · ${usd(s.value)}<div class="sub">${s.people}명${s.planned ? ` · 사전계획 ${s.planned}건` : ''}</div>` : '없음'}</td>
          <td style="text-align:left">${last ? `${esc(last.date)} ${esc(last.owner)}${last.title ? ` (${esc(last.title)})` : ''} · ${usd(last.value)}` : '<span class="muted">-</span>'}</td></tr>`;
      }).join('')}</tbody></table></div>
      <div class="mc-src">💡 내부자 매도는 세금·분산 목적이 많아 의미가 약하고, <b>사전계획(10b5-1)</b> 매도는 더 약함. 반대로 내부자가 자기 돈으로 사는 <b>장내 매수</b>는 드물어서 주목할 만한 신호.</div>`;
  } catch (e) {
    box.innerHTML = `<div class="mc-err">내부자 거래 불러오기 실패: ${esc(e.message)}</div>`;
  }
}

async function openMacro() {
  clearTimers();
  history.replaceState(null, '', '#/macro');
  state.symbol = null;
  show('macro-view');
  $$('#themes li').forEach((li) => li.classList.remove('active'));
  const v = $('#macro-view');
  v.innerHTML = `<h1 style="margin-bottom:6px">🌡 시장 온도 <span class="muted" style="font-size:13px;font-weight:400">기관 투자자 관점 · 금리·유동성·신용·수급</span></h1>
    <div class="notice" style="margin:8px 0 12px">참고용 정보입니다. 매수·매도 추천이 아닙니다. 지표마다 발표 주기가 달라(일간·주간) 카드의 기준일을 함께 확인하세요.</div>
    <div class="card temp-card" id="macro-temp"><div class="loading">시장 온도 계산 중…</div></div>
    <div class="card"><div class="fav-head"><h2>💼 내 보유 종목 <span class="muted">즐겨찾기와 별도 · 수량·평단가는 홈 화면에서 입력 · 위 시장 온도 카드에 지표와 연결된 경고 표시</span></h2>
      <div class="fav-add search"><input id="hold-input" type="text" placeholder="＋ 보유 종목 추가 (예: TQQQ)" autocomplete="off" /><div id="hold-results" class="dropdown hidden"></div></div></div>
      <div id="hold-chips" class="hold-chips"></div><div id="hold-insiders"></div></div>
    <div id="macro-grid" class="macro-grid"><div class="loading">지표 불러오는 중…</div></div>`;
  renderHoldings();
  bindSearch($('#hold-input'), $('#hold-results'), (s) => { addHolding(s); renderHoldings(); });
  try {
    const d = await api('/api/macro');
    if (location.hash !== '#/macro') return;
    homeState.macro = d; homeState.macroAt = Date.now();
    $('#macro-temp').innerHTML = tempCardHtml(d, false);
    $('#macro-grid').innerHTML = (d.groups || [...new Set(d.indicators.map((m) => m.group))])
      .map((g) => { const l = d.indicators.filter((m) => m.group === g); return l.length ? `<h2 class="mg-title">${esc(g)}</h2>${l.map(macroCard).join('')}` : ''; }).join('')
      + (d.indicators.some((m) => m.value == null && /FRED|사본/.test(m.error || m.source)) ? '<div class="notice" style="grid-column:1/-1">FRED 지표가 비어 있습니다. FRED는 클라우드 서버 접속을 막아서 <b>GitHub이 하루 1회 대신 받아</b> 옵니다. 무료 FRED 키를 GitHub 저장소 <b>Settings → Secrets and variables → Actions</b> 에 <b>FRED_API_KEY</b> 로 등록하면 채워집니다. (내 PC에서는 .env 에 넣어도 됨)</div>' : '');
  } catch (e) {
    $('#macro-grid').innerHTML = `<div class="notice">지표를 불러오지 못했습니다: ${esc(e.message)}</div>`;
  }
}

// URL 해시 라우팅: #/stock/NVDA/valuation, #/theme/semi
// ---------- 다른 기기로 옮기기 (보유 종목·즐겨찾기는 기기별 브라우저 저장이라 링크로 전달) ----------
const b64e = (s) => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64d = (s) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)));
async function shareLists() {
  const data = { v: 1, h: holdings(), w: watchlist() };
  if (!data.h.length && !data.w.length) return toast('옮길 보유 종목·즐겨찾기가 없습니다');
  const link = `${location.origin}/#/import/${b64e(JSON.stringify(data))}`;
  const msg = `JINstock 보유 종목 ${data.h.length}개 · 즐겨찾기 ${data.w.length}개 옮기기 링크`;
  if (navigator.share) { try { await navigator.share({ title: 'JINstock', text: msg, url: link }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  try { await navigator.clipboard.writeText(link); toast('🔗 링크를 복사했습니다 — 다른 기기로 보내서 여세요 (카톡 나에게 보내기 등)'); }
  catch { prompt('이 링크를 복사해서 다른 기기에서 여세요', link); }
}
function importLists(code) {
  history.replaceState(null, '', '#/');
  let d;
  try { d = JSON.parse(b64d(code)); } catch { toast('옮기기 링크가 손상되었습니다'); return openHome(); }
  const inH = Array.isArray(d.h) ? d.h.filter((x) => x && typeof x.symbol === 'string').map((x) => ({ symbol: x.symbol, shares: +x.shares || 0, avg: +x.avg || 0 })) : [];
  const inW = Array.isArray(d.w) ? d.w.filter((s) => typeof s === 'string') : [];
  if (!confirm(`보유 종목 ${inH.length}개(수량·평단가 포함), 즐겨찾기 ${inW.length}개를 이 기기로 가져올까요?\n\n이 기기에 이미 있는 목록과 합쳐집니다. 같은 종목은 링크의 수량·평단가로 바뀝니다.`)) return openHome();
  const map = new Map(holdings().map((h) => [h.symbol, h]));
  for (const h of inH) map.set(h.symbol, h);
  setHoldings([...map.values()]);
  setWatchlist([...new Set([...watchlist(), ...inW])]);
  renderWatchlist();
  toast(`✅ 가져오기 완료: 보유 종목 ${inH.length}개 · 즐겨찾기 ${inW.length}개`);
  openHome();
}

function route() {
  const [, kind, id, tab] = decodeURIComponent(location.hash).split('/');
  if (kind === 'import' && id) return importLists(location.hash.slice('#/import/'.length));
  if (kind === 'stock' && id) {
    if (tab && TABS[tab]) state.tab = tab;
    if (id !== state.symbol) openStock(id);
    else if (tab && tab !== state.tab) openTab(tab);
  } else if (kind === 'theme' && id) openTheme(id);
  else if (kind === 'themes') openThemes();
  else if (kind === 'macro') openMacro();
  else openHome();
}
init();
