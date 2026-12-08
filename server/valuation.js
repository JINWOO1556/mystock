// 적정주가 산출 — 가격을 내는 14가지 방법 + 판단 지표
//
// [가격을 내는 방법] (가중평균에 들어감)
//  per      PER 방식             EPS(선행 우선) × 목표 PER
//  srim     S-RIM(사경인)         BPS + BPS × (ROE − r) / r            (w=1/0.9/0.8 밴드)
//  dcf      DCF                  주당 FCF를 n년 성장 → 할인 + 영구성장 터미널가치
//  analyst  애널리스트 목표가       컨센서스 평균
//  evEbitda EV/EBITDA 배수         (EBITDA × 목표배수 − 순부채) ÷ 주식수
//  owner    오너 어닝스(버핏)       (순이익 + 감가상각 − 유지보수 CAPEX) 를 DCF와 같은 방식으로 할인
//  pbr      적정 PBR(PBR-ROE)      BPS × (ROE − g) / (r − g)
//  peg      PEG 공정가치(피터 린치)   EPS × (이익성장률% + 배당수익률%)
//  grahamG  그레이엄 성장주 공식      EPS × (8.5 + 2g) × 4.4 / Y   (Y=우량 회사채 금리 %)
//  lynch    린치 이익선              EPS × 15
//  graham   그레이엄 넘버            √(22.5 × EPS × BPS)
//  psr      PSR 방식(켄 피셔)        주당매출 × 목표 PSR
//  ddm      배당할인모형(고든)        DPS × (1+g) / (r − g)
//  ncav     넷넷 NCAV(그레이엄)      (유동자산 − 총부채) ÷ 주식수
//
// [판단 지표] (가중평균에 넣지 않음)
//  reverseDcf 역 DCF(모부신)   지금 주가가 정당하려면 필요한 연 성장률
//  magic      마법공식(그린블라트) 이익수익률(EBIT/EV) + 투하자본수익률(ROIC)
//
// 신뢰도: 방법마다 기본 점수 + 종목 상황에 따른 가감 (적자, 배당 비중, ROE 상한, 애널리스트 수 등)
// reliabilityWeighting=true 이면 실제 반영 비중 = 설정 가중치 × 신뢰도
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, 'valuation.config.json');

function loadConfig() {
  return JSON.parse(fs.readFileSync(FILE, 'utf8'));
}

function saveConfig(cfg) {
  fs.writeFileSync(FILE, JSON.stringify(cfg, null, 2));
}

function paramsFor(country, symbol, extra = {}) {
  const cfg = loadConfig();
  const base = structuredClone(cfg[country] || cfg.US);
  const ov = cfg.overrides?.[symbol] || {};
  const merged = { ...base, ...ov, ...extra };
  for (const k of ['dcf', 'weights']) merged[k] = { ...base[k], ...(ov[k] || {}), ...(extra[k] || {}) };
  return merged;
}

const ok = (v) => Number.isFinite(v) && v > 0;
const fin = (v) => Number.isFinite(v);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

const META = {
  per: { name: 'PER 방식', who: '기본', base: 75 },
  srim: { name: 'S-RIM', who: '사경인', base: 75 },
  dcf: { name: 'DCF', who: '현금흐름할인', base: 80 },
  analyst: { name: '애널리스트 목표가', who: '컨센서스', base: 80 },
  evEbitda: { name: 'EV/EBITDA 배수', who: '실무 표준', base: 75 },
  owner: { name: '오너 어닝스', who: '워런 버핏', base: 70 },
  pbr: { name: '적정 PBR', who: 'PBR-ROE 모형', base: 65 },
  peg: { name: 'PEG 공정가치', who: '피터 린치', base: 60 },
  grahamG: { name: '그레이엄 성장주 공식', who: '벤저민 그레이엄', base: 55 },
  lynch: { name: '린치 이익선', who: '피터 린치', base: 50 },
  graham: { name: '그레이엄 넘버', who: '벤저민 그레이엄', base: 45 },
  psr: { name: 'PSR 방식', who: '켄 피셔', base: 45 },
  ddm: { name: '배당할인모형', who: '고든 성장모형', base: 50 },
  ncav: { name: '넷넷 NCAV', who: '벤저민 그레이엄', base: 30 },
};

function fmt(v) {
  if (!Number.isFinite(v)) return '-';
  return Math.abs(v) >= 1000 ? Math.round(v).toLocaleString() : v.toFixed(2);
}
const pc = (v) => `${(v * 100).toFixed(1)}%`;

/** n년 성장 후 영구성장 — DCF·오너어닝스 공용 */
function twoStage(cf0, g, years, dr, tg) {
  let pv = 0;
  let cf = cf0;
  for (let t = 1; t <= years; t++) {
    cf *= 1 + g;
    pv += cf / (1 + dr) ** t;
  }
  return pv + (cf * (1 + tg)) / (dr - tg) / (1 + dr) ** years;
}

/** 방법별 적정가. 각 항목 {key, name, who, value, low, high, formula|note, reliability, relNotes[]} */
function methods(inp, p) {
  const r = p.requiredReturn;
  const out = [];
  const add = (key, obj, adj = []) => {
    const m = META[key];
    let rel = m.base;
    const notes = [];
    for (const [d, why] of adj) { rel += d; notes.push(`${d > 0 ? '+' : ''}${d} ${why}`); }
    out.push({ key, name: m.name, who: m.who, ...obj, reliability: obj.value == null ? 0 : clamp(rel, 5, 95), relNotes: notes });
  };
  const loss = fin(inp.epsTTM) && inp.epsTTM <= 0;
  const roeCap = p.srimRoeCap ?? 0.4;
  const roe = fin(inp.roe) ? Math.min(inp.roe, roeCap) : null;
  const roeCapped = fin(inp.roe) && inp.roe > roeCap;
  const growth = fin(inp.growthEstimate) ? inp.growthEstimate : null;
  const dy = ok(inp.dps) && ok(inp.price) ? inp.dps / inp.price : 0;

  // PER
  const eps = ok(inp.epsForward) ? inp.epsForward : inp.epsTTM;
  if (ok(eps)) {
    const v = eps * p.targetPER;
    const adj = [];
    if (ok(inp.epsForward)) adj.push([5, '선행 EPS 사용']);
    if (ok(inp.epsForward) && ok(inp.epsTTM) && (inp.epsForward / inp.epsTTM > 1.6 || inp.epsForward / inp.epsTTM < 0.6)) adj.push([-15, '이익 변동 큼(TTM↔선행 차이)']);
    add('per', { value: v, low: v * (1 - p.perBand), high: v * (1 + p.perBand), formula: `EPS ${fmt(eps)}${ok(inp.epsForward) ? '(선행)' : '(TTM)'} × 목표PER ${p.targetPER}` }, adj);
  } else add('per', { value: null, note: 'EPS 적자/없음' });

  // S-RIM
  if (ok(inp.bps) && roe != null) {
    const f = (w) => (w >= 1 ? inp.bps + (inp.bps * (roe - r)) / r : inp.bps + (inp.bps * (roe - r) * w) / (1 + r - w));
    const vals = p.srimDecay.map(f).sort((a, b) => a - b);
    const v = f(p.srimDecay[0]);
    if (v > 0) {
      const adj = roeCapped ? [[-25, 'ROE 비정상적으로 높아 상한 적용']] : [];
      if (roe < r) adj.push([-10, 'ROE가 요구수익률보다 낮음']);
      add('srim', { value: v, low: vals[0], high: vals[vals.length - 1], formula: `BPS ${fmt(inp.bps)} + BPS×(ROE ${pc(roe)}${roeCapped ? `(상한, 실제 ${(inp.roe * 100).toFixed(0)}%)` : ''} − r ${pc(r)})/r` }, adj);
    } else add('srim', { value: null, note: 'ROE가 요구수익률보다 너무 낮음' });
  } else add('srim', { value: null, note: 'BPS/ROE 없음' });

  // DCF
  const d = p.dcf;
  const gAuto = d.growth ?? growth ?? 0.05;
  const gDcf = clamp(gAuto, -0.05, d.growthCap);
  if (ok(inp.fcfPerShare)) {
    const v = twoStage(inp.fcfPerShare, gDcf, d.years, d.discountRate, d.terminalGrowth);
    const adj = [];
    if (gAuto > d.growthCap) adj.push([-10, '성장률 상한 적용']);
    if (d.growth == null && growth == null) adj.push([-10, '성장률 추정치 없음(5% 가정)']);
    add('dcf', { value: v, low: v * 0.8, high: v * 1.2, formula: `주당FCF ${fmt(inp.fcfPerShare)}, 성장 ${pc(gDcf)}×${d.years}년, 할인 ${pc(d.discountRate)}, 영구 ${pc(d.terminalGrowth)}` }, adj);
  } else add('dcf', { value: null, note: 'FCF 음수/없음' });

  // 애널리스트
  if (ok(inp.targetMean)) {
    const adj = [];
    if (inp.analystCount != null && inp.analystCount < 5) adj.push([-20, `애널리스트 ${inp.analystCount}명뿐`]);
    if (inp.analystCount >= 20) adj.push([5, `애널리스트 ${inp.analystCount}명`]);
    add('analyst', { value: inp.targetMean, low: inp.targetLow || inp.targetMean, high: inp.targetHigh || inp.targetMean, formula: `컨센서스 평균${inp.analystCount ? ` (${inp.analystCount}명)` : ''}` }, adj);
  } else add('analyst', { value: null, note: '컨센서스 없음' });

  // EV/EBITDA
  if (ok(inp.ebitda) && ok(inp.shares)) {
    const nd = fin(inp.netDebt) ? inp.netDebt : 0;
    const v = (inp.ebitda * p.targetEvEbitda - nd) / inp.shares;
    const adj = fin(inp.netDebt) ? [] : [[-10, '순부채 데이터 없음']];
    if (v > 0) add('evEbitda', { value: v, low: (inp.ebitda * p.targetEvEbitda * 0.8 - nd) / inp.shares, high: (inp.ebitda * p.targetEvEbitda * 1.2 - nd) / inp.shares, formula: `(EBITDA ${fmt(inp.ebitda / inp.shares)}/주 × ${p.targetEvEbitda}배 − 순부채 ${fmt(nd / inp.shares)}/주)` }, adj);
    else add('evEbitda', { value: null, note: '순부채가 기업가치보다 큼' });
  } else add('evEbitda', { value: null, note: 'EBITDA 없음' });

  // 오너 어닝스
  if (fin(inp.niPerShare) && fin(inp.daPerShare) && fin(inp.capexPerShare)) {
    const oe = inp.niPerShare + inp.daPerShare - Math.abs(inp.capexPerShare) * p.maintenanceCapexRatio;
    if (oe > 0) {
      const v = twoStage(oe, gDcf, d.years, r, d.terminalGrowth);
      add('owner', { value: v, low: v * 0.8, high: v * 1.2, formula: `(순이익 ${fmt(inp.niPerShare)} + 감가상각 ${fmt(inp.daPerShare)} − CAPEX ${fmt(Math.abs(inp.capexPerShare))}×${p.maintenanceCapexRatio}) 성장 ${pc(gDcf)}, 할인 r ${pc(r)}` });
    } else add('owner', { value: null, note: '오너 어닝스 음수' });
  } else add('owner', { value: null, note: '감가상각/CAPEX 없음' });

  // 적정 PBR
  if (ok(inp.bps) && roe != null && roe > p.pbrGrowth) {
    const g = p.pbrGrowth;
    const jp = (roe - g) / (r - g);
    const v = inp.bps * jp;
    add('pbr', { value: v, low: v * 0.85, high: v * 1.15, formula: `BPS ${fmt(inp.bps)} × 적정PBR ${jp.toFixed(2)} = (ROE ${pc(roe)} − g ${pc(g)})/(r ${pc(r)} − g)` }, roeCapped ? [[-25, 'ROE 상한 적용']] : []);
  } else add('pbr', { value: null, note: 'ROE가 성장률보다 낮음/없음' });

  // PEG (피터 린치)
  if (ok(inp.epsTTM) && growth != null && growth > 0) {
    const gp = Math.min(growth, p.pegGrowthCap) * 100;
    const fairPE = gp + dy * 100;
    const v = inp.epsTTM * fairPE;
    const adj = [];
    if (growth > p.pegGrowthCap) adj.push([-15, `성장률 ${pc(growth)} → 상한 ${pc(p.pegGrowthCap)}`]);
    if (growth < 0.05) adj.push([-15, '저성장주(린치 방식 부적합)']);
    add('peg', { value: v, low: v * 0.8, high: v * 1.2, formula: `EPS ${fmt(inp.epsTTM)} × (성장률 ${gp.toFixed(1)} + 배당률 ${(dy * 100).toFixed(1)}) = 적정PER ${fairPE.toFixed(1)}` }, adj);
  } else add('peg', { value: null, note: '적자이거나 성장률 없음' });

  // 그레이엄 성장주 공식
  const Y = (p.aaaYield ?? (fin(inp.bondYield) ? inp.bondYield + (p.aaaSpread ?? 0.008) : null));
  if (ok(inp.epsTTM) && growth != null && ok(Y)) {
    const g = clamp(growth, 0, p.grahamGrowthCap) * 100;
    const v = (inp.epsTTM * (8.5 + 2 * g) * 4.4) / (Y * 100);
    const adj = growth > p.grahamGrowthCap ? [[-10, '성장률 상한 적용']] : [];
    add('grahamG', { value: v, low: v * 0.85, high: v * 1.15, formula: `EPS ${fmt(inp.epsTTM)} × (8.5 + 2×${g.toFixed(1)}) × 4.4 / ${(Y * 100).toFixed(2)}(우량채 금리)` }, adj);
  } else add('grahamG', { value: null, note: '적자이거나 성장률/금리 없음' });

  // 린치 이익선
  if (ok(inp.epsTTM)) {
    const v = inp.epsTTM * p.lynchMultiple;
    add('lynch', { value: v, low: v * 0.85, high: v * 1.15, formula: `EPS ${fmt(inp.epsTTM)} × ${p.lynchMultiple}` }, growth != null && growth > 0.2 ? [[-15, '고성장주에는 보수적']] : []);
  } else add('lynch', { value: null, note: 'EPS 적자/없음' });

  // 그레이엄 넘버
  if (ok(inp.epsTTM) && ok(inp.bps)) {
    const v = Math.sqrt(22.5 * inp.epsTTM * inp.bps);
    add('graham', { value: v, low: v * 0.9, high: v * 1.1, formula: `√(22.5 × EPS ${fmt(inp.epsTTM)} × BPS ${fmt(inp.bps)})` }, roeCapped ? [[-15, '자본이 작아(자사주 매입) 과소평가']] : []);
  } else add('graham', { value: null, note: 'EPS/BPS 부족' });

  // PSR
  if (ok(inp.revenuePerShare)) {
    const v = inp.revenuePerShare * p.targetPSR;
    add('psr', { value: v, low: v * 0.75, high: v * 1.25, formula: `주당매출 ${fmt(inp.revenuePerShare)} × 목표PSR ${p.targetPSR}` }, loss ? [[30, '적자 기업 — 이익 기반 방법을 못 쓰므로 유효']] : [[-5, '흑자 기업은 이익 기반이 더 정확']]);
  } else add('psr', { value: null, note: '매출 없음' });

  // DDM
  if (ok(inp.dps)) {
    const g = Math.min(p.ddmGrowth, r - 0.01);
    const v = (inp.dps * (1 + g)) / (r - g);
    const adj = [];
    if (dy >= 0.03) adj.push([20, `배당수익률 ${pc(dy)} — 배당주`]);
    else if (dy < 0.01) adj.push([-30, `배당수익률 ${pc(dy)} — 배당 비중 작아 부적합`]);
    add('ddm', { value: v, low: v * 0.8, high: v * 1.2, formula: `DPS ${fmt(inp.dps)} × (1+${pc(g)}) / (r ${pc(r)} − g)` }, adj);
  } else add('ddm', { value: null, note: '배당 없음' });

  // NCAV
  if (fin(inp.currentAssets) && fin(inp.totalLiabilities) && ok(inp.shares)) {
    const v = (inp.currentAssets - inp.totalLiabilities) / inp.shares;
    if (v > 0) {
      const adj = ok(inp.price) && v < inp.price * 0.3 ? [[-10, '청산가치 — 계속기업 가치와 거리 멂']] : [[30, '주가가 청산가치 근처 — 넷넷 후보']];
      add('ncav', { value: v, low: v * (2 / 3), high: v, formula: `(유동자산 − 총부채) ${fmt(inp.currentAssets / inp.shares)} − ${fmt(inp.totalLiabilities / inp.shares)} /주 · 그레이엄 매수선 = ×2/3` }, adj);
    } else add('ncav', { value: null, note: '유동자산 < 총부채 (청산가치 음수)' });
  } else add('ncav', { value: null, note: '유동자산/부채 없음' });

  return out;
}

/** 가중평균 (reliabilityWeighting이면 가중치 × 신뢰도) */
function blend(ms, p) {
  let w = 0, v = 0, l = 0, h = 0;
  for (const m of ms) {
    m.weight = p.weights[m.key] || 0;
    m.rawWeight = m.value == null ? 0 : m.weight * (p.reliabilityWeighting ? m.reliability / 100 : 1);
    if (!m.rawWeight) continue;
    w += m.rawWeight;
    v += m.rawWeight * m.value;
    l += m.rawWeight * m.low;
    h += m.rawWeight * m.high;
  }
  for (const m of ms) m.effectiveWeight = w ? m.rawWeight / w : 0;
  return w ? { fair: v / w, low: l / w, high: h / w } : { fair: null, low: null, high: null };
}

/** 역 DCF: 주가 = DCF(g) 가 되는 g */
function reverseDcf(inp, p) {
  if (!ok(inp.fcfPerShare) || !ok(inp.price)) return { value: null, note: 'FCF 음수/없음' };
  const d = p.dcf;
  const f = (g) => twoStage(inp.fcfPerShare, g, d.years, d.discountRate, d.terminalGrowth) - inp.price;
  let lo = -0.5, hi = 2;
  if (f(lo) > 0) return { value: lo, note: '주가가 매우 낮음 (역성장도 정당화)' };
  if (f(hi) < 0) return { value: null, note: '연 200% 성장으로도 설명 안 됨' };
  for (let i = 0; i < 80; i++) {
    const m = (lo + hi) / 2;
    if (f(m) > 0) hi = m; else lo = m;
  }
  const g = (lo + hi) / 2;
  const est = inp.growthEstimate;
  let verdict = '';
  if (fin(est)) verdict = g > est * 1.3 ? '시장 기대가 추정 성장률보다 높음 → 고평가 쪽' : g < est * 0.7 ? '시장 기대가 추정 성장률보다 낮음 → 저평가 쪽' : '시장 기대 ≈ 추정 성장률 → 적정';
  return { value: g, estimate: est ?? null, verdict, formula: `주당FCF ${fmt(inp.fcfPerShare)}, ${d.years}년, 할인 ${pc(d.discountRate)}, 영구 ${pc(d.terminalGrowth)} 로 현재가 ${fmt(inp.price)} 를 맞추는 성장률` };
}

/** 마법공식 지표 */
function magic(inp) {
  if (!fin(inp.ebit) || !ok(inp.marketCap)) return { value: null, note: 'EBIT/시가총액 없음' };
  const ev = inp.marketCap + (fin(inp.netDebt) ? inp.netDebt : 0);
  const ey = ev > 0 ? inp.ebit / ev : null;
  const roic = ok(inp.investedCapital) ? (inp.ebit * (1 - 0.22)) / inp.investedCapital : null;
  let grade = '보통';
  if (ey != null && roic != null) {
    if (ey >= 0.1 && roic >= 0.2) grade = '매우 좋음 (싸고 좋은 회사)';
    else if (ey >= 0.07 && roic >= 0.15) grade = '좋음';
    else if (ey < 0.03) grade = '비쌈 (이익 대비 기업가치 높음)';
  }
  return { earningsYield: ey, roic, grade };
}

function compute(inp, p) {
  const ms = methods(inp, p);
  const b = blend(ms, p);
  ms.sort((a, b2) => b2.reliability - a.reliability || (b2.value != null) - (a.value != null));
  return {
    ...b,
    upside: b.fair && inp.price ? b.fair / inp.price - 1 : null,
    methods: ms,
    indicators: { reverseDcf: reverseDcf(inp, p), magic: magic(inp) },
  };
}

/**
 * 연도별 적정주가 히스토리 (차트용).
 * points: [{date, ...inp 필드}] — 결산 기준. current: 오늘 시점 compute() 결과.
 */
function history(points, p, current, today) {
  const rows = points
    .filter((x) => x.date)
    .map((x) => {
      const ms = methods(x, p);
      const b = blend(ms, p);
      const row = { date: x.date, avg: b.fair };
      for (const m of ms) row[m.key] = m.value;
      return row;
    });
  if (current && today) {
    const row = { date: today, avg: current.fair, current: true };
    for (const m of current.methods) row[m.key] = m.value;
    rows.push(row);
  }
  return rows;
}

module.exports = { compute, history, paramsFor, loadConfig, saveConfig, META };
