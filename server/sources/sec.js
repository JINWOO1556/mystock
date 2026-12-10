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
  TotalAssets: ['Assets'],
  TotalLiabilitiesNetMinorityInterest: ['Liabilities'],
  CurrentAssets: ['AssetsCurrent'],
  CurrentLiabilities: ['LiabilitiesCurrent'],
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

// ----- 내부자 거래 (Form 4) — 최근 days 일, 장내 매수(P)·매도(S)만 집계 -----
// 코드: P=장내 매수, S=장내 매도 (스톡옵션 행사·증여·보상 지급 등은 제외 → 실제 돈을 넣은 매수가 핵심 신호)
const tag = (xml, name) => {
  // <name><value>123</value><footnoteId .../></name> 처럼 각주가 붙어도 값만 꺼냄
  const m = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(xml);
  if (!m) return null;
  const v = /<value>\s*([^<]*?)\s*<\/value>/.exec(m[1]);
  return (v ? v[1] : m[1].replace(/<[^>]+>/g, '')).trim();
};

async function form4(cik, acc, doc) {
  // primaryDocument 가 'xslF345X06/xxx.xml'(HTML 변환본) 이면 원본 XML 경로로
  const file = doc.replace(/^xsl[^/]+\//, '');
  return cached(`sec:f4:${acc}`, 7 * 86400, async () => {
    const xml = await get(`https://www.sec.gov/Archives/edgar/data/${cik}/${acc.replace(/-/g, '')}/${file}`, { headers: H, as: 'text', timeout: 20000 });
    const owner = tag(xml, 'rptOwnerName') || '';
    const title = tag(xml, 'officerTitle') || (tag(xml, 'isDirector') === '1' || tag(xml, 'isDirector') === 'true' ? '이사' : tag(xml, 'isTenPercentOwner') === '1' ? '10% 주주' : '');
    const plan = /<aff10b5One>\s*(1|true)\s*<\/aff10b5One>/.test(xml); // 사전 계획(10b5-1) 거래 여부
    const tx = [];
    for (const m of xml.matchAll(/<nonDerivativeTransaction>([\s\S]*?)<\/nonDerivativeTransaction>/g)) {
      const t = m[1];
      const code = tag(t, 'transactionCode');
      if (code !== 'P' && code !== 'S') continue;
      const shares = +tag(t, 'transactionShares') || 0;
      const price = +tag(t, 'transactionPricePerShare') || 0;
      tx.push({ code, date: tag(t, 'transactionDate'), shares, price, value: shares * price });
    }
    return { owner, title, plan, tx };
  });
}

async function insiders(ticker, days = 90) {
  const map = await cikMap();
  const cik = map[ticker.toUpperCase().replace('-', '.')] || map[ticker.toUpperCase()];
  if (!cik) return { symbol: ticker, none: 'SEC 등록 기업이 아님 (ETF·외국/한국 종목은 Form 4 없음)' };
  return cached(`sec:ins:${cik}:${days}`, 6 * 3600, async () => {
    const j = await get(`https://data.sec.gov/submissions/CIK${String(cik).padStart(10, '0')}.json`, { headers: H });
    const r = j.filings.recent;
    const since = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
    const idx = [];
    for (let i = 0; i < r.form.length && idx.length < 40; i++) if (r.form[i] === '4' && r.filingDate[i] >= since) idx.push(i);
    const docs = [];
    for (let k = 0; k < idx.length; k += 4) { // SEC 요청 제한(초당 10회) 고려해 4개씩
      const part = await Promise.all(idx.slice(k, k + 4).map((i) => form4(cik, r.accessionNumber[i], r.primaryDocument[i]).catch(() => null)));
      docs.push(...part);
    }
    const buys = [], sells = [];
    for (const d of docs.filter(Boolean)) for (const t of d.tx) (t.code === 'P' ? buys : sells).push({ ...t, owner: d.owner, title: d.title, plan: d.plan });
    const sum = (a) => a.reduce((s, t) => s + t.value, 0);
    return {
      symbol: ticker, days, filings: idx.length, more: idx.length >= 40,
      buys: { count: buys.length, value: sum(buys), people: [...new Set(buys.map((b) => b.owner))].length, latest: buys.sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 3) },
      sells: { count: sells.length, value: sum(sells), people: [...new Set(sells.map((b) => b.owner))].length, planned: sells.filter((s) => s.plan).length },
    };
  });
}

module.exports = { filings, facts, insiders };
