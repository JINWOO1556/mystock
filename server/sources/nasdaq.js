// Nasdaq.com 공개 API — Yahoo 인증(crumb)이 막힐 때(클라우드 IP) 옵션·공매도 잔고 대체 소스
// 한계: 옵션 내재변동성(IV) 없음, 가까운 만기 위주, 공매도 잔고는 월 2회(결제일 기준)
const { get, cached } = require('../net');

const H = { Accept: 'application/json, text/plain, */*', Origin: 'https://www.nasdaq.com', Referer: 'https://www.nasdaq.com/' };
const n = (v) => {
  if (v == null || v === '--' || v === '') return null;
  const x = Number(String(v).replace(/[$,%\s]/g, ''));
  return isFinite(x) ? x : null;
};
const toEpoch = (label) => {
  const t = Date.parse(label + ' UTC');
  return isFinite(t) ? Math.floor(t / 1000) : null;
};

/** 옵션 체인 → Yahoo options() 와 같은 모양으로 반환 */
async function options(symbol, date) {
  const all = await cached(`nq:opt:${symbol}`, 120, async () => {
    const j = await get(`https://api.nasdaq.com/api/quote/${encodeURIComponent(symbol)}/option-chain?assetclass=stocks&limit=3000`, { headers: H });
    const rows = j?.data?.table?.rows || [];
    const px = n(/\$([\d.,]+)/.exec(j?.data?.lastTrade || '')?.[1]);
    const byExp = new Map();
    let cur = null;
    for (const r of rows) {
      if (r.expirygroup) { cur = toEpoch(r.expirygroup); if (cur && !byExp.has(cur)) byExp.set(cur, { calls: [], puts: [] }); continue; }
      if (!cur || r.strike == null) continue;
      const k = n(r.strike);
      const e = byExp.get(cur);
      const mk = (p, isCall) => ({
        strike: k, lastPrice: n(r[p + 'Last']), bid: n(r[p + 'Bid']), ask: n(r[p + 'Ask']), change: n(r[p + 'Change']), percentChange: null,
        volume: n(r[p + 'Volume']) || 0, openInterest: n(r[p + 'Openinterest']) || 0, impliedVolatility: null,
        inTheMoney: px != null ? (isCall ? k < px : k > px) : false, contractSymbol: null,
      });
      e.calls.push(mk('c_', true));
      e.puts.push(mk('p_', false));
    }
    return { px, byExp };
  });
  const exps = [...all.byExp.keys()].sort((a, b) => a - b);
  if (!exps.length) return null;
  const pick = date && all.byExp.has(+date) ? +date : exps[0];
  const ch = all.byExp.get(pick);
  return {
    quote: { regularMarketPrice: all.px }, expirationDates: exps, source: 'nasdaq',
    options: [{ expirationDate: pick, calls: ch.calls, puts: ch.puts }],
  };
}

/** 공매도 잔고 (결제일 기준, 월 2회) */
async function shortInterest(symbol) {
  return cached(`nq:si:${symbol}`, 3600, async () => {
    const j = await get(`https://api.nasdaq.com/api/quote/${encodeURIComponent(symbol)}/short-interest?assetClass=stocks`, { headers: H });
    const rows = j?.data?.shortInterestTable?.rows || [];
    if (!rows.length) return null;
    const [a, , c] = rows; // 최신, (2주 전), 한 달 전
    return {
      sharesShort: n(a.interest), sharesShortPriorMonth: c ? n(c.interest) : null,
      shortRatio: a.daysToCover != null ? Math.round(n(a.daysToCover) * 100) / 100 : null, date: a.settlementDate,
    };
  });
}

module.exports = { options, shortInterest };
