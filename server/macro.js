// 기관 투자자 관점 시장 대시보드 (🌡 시장 온도)
// 지표 정의를 이 파일 한곳에 모음: 출처 · 단위 · "왜 중요한지" · (3단계) 신호 기준값
// 갱신: 지표별 ttl(FRED·재무부는 하루 1회) → data/macro.json 에 저장. 실패하면 마지막 값 + 실패 표시
const fs = require('fs');
const path = require('path');
const fred = require('./sources/fred');
const yahoo = require('./sources/yahoo');
const treasury = require('./sources/treasury');
const cftc = require('./sources/cftc');
const sec = require('./sources/sec');

const DAY = 86400000;
const FILE = path.join(__dirname, '..', 'data', 'macro.json');

/** 1순위 실패 시 2순위 소스. 어느 쪽을 썼는지 기록 */
const withFallback = (primary, primaryName, alt, altName) => async () => {
  try { return { points: await primary(), source: primaryName }; }
  catch (e) { return { points: await alt(), source: altName, note: (e.code === 'NO_KEY' ? '이 서버에 FRED 키 없음' : `${primaryName} 접속 실패`) + ' → ' + altName + ' 사용' }; }
};
/** FRED 직접(키 있는 내 PC) → 실패하면 GitHub 하루 1회 사본(클라우드) */
const fredOrMirror = (id) => withFallback(() => fred.series(id), `FRED ${id}`, () => fred.mirrorSeries(id), `FRED ${id} · GitHub 하루 1회 사본`);
const scale = (fetch, k) => async () => {
  const r = await fetch();
  return { ...r, points: r.points.map((p) => ({ ...p, value: p.value * k })) };
};
const yahooSeries = (sym) => async () => (await yahoo.chart(sym, '1d', '1y')).candles.map((c) => ({ date: c.time, value: c.close }));

// group 순서대로 화면에 묶어서 표시. vunit = 값 뒤 단위, cunit = 변화량 단위
const GROUPS = ['금리', '신용', '유동성', '변동성·달러', '수급'];
const INDICATORS = [
  // ----- 금리 -----
  {
    id: 't10y2y', name: '장단기 금리차 (10년−2년)', vunit: '%p', cunit: '%p', digits: 2, group: '금리', ttl: DAY,
    fetch: withFallback(() => fred.series('T10Y2Y'), 'FRED T10Y2Y', () => treasury.series('10 Yr', '2 Yr'), '미 재무부 국채금리(10Y−2Y)'),
    why: '마이너스(역전)는 경기침체 선행 신호로 쓰여 왔고, 역전이 풀리며 다시 플러스로 가는 시점에 실제 침체가 온 경우가 많음',
  },
  {
    id: 'us10y', name: '미 10년물 국채금리', vunit: '%', cunit: '%p', digits: 2, group: '금리', ttl: DAY,
    fetch: withFallback(() => treasury.series('10 Yr'), '미 재무부 국채금리', () => fred.mirrorSeries('DGS10'), 'FRED DGS10 · GitHub 사본'),
    why: '주식 할인율의 기준. 오르면 미래 이익의 현재가치가 줄어 성장주·기술주 밸류에이션에 부담',
  },
  {
    id: 'us2y', name: '미 2년물 국채금리', vunit: '%', cunit: '%p', digits: 2, group: '금리', ttl: DAY,
    fetch: withFallback(() => treasury.series('2 Yr'), '미 재무부 국채금리', () => fred.mirrorSeries('DGS2'), 'FRED DGS2 · GitHub 사본'),
    why: '시장이 예상하는 연준 기준금리 경로를 가장 잘 반영. 급락하면 금리 인하(또는 경기 급랭) 기대',
  },
  // ----- 신용 -----
  {
    id: 'hy', name: '하이일드 스프레드', vunit: '%p', cunit: '%p', digits: 2, group: '신용', ttl: DAY,
    fetch: fredOrMirror('BAMLH0A0HYM2'),
    why: '신용등급 낮은 회사채가 국채보다 더 받는 이자. 벌어지면 돈 빌려주기를 꺼린다는 뜻 → 위험회피',
  },
  // ----- 유동성 (단위 변환: WALCL·WTREGEN 백만 달러 → 조 달러, RRP 십억 달러 → 억 달러) -----
  {
    id: 'walcl', name: '연준 총자산', vunit: '조 달러', cunit: '조 달러', digits: 2, group: '유동성', ttl: DAY, weekly: true,
    fetch: scale(fredOrMirror('WALCL'), 1e-6),
    why: '연준이 푼 돈의 총량. 늘면(QE) 시장에 유동성 공급, 줄면(QT) 유동성 회수 → 위험자산에 역풍',
  },
  {
    id: 'rrp', name: '역레포 (RRP) 잔고', vunit: '억 달러', cunit: '억 달러', digits: 1, group: '유동성', ttl: DAY,
    fetch: scale(fredOrMirror('RRPONTSYD'), 10),
    why: '금융기관이 연준에 맡겨 둔 여유 자금. 줄어들면 그 돈이 시장으로 나왔다는 뜻(유동성 +), 바닥나면 완충 장치가 사라짐',
  },
  {
    id: 'tga', name: 'TGA (재무부 현금 잔고)', vunit: '조 달러', cunit: '조 달러', digits: 2, group: '유동성', ttl: DAY, weekly: true,
    fetch: scale(fredOrMirror('WTREGEN'), 1e-6),
    why: '미 재무부가 연준에 넣어 둔 현금. 늘면 시중 유동성을 빨아들이고(국채 발행), 줄면 시장에 돈이 풀림',
  },
  // ----- 변동성·달러 -----
  {
    id: 'vix', name: 'VIX (변동성 지수)', vunit: '', cunit: '', digits: 2, group: '변동성·달러', ttl: 3600000, // 무료·무제한이라 1시간마다
    source: 'Yahoo ^VIX', fetch: yahooSeries('^VIX'),
    why: 'S&P500 옵션으로 본 향후 30일 예상 변동폭. 높을수록 시장이 불안 → 레버리지 상품에 특히 불리',
  },
  {
    id: 'dxy', name: '달러인덱스 (DXY)', vunit: '', cunit: '', digits: 2, group: '변동성·달러', ttl: 3600000,
    source: 'Yahoo DX-Y.NYB', fetch: yahooSeries('DX-Y.NYB'),
    why: '주요 6개 통화 대비 달러 가치. 강달러는 글로벌 유동성 긴축·신흥국(한국 포함) 자금 유출과 함께 오는 경우가 많음',
  },
  // ----- 수급 (CFTC COT, 주간) -----
  ...Object.entries(cftc.CONTRACTS).map(([k, c]) => ({
    id: `cot_${k.toLowerCase()}`, name: `${c.name} 선물 · 헤지펀드 순포지션`, vunit: '계약', cunit: '계약', digits: 0, group: '수급', ttl: DAY, weekly: true,
    source: `CFTC COT (금융선물 TFF)`, fetch: () => cftc.positions(k).then((rows) => rows.map((r) => ({ date: r.date, value: r.lev, am: r.am, oi: r.oi }))),
    extra: (p) => `자산운용사 순포지션 ${p.am > 0 ? '+' : ''}${Math.round(p.am).toLocaleString()}계약 · 미결제약정 ${Math.round(p.oi).toLocaleString()}`,
    why: '레버리지 펀드(헤지펀드 등)는 단기 추세 추종, 자산운용사(연기금 등)는 장기 보유 성향. 한쪽으로 크게 쏠리면 되돌림(숏커버·청산) 위험',
  })),
];

let store = load();
const inflight = new Map();

function load() {
  try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return {}; }
}
function save() {
  try { fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(store)); } catch {}
}

/** 기준일로부터 days 전(또는 그 이전 가장 가까운) 값 */
function valueAgo(points, days) {
  const last = points[points.length - 1];
  const target = new Date(new Date(last.date).getTime() - days * DAY).toISOString().slice(0, 10);
  for (let i = points.length - 1; i >= 0; i--) if (points[i].date <= target) return points[i].value;
  return null;
}

async function refreshOne(ind) {
  const s = store[ind.id] || {};
  const keyJustAdded = s.noKey && fred.hasKey(); // 키를 새로 넣었으면 바로 다시 시도
  if (!keyJustAdded && s.attemptAt && Date.now() - s.attemptAt < ind.ttl) return; // 캐시 유효
  if (inflight.has(ind.id)) return inflight.get(ind.id);
  const p = (async () => {
    const now = Date.now();
    try {
      const r = await ind.fetch();
      const points = Array.isArray(r) ? r : r.points;
      if (!points?.length) throw new Error('데이터 없음');
      store[ind.id] = { points: points.slice(-260), okAt: now, attemptAt: now, error: null, usedSource: Array.isArray(r) ? null : r.source, note: Array.isArray(r) ? null : r.note || null };
    } catch (e) {
      // 실패: 마지막 값은 그대로 두고 실패 표시. 실패 후엔 1시간 뒤 재시도
      store[ind.id] = { ...s, attemptAt: now - Math.max(0, ind.ttl - 3600000), error: e.message, failedAt: now, noKey: e.code === 'NO_KEY' };
    }
    save();
  })().finally(() => inflight.delete(ind.id));
  inflight.set(ind.id, p);
  return p;
}

async function dashboard() {
  await Promise.all(INDICATORS.map((ind) => refreshOne(ind)));
  return {
    generatedAt: new Date().toISOString(),
    fredKey: fred.hasKey(),
    groups: GROUPS,
    indicators: INDICATORS.map((ind) => {
      const s = store[ind.id] || {};
      const pts = s.points || [];
      const last = pts[pts.length - 1];
      const w = pts.length ? valueAgo(pts, 7) : null;
      const m = pts.length ? valueAgo(pts, 30) : null;
      const since = last ? new Date(new Date(last.date).getTime() - 183 * DAY).toISOString().slice(0, 10) : '';
      return {
        id: ind.id, name: ind.name, vunit: ind.vunit, cunit: ind.cunit, digits: ind.digits, group: ind.group, weekly: !!ind.weekly,
        source: s.usedSource || ind.source || '', note: s.note || null, why: ind.why,
        value: last?.value ?? null, date: last?.date ?? null, extra: last && ind.extra ? ind.extra(last) : null,
        change1w: last && w != null ? last.value - w : null,
        change1m: last && m != null ? last.value - m : null,
        spark: pts.filter((p) => p.date >= since).map((p) => p.value), // 최근 약 6개월
        okAt: s.okAt || null, error: s.error || null, failedAt: s.failedAt || null, noKey: !!s.noKey,
      };
    }),
  };
}

// ----- 보유 종목 내부자 거래 (SEC Form 4) -----
async function insiders(symbols) {
  const list = symbols.slice(0, 15);
  const out = [];
  for (const sym of list) out.push(await sec.insiders(sym).catch((e) => ({ symbol: sym, error: e.message })));
  return out;
}

module.exports = { dashboard, insiders, INDICATORS };
