// FINRA: 공매도 거래량(Reg SHO 일별) + 다크풀(ATS 주간) — 무료, 키 불필요
// - Reg SHO 일별 파일의 TotalVolume = 장외(TRF) 보고 거래량 → "장외/다크 거래 비중" 근사치
// - ATS 주간 데이터 = 실제 다크풀(대체거래시스템) 체결량 (2~4주 지연 공개)
const { get, post, cached } = require('../net');

const fileCache = new Map(); // yyyymmdd -> Map(symbol -> [short, exempt, total])

function ymd(d) {
  return d.toISOString().slice(0, 10).replace(/-/g, '');
}

async function dailyFile(date) {
  if (fileCache.has(date)) return fileCache.get(date);
  let map = null;
  try {
    const txt = await get(`https://cdn.finra.org/equity/regsho/daily/CNMSshvol${date}.txt`, { as: 'text' });
    map = new Map();
    for (const line of txt.split('\n')) {
      const p = line.split('|');
      if (p.length < 5 || p[0] === 'Date') continue;
      map.set(p[1], [parseFloat(p[2]), parseFloat(p[3]), parseFloat(p[4])]);
    }
  } catch (e) {
    if (e.status !== 403 && e.status !== 404) throw e; // 휴장일 등
  }
  // 오늘 파일은 장 마감 후 생성되므로 없으면 캐시하지 않음
  if (map || date < ymd(new Date(Date.now() - 2 * 86400000))) fileCache.set(date, map);
  return map;
}

/** 최근 N 거래일 공매도 거래량 */
async function shortVolume(ticker, days = 30) {
  const sym = ticker.replace('-', '.');
  const out = [];
  const d = new Date();
  let tries = 0;
  const dates = [];
  while (dates.length < days + 12 && tries < 60) {
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) dates.push(ymd(d));
    d.setUTCDate(d.getUTCDate() - 1);
    tries++;
  }
  const files = await Promise.all(dates.map((dt) => dailyFile(dt).catch(() => null)));
  for (let i = 0; i < dates.length && out.length < days; i++) {
    const row = files[i]?.get(sym);
    if (!row) continue;
    const [shortV, exempt, total] = row;
    const ds = dates[i];
    out.push({ date: `${ds.slice(0, 4)}-${ds.slice(4, 6)}-${ds.slice(6)}`, short: Math.round(shortV), exempt: Math.round(exempt), offExchange: Math.round(total), shortRatio: total ? shortV / total : null });
  }
  return out.reverse();
}

/** ATS(다크풀) 주간 체결량 — 최근 약 6개월 */
async function atsWeekly(ticker) {
  const sym = ticker.replace('-', '.');
  return cached(`ats:${sym}`, 3600, async () => {
    const start = new Date(Date.now() - 200 * 86400000).toISOString().slice(0, 10);
    const end = new Date().toISOString().slice(0, 10);
    const rows = await post('https://api.finra.org/data/group/otcMarket/name/weeklySummary', {
      limit: 200,
      compareFilters: [
        { compareType: 'equal', fieldName: 'issueSymbolIdentifier', fieldValue: sym },
        { compareType: 'equal', fieldName: 'summaryTypeCode', fieldValue: 'ATS_W_SMBL' },
      ],
      dateRangeFilters: [{ fieldName: 'weekStartDate', startDate: start, endDate: end }],
    });
    const byWeek = new Map();
    for (const r of rows || []) {
      const w = byWeek.get(r.weekStartDate) || { week: r.weekStartDate, shares: 0, trades: 0, notional: 0 };
      w.shares += r.totalWeeklyShareQuantity || 0;
      w.trades += r.totalWeeklyTradeCount || 0;
      w.notional += r.totalNotionalSum || 0;
      byWeek.set(r.weekStartDate, w);
    }
    return [...byWeek.values()].sort((a, b) => a.week.localeCompare(b.week));
  });
}

/** 다크풀 참여 업체(ATS)별 최근 주간 체결량 */
async function atsByVenue(ticker) {
  const sym = ticker.replace('-', '.');
  return cached(`atsv:${sym}`, 3600, async () => {
    const start = new Date(Date.now() - 45 * 86400000).toISOString().slice(0, 10);
    const rows = await post('https://api.finra.org/data/group/otcMarket/name/weeklySummary', {
      limit: 500,
      compareFilters: [
        { compareType: 'equal', fieldName: 'issueSymbolIdentifier', fieldValue: sym },
        { compareType: 'equal', fieldName: 'summaryTypeCode', fieldValue: 'ATS_W_SMBL_FIRM' },
      ],
      dateRangeFilters: [{ fieldName: 'weekStartDate', startDate: start, endDate: new Date().toISOString().slice(0, 10) }],
    });
    if (!rows?.length) return { week: null, venues: [] };
    const latest = rows.map((r) => r.weekStartDate).sort().pop();
    const venues = rows
      .filter((r) => r.weekStartDate === latest)
      .map((r) => ({ name: r.marketParticipantName, mpid: r.MPID, shares: r.totalWeeklyShareQuantity, trades: r.totalWeeklyTradeCount }))
      .sort((a, b) => b.shares - a.shares);
    return { week: latest, venues };
  });
}

module.exports = { shortVolume, atsWeekly, atsByVenue };
