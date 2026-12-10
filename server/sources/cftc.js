// CFTC COT (Commitments of Traders) — 금융선물 보고서(TFF, Traders in Financial Futures), 키 불필요
// 매주 화요일 기준 포지션을 금요일에 공개. 레버리지 펀드(헤지펀드 등)와 자산운용사(연기금·뮤추얼펀드 등) 구분
const { get, cached } = require('../net');

const CONTRACTS = {
  ES: { code: '13874A', name: 'S&P500 E-mini' },
  NQ: { code: '209742', name: '나스닥100 E-mini' },
};

/** 주간 포지션 [{date, lev, am, oi}] — lev/am = 순포지션(롱−숏, 계약 수) */
async function positions(key, weeks = 80) {
  const c = CONTRACTS[key];
  return cached(`cftc:${key}`, 6 * 3600, async () => {
    const sel = 'report_date_as_yyyy_mm_dd,open_interest_all,asset_mgr_positions_long,asset_mgr_positions_short,lev_money_positions_long,lev_money_positions_short';
    const url = `https://publicreporting.cftc.gov/resource/gpe5-46if.json?cftc_contract_market_code=${c.code}&$order=report_date_as_yyyy_mm_dd%20DESC&$limit=${weeks}&$select=${sel}`;
    const rows = await get(url, { timeout: 25000 });
    if (!rows?.length) throw new Error(`CFTC ${c.name} 데이터 없음`);
    return rows
      .map((r) => ({
        date: r.report_date_as_yyyy_mm_dd.slice(0, 10),
        lev: +r.lev_money_positions_long - +r.lev_money_positions_short,
        am: +r.asset_mgr_positions_long - +r.asset_mgr_positions_short,
        oi: +r.open_interest_all,
      }))
      .reverse();
  });
}

module.exports = { positions, CONTRACTS };
