// 기관 투자자 관점 시장 대시보드 (🌡 시장 온도)
// 지표 정의를 이 파일 한곳에 모음: 출처 · 단위 · "왜 중요한지" · 신호 기준값(rule/signal) · 점수 비중(weight)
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

// ----- 3단계: 신호 규칙 -----
// 각 지표의 signal(v, ctx) → { level: green|yellow|red, text }. rule = 화면에 보여 줄 기준값 설명
// ctx: { pts(최근 포인트), c1w, c1m(1주·1개월 변화량), v1m(1개월 전 값) }
// 기준값은 여기서 직접 고치면 됨 (사용자 수정 가능). 참고용 기준이며 정답이 아님
const G = (text) => ({ level: 'green', text }), Y = (text) => ({ level: 'yellow', text }), R = (text) => ({ level: 'red', text });
const minSince = (pts, days) => {
  if (!pts.length) return null;
  const since = new Date(new Date(pts[pts.length - 1].date).getTime() - days * DAY).toISOString().slice(0, 10);
  return Math.min(...pts.filter((p) => p.date >= since).map((p) => p.value));
};
const pctRank = (pts, n, v) => { const l = pts.slice(-n).map((p) => p.value); return l.length > 10 ? l.filter((x) => x <= v).length / l.length : null; };
// 점수 반영 비중 (시장 온도 점수 = 신호 점수의 가중평균, 🟢100 · 🟡50 · 🔴0)
const SCORE = { green: 100, yellow: 50, red: 0 };

// group 순서대로 화면에 묶어서 표시. vunit = 값 뒤 단위, cunit = 변화량 단위
const GROUPS = ['금리', '신용', '유동성', '변동성·달러', '수급'];
const INDICATORS = [
  // ----- 금리 -----
  {
    id: 't10y2y', mean: {"green":"경기 확장 기대가 정상적으로 반영된 상태","yellow":"경기 둔화 우려가 남아 있음 — 침체 신호를 지켜볼 구간","red":"채권시장이 경기침체를 예상하고 있음"}, weight: 1, rule: '🔴 0 미만(역전) · 🟡 역전 해소 후 1년 이내 또는 0.5%p 미만 · 🟢 그 외',
    signal: (v, c) => (v < 0 ? R('금리 역전 중 — 경기침체 선행 신호') : minSince(c.pts, 365) < 0 ? Y('역전이 풀린 지 1년 이내 — 과거 침체가 자주 온 구간') : v < 0.5 ? Y('금리차가 좁음 (평탄)') : G('정상 (우상향 금리 곡선)')),
     name: '장단기 금리차 (10년−2년)', vunit: '%p', cunit: '%p', digits: 2, group: '금리', ttl: DAY,
    fetch: withFallback(() => fred.series('T10Y2Y'), 'FRED T10Y2Y', () => treasury.series('10 Yr', '2 Yr'), '미 재무부 국채금리(10Y−2Y)'),
    why: '마이너스(역전)는 경기침체 선행 신호로 쓰여 왔고, 역전이 풀리며 다시 플러스로 가는 시점에 실제 침체가 온 경우가 많음',
  },
  {
    id: 'us10y', mean: {"green":"할인율 부담이 작아 성장주에 우호적","yellow":"고PER 성장주 밸류에이션에 다소 부담","red":"높은 금리가 주가 상승을 누르는 구간 — 성장주·레버리지에 역풍"}, weight: 1, rule: '🔴 4.75% 초과 또는 1개월 +0.4%p 이상 급등 · 🟡 4.0~4.75% · 🟢 4.0% 미만',
    signal: (v, c) => (c.c1m >= 0.4 ? R('1개월 새 급등 — 성장주 밸류에이션 부담') : v > 4.75 ? R('높은 금리 — 주식 할인율 부담 큼') : v >= 4 ? Y('다소 높은 금리') : G('부담 크지 않은 금리')),
     name: '미 10년물 국채금리', vunit: '%', cunit: '%p', digits: 2, group: '금리', ttl: DAY,
    fetch: withFallback(() => treasury.series('10 Yr'), '미 재무부 국채금리', () => fred.mirrorSeries('DGS10'), 'FRED DGS10 · GitHub 사본'),
    why: '주식 할인율의 기준. 오르면 미래 이익의 현재가치가 줄어 성장주·기술주 밸류에이션에 부담',
  },
  {
    id: 'us2y', mean: {"green":"연준 금리 기대가 안정적 — 정책 불확실성 낮음","yellow":"금리 기대가 빠르게 바뀌는 중 — 연준 발언·지표 주시","red":"시장이 급격한 정책 변화(또는 경기 급변)를 반영 중"}, weight: 0.5, rule: '🔴 1개월 ±0.5%p 이상 급변 · 🟡 ±0.3%p 이상 · 🟢 그 외 (수준보다 속도로 판단)',
    signal: (v, c) => (c.c1m == null ? null : Math.abs(c.c1m) >= 0.5 ? R(c.c1m < 0 ? '급락 — 경기 급랭·긴급 인하 기대' : '급등 — 긴축 우려') : Math.abs(c.c1m) >= 0.3 ? Y(c.c1m < 0 ? '빠르게 하락 중' : '빠르게 상승 중') : G('안정적 흐름')),
     name: '미 2년물 국채금리', vunit: '%', cunit: '%p', digits: 2, group: '금리', ttl: DAY,
    fetch: withFallback(() => treasury.series('2 Yr'), '미 재무부 국채금리', () => fred.mirrorSeries('DGS2'), 'FRED DGS2 · GitHub 사본'),
    why: '시장이 예상하는 연준 기준금리 경로를 가장 잘 반영. 급락하면 금리 인하(또는 경기 급랭) 기대',
  },
  // ----- 신용 -----
  {
    id: 'hy', mean: {"green":"기업 자금 조달이 원활 — 시장이 위험을 감수하는 분위기","yellow":"신용시장은 평범 — 특별한 경고는 아님","red":"위험한 회사에 돈 빌려주기를 꺼림 — 하락장 전조인 경우가 많음"}, weight: 2, rule: '🔴 5%p 초과 또는 1개월 +1%p 이상 확대 · 🟡 3.5~5%p · 🟢 3.5%p 미만',
    signal: (v, c) => (v > 5 || c.c1m >= 1 ? R('신용 스프레드 확대 — 위험회피') : v >= 3.5 ? Y('신용 스프레드 보통') : G('신용시장 안정 (돈 빌리기 쉬움)')),
     name: '하이일드 스프레드', vunit: '%p', cunit: '%p', digits: 2, group: '신용', ttl: DAY,
    fetch: fredOrMirror('BAMLH0A0HYM2'),
    why: '신용등급 낮은 회사채가 국채보다 더 받는 이자. 벌어지면 돈 빌려주기를 꺼린다는 뜻 → 위험회피',
  },
  // ----- 유동성 (단위 변환: WALCL·WTREGEN 백만 달러 → 조 달러, RRP 십억 달러 → 억 달러) -----
  {
    id: 'walcl', mean: {"green":"연준이 돈을 유지·확대 — 주식에 우호적인 유동성","yellow":"연준이 천천히 돈을 거둬들이는 중(QT) — 완만한 역풍","red":"유동성이 빠르게 줄어듦 — 위험자산에 역풍"}, weight: 1, rule: '🔴 1개월 −1.5% 이상 감소 · 🟡 감소(QT) · 🟢 증가',
    signal: (v, c) => (c.v1m == null ? null : (() => { const ch = v / c.v1m - 1; return ch <= -0.015 ? R('빠른 축소 — 유동성 회수') : ch < 0 ? Y('완만한 축소(QT) 진행') : G('유지·확대 — 유동성 우호'); })()),
     name: '연준 총자산', vunit: '조 달러', cunit: '조 달러', digits: 2, group: '유동성', ttl: DAY, weekly: true,
    fetch: scale(fredOrMirror('WALCL'), 1e-6),
    why: '연준이 푼 돈의 총량. 늘면(QE) 시장에 유동성 공급, 줄면(QT) 유동성 회수 → 위험자산에 역풍',
  },
  {
    id: 'rrp', mean: {"green":"대기 자금이 많아 유동성 충격을 흡수할 여유 있음","yellow":"대기 자금이 거의 없음 — 유동성 충격을 흡수할 여유가 적음"}, weight: 0.5, rule: '🟡 2,000억 달러 미만(완충 자금 부족) · 🟢 그 이상 (역레포 자체로 🔴는 주지 않음)',
    signal: (v) => (v < 2000 ? Y('완충 자금이 거의 소진 — 추가 유동성 공급원이 약함') : G('여유 자금 충분')),
     name: '역레포 (RRP) 잔고', vunit: '억 달러', cunit: '억 달러', digits: 1, group: '유동성', ttl: DAY,
    fetch: scale(fredOrMirror('RRPONTSYD'), 10),
    why: '금융기관이 연준에 맡겨 둔 여유 자금. 줄어들면 그 돈이 시장으로 나왔다는 뜻(유동성 +), 바닥나면 완충 장치가 사라짐',
  },
  {
    id: 'tga', mean: {"green":"정부 현금이 시중 돈을 빨아들이지 않는 상태","yellow":"정부가 현금을 쌓는 중 — 시중 유동성 약간 감소","red":"정부가 빠르게 현금을 쌓아 시중 돈이 줄어드는 중"}, weight: 0.5, rule: '🔴 1개월 +0.25조 달러 이상 증가 · 🟡 +0.1조 이상 · 🟢 그 외',
    signal: (v, c) => (c.c1m == null ? null : c.c1m >= 0.25 ? R('재무부가 빠르게 현금 축적 — 시중 유동성 흡수') : c.c1m >= 0.1 ? Y('재무부 현금 증가 중') : G('유동성 흡수 압력 낮음')),
     name: 'TGA (재무부 현금 잔고)', vunit: '조 달러', cunit: '조 달러', digits: 2, group: '유동성', ttl: DAY, weekly: true,
    fetch: scale(fredOrMirror('WTREGEN'), 1e-6),
    why: '미 재무부가 연준에 넣어 둔 현금. 늘면 시중 유동성을 빨아들이고(국채 발행), 줄면 시장에 돈이 풀림',
  },
  // ----- 변동성·달러 -----
  {
    id: 'vix', mean: {"green":"시장이 차분함 — 주식에 우호적인 환경","yellow":"흔들림이 커짐 — 하루 등락폭이 커질 수 있음","red":"공포 국면 — 급락 위험 (역사적으로는 바닥 근처인 경우도 많음)"}, weight: 2, rule: '🔴 30 초과 · 🟡 20~30 · 🟢 20 미만',
    signal: (v) => (v > 30 ? R('공포 구간 — 변동성 매우 큼') : v >= 20 ? Y('불안 — 평소보다 변동성 큼') : G('안정')),
     name: 'VIX (변동성 지수)', vunit: '', cunit: '', digits: 2, group: '변동성·달러', ttl: 3600000, // 무료·무제한이라 1시간마다
    source: 'Yahoo ^VIX', fetch: yahooSeries('^VIX'),
    why: 'S&P500 옵션으로 본 향후 30일 예상 변동폭. 높을수록 시장이 불안 → 레버리지 상품에 특히 불리',
  },
  {
    id: 'dxy', mean: {"green":"달러 안정 — 글로벌 자금 흐름 무난","yellow":"달러 강세 — 한국 등 신흥국 주식·원화에 부담","red":"달러 급등 — 외국인 자금 유출·원화 약세 압력, 위험자산에 역풍"}, weight: 1, rule: '🔴 1개월 +3% 이상 급등 · 🟡 +1.5% 이상 또는 108 초과 · 🟢 그 외',
    signal: (v, c) => (c.v1m == null ? null : (() => { const ch = v / c.v1m - 1; return ch >= 0.03 ? R('달러 급등 — 글로벌 유동성 긴축, 신흥국 부담') : ch >= 0.015 || v > 108 ? Y('강달러 흐름') : G('달러 안정'); })()),
     name: '달러인덱스 (DXY)', vunit: '', cunit: '', digits: 2, group: '변동성·달러', ttl: 3600000,
    source: 'Yahoo DX-Y.NYB', fetch: yahooSeries('DX-Y.NYB'),
    why: '주요 6개 통화 대비 달러 가치. 강달러는 글로벌 유동성 긴축·신흥국(한국 포함) 자금 유출과 함께 오는 경우가 많음',
  },
  // ----- 수급 (CFTC COT, 주간) -----
  ...Object.entries(cftc.CONTRACTS).map(([k, c]) => ({
    id: `cot_${k.toLowerCase()}`, mean: { green: '선물 포지션 쏠림이 크지 않음 — 특별한 신호 아님', yellow: '한쪽으로 크게 쏠림 — 반대 방향으로 급하게 되돌릴 가능성' }, weight: 0.5, rule: '🟡 최근 1년 중 상·하위 10% (쏠림 극단) · 🟢 그 외 (🔴는 주지 않음 — 극단 쏠림은 되돌림 위험이지 방향 신호가 아님)',
    signal: (v, c) => { const q = pctRank(c.pts, 52, v); return q == null ? null : q >= 0.9 ? Y('1년 중 매수 쪽으로 가장 치우친 수준 — 청산(하락) 되돌림 위험') : q <= 0.1 ? Y('1년 중 매도 쪽으로 가장 치우친 수준 — 숏커버(급등) 가능성') : G('쏠림 크지 않음'); }, name: `${c.name} 선물 · 헤지펀드 순포지션`, vunit: '계약', cunit: '계약', digits: 0, group: '수급', ttl: DAY, weekly: true,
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
  const out = {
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
        signal: last && ind.signal ? (() => { try { const g = ind.signal(last.value, { pts, c1w: w != null ? last.value - w : null, c1m: m != null ? last.value - m : null, v1m: m }); return g ? { ...g, mean: ind.mean?.[g.level] || null } : null; } catch { return null; } })() : null,
        rule: ind.rule || null, weight: ind.weight || 1,
      };
    }),
  };
  // 시장 온도 점수: 신호가 있는 지표만 가중평균 (높을수록 안정·위험선호에 우호적)
  const used = out.indicators.filter((m) => m.signal);
  const wsum = used.reduce((a, m) => a + m.weight, 0);
  const val = wsum ? Math.round(used.reduce((a, m) => a + SCORE[m.signal.level] * m.weight, 0) / wsum) : null;
  out.score = {
    value: val, used: used.length, total: out.indicators.length,
    level: val == null ? null : val >= 70 ? 'green' : val >= 40 ? 'yellow' : 'red',
    label: val == null ? '계산 불가' : val >= 70 ? '안정 — 위험자산에 우호적인 환경' : val >= 40 ? '주의 — 일부 지표에 경고' : '위험 — 위험회피 신호가 많음',
    counts: { green: used.filter((m) => m.signal.level === 'green').length, yellow: used.filter((m) => m.signal.level === 'yellow').length, red: used.filter((m) => m.signal.level === 'red').length },
    comment: val == null ? '' : (val >= 70 ? '대부분 지표가 안정 — 주식 등 위험자산에 우호적인 환경' : val >= 40 ? '안정과 경고가 섞여 있음 — 방향 베팅보다 위험 관리(비중·레버리지)에 신경 쓸 구간' : '경고 지표가 많음 — 레버리지·고위험 비중을 줄이고 방어적으로 볼 구간')
      + (used.some((m) => m.signal.level === 'red') ? ` · 부담 요인: ${used.filter((m) => m.signal.level === 'red').map((m) => m.name.replace(/ \(.*\)| · .*/g, '')).join(', ')}` : ''),
    rule: '🟢=100 · 🟡=50 · 🔴=0 을 지표별 비중(VIX·하이일드 2, 금리차·10년물·연준 총자산·달러 1, 나머지 0.5)으로 가중평균. 70 이상 안정 · 40~70 주의 · 40 미만 위험',
  };
  return out;
}

// ----- 보유 종목 내부자 거래 (SEC Form 4) -----
async function insiders(symbols) {
  const list = symbols.slice(0, 15);
  const out = [];
  for (const sym of list) out.push(await sec.insiders(sym).catch((e) => ({ symbol: sym, error: e.message })));
  return out;
}

module.exports = { dashboard, insiders, INDICATORS };
