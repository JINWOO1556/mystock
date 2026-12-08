// SEC EDGAR: 미국 종목 공시(8-K, 10-Q, 10-K, Form 4 등) — 무료, 키 불필요
const { get, cached, SEC_UA } = require('../net');

const H = { 'User-Agent': SEC_UA };

async function cikMap() {
  return cached('sec:tickers', 86400, async () => {
    const j = await get('https://www.sec.gov/files/company_tickers.json', { headers: H });
    const m = {};
    for (const v of Object.values(j)) m[v.ticker.toUpperCase()] = v.cik_str;
    return m;
  });
}

const FORM_KO = {
  '10-K': '연간보고서', '10-Q': '분기보고서', '8-K': '수시공시(주요사항)', '4': '내부자 거래', '3': '내부자 최초보유',
  'S-1': '증권신고서(IPO)', 'DEF 14A': '주총 위임장', 'SC 13G': '5% 지분보고', 'SC 13G/A': '5% 지분보고(정정)',
  'SC 13D': '5% 지분(경영참여)', '144': '내부자 매도예정', '20-F': '외국기업 연간보고서', '6-K': '외국기업 수시공시', '424B2': '증권발행 설명서',
};

async function filings(ticker) {
  const cik = (await cikMap())[ticker.toUpperCase().replace('-', '.')] || (await cikMap())[ticker.toUpperCase()];
  if (!cik) return [];
  return cached(`sec:sub:${cik}`, 60, async () => {
    const j = await get(`https://data.sec.gov/submissions/CIK${String(cik).padStart(10, '0')}.json`, { headers: H });
    const r = j.filings.recent;
    const out = [];
    for (let i = 0; i < Math.min(r.form.length, 60); i++) {
      const acc = r.accessionNumber[i].replace(/-/g, '');
      out.push({
        id: r.accessionNumber[i],
        title: `${r.form[i]} ${FORM_KO[r.form[i]] ? `· ${FORM_KO[r.form[i]]}` : ''}${r.primaryDocDescription[i] ? ` — ${r.primaryDocDescription[i]}` : ''}`,
        form: r.form[i],
        date: r.acceptanceDateTime[i] || r.filingDate[i],
        source: 'SEC EDGAR',
        url: `https://www.sec.gov/Archives/edgar/data/${cik}/${acc}/${r.primaryDocument[i]}`,
      });
    }
    return out;
  });
}

// XBRL 재무 데이터 (Yahoo 에서 빠진 항목 보강용)
const FACT_TAGS = {
  TotalRevenue: ['Revenues', 'RevenueFromContractWithCustomerExcludingAssessedTax', 'SalesRevenueNet', 'RevenueFromContractWithCustomerIncludingAssessedTax'],
  DilutedEPS: ['EarningsPerShareDiluted'],
  DilutedAverageShares: ['WeightedAverageNumberOfDilutedSharesOutstanding'],
  NetIncome: ['NetIncomeLoss'],
  OperatingIncome: ['OperatingIncomeLoss'],
  GrossProfit: ['GrossProfit'],
  StockholdersEquity: ['StockholdersEquity'],
};

async function facts(ticker) {
  const map = await cikMap();
  const cik = map[ticker.toUpperCase().replace('-', '.')] || map[ticker.toUpperCase()];
  if (!cik) return null;
  return cached(`sec:facts:${cik}`, 3600, async () => {
    const j = await get(`https://data.sec.gov/api/xbrl/companyfacts/CIK${String(cik).padStart(10, '0')}.json`, { headers: H, timeout: 30000 });
    const g = j.facts?.['us-gaap'] || {};
    const out = { annual: {}, quarterly: {} };
    for (const [key, tags] of Object.entries(FACT_TAGS)) {
      for (const tag of tags) {
        const units = g[tag]?.units;
        if (!units) continue;
        const arr = Object.values(units)[0];
        for (const f of arr) {
          const days = f.start ? (new Date(f.end) - new Date(f.start)) / 86400000 : null;
          // 재무상태(시점) 항목은 start 없음
          const bucket = days == null ? (f.form === '10-K' ? 'annual' : 'quarterly') : days > 350 && days < 380 ? 'annual' : days > 80 && days < 100 ? 'quarterly' : null;
          if (!bucket) continue;
          const m = (out[bucket][key] ||= {});
          if (m[f.end] == null) m[f.end] = f.val;
          if (days == null && bucket === 'annual') (out.quarterly[key] ||= {})[f.end] ??= f.val;
        }
      }
    }
    return out;
  });
}

module.exports = { filings, facts };
