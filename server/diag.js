// 데이터 소스 연결 진단: 각 사이트가 응답하는지만 확인 (데이터 내용은 내보내지 않음)
// GET /healthz/sources — 로그인 불필요, 60초 캐시
const { get, cached, yahooGet, SEC_UA } = require('./net');

const CHECKS = [
  ['yahoo-chart', () => get('https://query1.finance.yahoo.com/v8/finance/chart/AAPL?interval=1d&range=5d')],
  ['yahoo-chart-q2', () => get('https://query2.finance.yahoo.com/v8/finance/chart/AAPL?interval=1d&range=5d')],
  ['yahoo-quote(crumb)', () => yahooGet('https://query2.finance.yahoo.com/v7/finance/quote?symbols=AAPL')],
  ['naver-kr', () => get('https://m.stock.naver.com/api/stock/005930/basic')],
  ['naver-us', () => get('https://api.stock.naver.com/stock/AAPL.O/basic')],
  ['naver-index', () => get('https://m.stock.naver.com/api/index/KOSPI/basic')],
  ['sec', () => get('https://data.sec.gov/submissions/CIK0000320193.json', { headers: { 'User-Agent': SEC_UA } })],
  ['finra', () => get('https://cdn.finra.org/equity/regsho/daily/CNMSshvol20261208.txt', { as: 'text' })],
  ['nasdaq', () => get('https://api.nasdaq.com/api/quote/AAPL/short-interest?assetClass=stocks', { headers: { Accept: 'application/json', Origin: 'https://www.nasdaq.com', Referer: 'https://www.nasdaq.com/' } })],
  ['fred', async () => {
    try { await get('https://api.stlouisfed.org/fred/series?series_id=T10Y2Y&file_type=json' + (process.env.FRED_API_KEY ? '&api_key=' + process.env.FRED_API_KEY : '')); }
    catch (e) { if (e.status === 400 && !process.env.FRED_API_KEY) return; throw new Error('HTTP ' + (e.status || e.name)); }
  }],
  ['krx-kind', () => get('https://kind.krx.co.kr/corpgeneral/corpList.do?method=download&marketType=stockMkt', { as: 'buffer' })],
];

async function sources() {
  return cached('diag:sources', 60, async () => {
    const out = {};
    await Promise.all(CHECKS.map(async ([name, fn]) => {
      const t = Date.now();
      try {
        await fn();
        out[name] = { ok: true, ms: Date.now() - t };
      } catch (e) {
        out[name] = { ok: false, ms: Date.now() - t, error: String(e.status || e.cause?.code || e.name || 'error') + ' ' + String(e.message || '').replace(/https?:\/\/\S+/g, '').slice(0, 80) };
      }
    }));
    return { at: new Date().toISOString(), region: process.env.RENDER_REGION || null, fredKey: !!process.env.FRED_API_KEY, sources: out };
  });
}

module.exports = { sources };
