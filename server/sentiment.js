// 옵션 · 공매도 · 다크풀 한 줄 종합 의견
// 기준값은 아래 상수에서 조정. tone: bull(매수 우위) / bear(매도 우위) / neutral / warn
const yahoo = require('./sources/yahoo');

const pc = (v, d = 1) => `${(v * 100).toFixed(d)}%`;

// ---------- 옵션 ----------
// 근거: Put/Call 비율(거래량·미결제약정), ATM 내재변동성 스큐(풋IV−콜IV), Max Pain 대비 현재가
const OPT = { pcrBull: 0.7, pcrBear: 1.0, pcrStrongBear: 1.3, skewBear: 0.05, skewBull: -0.02, maxPainGap: 0.05 };

async function options(sym, o) {
  // 가까운 만기 4개를 합산해서 판단 (단일 만기는 들쭉날쭉하므로)
  const exps = (o.expirations || []).slice(0, 4);
  const chains = await Promise.all(exps.map((d) => yahoo.options(sym, d).catch(() => null)));
  let cv = 0, pv = 0, coi = 0, poi = 0;
  for (const r of chains) {
    const c = r?.options?.[0];
    if (!c) continue;
    for (const x of c.calls) { cv += x.volume || 0; coi += x.openInterest || 0; }
    for (const x of c.puts) { pv += x.volume || 0; poi += x.openInterest || 0; }
  }
  const pcrV = cv ? pv / cv : null;
  const pcrOI = coi ? poi / coi : null;
  const px = o.underlying;
  // ATM 스큐 (가장 가까운 만기)
  const near = (arr) => arr.filter((x) => x.iv > 0.01).sort((a, b) => Math.abs(a.strike - px) - Math.abs(b.strike - px))[0];
  const ac = near(o.calls);
  const ap = near(o.puts);
  const skew = ac && ap ? ap.iv - ac.iv : null;

  let score = 0;
  const points = [];
  if (pcrV != null) {
    if (pcrV < OPT.pcrBull) { score += 2; points.push(`콜 거래량이 풋의 ${(1 / pcrV).toFixed(1)}배 — 상승 베팅 우세 (P/C ${pcrV.toFixed(2)})`); }
    else if (pcrV > OPT.pcrStrongBear) { score -= 2; points.push(`풋 거래량이 콜의 ${pcrV.toFixed(1)}배 — 하락 베팅·헤지 강함 (P/C ${pcrV.toFixed(2)})`); }
    else if (pcrV > OPT.pcrBear) { score -= 1; points.push(`풋 거래가 콜보다 많음 (P/C ${pcrV.toFixed(2)})`); }
    else points.push(`콜·풋 거래 비슷 (P/C ${pcrV.toFixed(2)})`);
  }
  if (pcrOI != null) {
    if (pcrOI < OPT.pcrBull) { score += 1; points.push(`쌓여 있는 포지션도 콜 우위 (미결제약정 P/C ${pcrOI.toFixed(2)})`); }
    else if (pcrOI > OPT.pcrStrongBear) { score -= 1; points.push(`쌓여 있는 포지션은 풋 우위 (미결제약정 P/C ${pcrOI.toFixed(2)})`); }
  }
  if (skew != null) {
    if (skew > OPT.skewBear) { score -= 1; points.push(`풋 변동성이 콜보다 ${pc(skew)}p 높음 — 하락 대비 수요 큼`); }
    else if (skew < OPT.skewBull) { score += 1; points.push(`콜 변동성이 더 높음 — 상승 기대 프리미엄`); }
  }
  const mp = o.summary?.maxPain;
  if (mp && px) {
    const gap = px / mp - 1;
    if (gap > OPT.maxPainGap) points.push(`현재가가 Max Pain(${mp})보다 ${pc(gap)} 높음 — 만기 전 하방 압력 가능`);
    else if (gap < -OPT.maxPainGap) points.push(`현재가가 Max Pain(${mp})보다 ${pc(-gap)} 낮음 — 만기 전 상방 압력 가능`);
  }
  let tone = 'neutral';
  let headline = '중립 — 매수·매도 베팅이 팽팽';
  if (score >= 3) { tone = 'bull'; headline = '매수세 강한 우위 — 옵션 시장은 상승에 베팅 중'; }
  else if (score >= 1) { tone = 'bull'; headline = '매수세 우위 — 상승 쪽 베팅이 조금 더 많음'; }
  else if (score <= -3) { tone = 'bear'; headline = '매도세 강한 우위 — 하락 베팅·헤지가 많음'; }
  else if (score <= -1) { tone = 'bear'; headline = '매도세 우위 — 하락 대비 쪽이 조금 더 많음'; }
  return { tone, headline, points, pcrV, pcrOI, score, basis: `가까운 만기 ${exps.length}개 합산 · 거래량 콜 ${cv.toLocaleString()} / 풋 ${pv.toLocaleString()}` };
}

// ---------- 공매도 ----------
// 근거: 유통주식 대비 공매도 잔고, Days to Cover, 전월 대비 잔고 변화, 최근 5일 vs 30일 공매도 비율
const SHORT = { lowFloat: 0.03, highFloat: 0.1, veryHighFloat: 0.2, highDtc: 5, trend: 0.1 };

function short(s) {
  const i = s.interest || {};
  const points = [];
  let level = null;
  let tone = 'neutral';
  if (i.shortPercentOfFloat != null) {
    const f = i.shortPercentOfFloat;
    if (f >= SHORT.veryHighFloat) { level = '매우 높음'; tone = 'bear'; }
    else if (f >= SHORT.highFloat) { level = '높은 편'; tone = 'bear'; }
    else if (f >= SHORT.lowFloat) level = '보통';
    else { level = '낮은 편'; tone = 'bull'; }
    points.push(`공매도 잔고 = ${i.approx ? '상장주식' : '유통주식'}의 ${pc(f)} (${level})`);
  }
  if (i.shortRatio != null) {
    points.push(i.shortRatio >= SHORT.highDtc ? `전부 되사는 데 ${i.shortRatio}일 — 숏커버(급등) 가능성 있음` : `전부 되사는 데 ${i.shortRatio}일 — 부담 크지 않음`);
  }
  let trendTxt = '';
  if (i.sharesShort && i.sharesShortPriorMonth) {
    const ch = i.sharesShort / i.sharesShortPriorMonth - 1;
    if (ch > SHORT.trend) trendTxt = '잔고 증가 중';
    else if (ch < -SHORT.trend) trendTxt = '잔고 감소 중';
    points.push(`전월 대비 잔고 ${ch >= 0 ? '+' : ''}${pc(ch)}`);
  }
  const d = s.daily || [];
  if (d.length >= 10) {
    const avg = (a) => a.reduce((x, y) => x + (y.shortRatio || 0), 0) / a.length;
    const r5 = avg(d.slice(-5));
    const r30 = avg(d);
    const diff = r5 - r30;
    points.push(`최근 5일 공매도 거래 비율 ${pc(r5)} (30일 평균 ${pc(r30)})${diff > 0.05 ? ' — 최근 공매도 거래 늘어남' : diff < -0.05 ? ' — 최근 공매도 거래 줄어듦' : ''}`);
    if (diff > 0.05 && !trendTxt) trendTxt = '최근 공매도 거래 증가';
    if (diff < -0.05 && !trendTxt) trendTxt = '최근 공매도 거래 감소';
  }
  const headline = level ? `공매도가 ${level === '매우 높음' ? '매우 높다' : level === '높은 편' ? '높은 편이다' : level === '보통' ? '보통 수준이다' : '낮은 편이다'}${trendTxt ? ` · ${trendTxt}` : ''}` : '공매도 잔고 데이터 없음';
  return { tone, headline, points, pctFloat: i.shortPercentOfFloat ?? null, approx: !!i.approx, dtc: i.shortRatio ?? null };
}

// ---------- 다크풀 ----------
// 근거: 최근 주 ATS 비중 vs 6개월 평균, 최근 5일 장외 비중 vs 30일 평균
// 다크풀은 매수/매도 방향이 공개되지 않음 → "거래 많음/적음"만 판단
function darkpool(d) {
  const points = [];
  const w = (d.weekly || []).filter((x) => x.atsRatio);
  let tone = 'neutral';
  let headline = '다크풀 데이터 부족';
  let atsRatio = null, rel = null;
  if (w.length >= 3) {
    const last = w[w.length - 1];
    const avg = w.slice(0, -1).reduce((a, x) => a + x.atsRatio, 0) / (w.length - 1);
    rel = last.atsRatio / avg - 1;
    atsRatio = last.atsRatio;
    if (rel > 0.2) { tone = 'warn'; headline = '다크풀 거래가 평소보다 많다 — 기관 대량 매매 활발'; }
    else if (rel < -0.2) headline = '다크풀 거래가 평소보다 적다 — 기관 대량 매매 한산';
    else headline = '다크풀 거래 평소 수준';
    points.push(`최근 주(${last.week}) 다크풀 비중 ${pc(last.atsRatio)} · 6개월 평균 ${pc(avg)} (${rel >= 0 ? '+' : ''}${pc(rel, 0)})`);
  }
  const o = (d.offExchange || []).filter((x) => x.ratio);
  if (o.length >= 10) {
    const a5 = o.slice(-5).reduce((a, x) => a + x.ratio, 0) / 5;
    const a30 = o.reduce((a, x) => a + x.ratio, 0) / o.length;
    points.push(`최근 5일 장외거래 비중 ${pc(a5)} (30일 평균 ${pc(a30)})${a5 > a30 * 1.1 ? ' — 늘어나는 중' : a5 < a30 * 0.9 ? ' — 줄어드는 중' : ''}`);
  }
  points.push('다크풀은 매수·매도 방향이 공개되지 않아, 주가 흐름과 함께 봐야 합니다');
  return { tone, headline, points, atsRatio, rel };
}

module.exports = { options, short, darkpool };
