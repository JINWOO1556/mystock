// 기관 투자자 관점 시장 대시보드 (🌡 시장 온도)
// 지표 정의를 이 파일 한곳에 모음: 출처 · 단위 · "왜 중요한지" · (3단계) 신호 기준값
// 갱신: 지표별 ttl(FRED는 하루 1회) → data/macro.json 에 저장. 실패하면 마지막 값 + 실패 표시
const fs = require('fs');
const path = require('path');
const fred = require('./sources/fred');
const yahoo = require('./sources/yahoo');
const treasury = require('./sources/treasury');

/** FRED 우선, 실패하면(클라우드 차단·키 없음) 대체 소스. 어느 쪽을 썼는지 기록 */
const withFallback = (primary, primaryName, alt, altName) => async () => {
  try { return { points: await primary(), source: primaryName }; }
  catch (e) { return { points: await alt(), source: altName, note: (e.code === 'NO_KEY' ? '이 서버에 FRED 키 없음' : 'FRED 직접 접속 실패') + ' → ' + altName + ' 사용' }; }
};

const DAY = 86400000;
const FILE = path.join(__dirname, '..', 'data', 'macro.json');

// 1단계 지표 3개. 2단계에서 여기에 추가
const INDICATORS = [
  {
    id: 't10y2y', name: '장단기 금리차 (10년−2년)', unit: '%p', digits: 2, group: '금리',
    source: 'FRED T10Y2Y', ttl: DAY,
    fetch: withFallback(() => fred.series('T10Y2Y'), 'FRED T10Y2Y', () => treasury.series('10 Yr', '2 Yr'), '미 재무부 국채금리(10Y−2Y)'),
    why: '마이너스(역전)는 경기침체 선행 신호로 쓰여 왔고, 역전이 풀리며 다시 플러스로 가는 시점에 실제 침체가 온 경우가 많음',
  },
  {
    id: 'hy', name: '하이일드 스프레드', unit: '%p', digits: 2, group: '신용',
    source: 'FRED BAMLH0A0HYM2 (ICE BofA)', ttl: DAY,
    fetch: withFallback(() => fred.series('BAMLH0A0HYM2'), 'FRED BAMLH0A0HYM2 (ICE BofA)', () => fred.mirrorSeries('BAMLH0A0HYM2'), 'FRED BAMLH0A0HYM2 · GitHub 하루 1회 사본'),
    why: '신용등급 낮은 회사채가 국채보다 더 받는 이자. 벌어지면 돈 빌려주기를 꺼린다는 뜻 → 위험회피',
  },
  {
    id: 'vix', name: 'VIX (변동성 지수)', unit: '', digits: 2, group: '변동성',
    source: 'Yahoo ^VIX', ttl: 3600000, // 무료·무제한이라 1시간마다
    fetch: async () => (await yahoo.chart('^VIX', '1d', '1y')).candles.map((c) => ({ date: c.time, value: c.close })),
    why: 'S&P500 옵션으로 본 향후 30일 예상 변동폭. 높을수록 시장이 불안 → 레버리지 상품에 특히 불리',
  },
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
    indicators: INDICATORS.map((ind) => {
      const s = store[ind.id] || {};
      const pts = s.points || [];
      const last = pts[pts.length - 1];
      const w = pts.length ? valueAgo(pts, 7) : null;
      const m = pts.length ? valueAgo(pts, 30) : null;
      return {
        id: ind.id, name: ind.name, unit: ind.unit, digits: ind.digits, group: ind.group, source: s.usedSource || ind.source, note: s.note || null, why: ind.why,
        value: last?.value ?? null, date: last?.date ?? null,
        change1w: last && w != null ? last.value - w : null,
        change1m: last && m != null ? last.value - m : null,
        spark: pts.slice(-130).map((p) => p.value), // 약 6개월
        okAt: s.okAt || null, error: s.error || null, failedAt: s.failedAt || null, noKey: !!s.noKey,
      };
    }),
  };
}

module.exports = { dashboard, INDICATORS };
