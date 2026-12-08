// 한국/미국 전 종목 목록 수집 + 검색
// - 한국: KRX KIND 상장법인목록 (코스피/코스닥/코넥스, 업종·주요제품 포함)
// - 미국: NASDAQ Trader 심볼 디렉터리 (NASDAQ/NYSE/AMEX/ARCA/BATS 전 종목 + ETF)
const fs = require('fs');
const path = require('path');
const { get } = require('./net');
const themes = require('./themes');

const DATA_DIR = path.join(__dirname, '..', 'data');
const FILE = path.join(DATA_DIR, 'universe.json');
const MAX_AGE = 24 * 3600 * 1000;

let universe = []; // {symbol, code, name, market, country, industry, products, etf}
let loading = null;

const US_EXCH = { N: 'NYSE', A: 'NYSE American', P: 'NYSE Arca', Z: 'Cboe BZX', V: 'IEX' };

function stripTags(s) {
  return s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').trim();
}

async function loadKR() {
  const buf = await get('https://kind.krx.co.kr/corpgeneral/corpList.do?method=download&searchType=13', { as: 'buffer' });
  const html = new TextDecoder('euc-kr').decode(buf);
  const rows = html.match(/<tr>[\s\S]*?<\/tr>/g) || [];
  const out = [];
  for (const r of rows) {
    const cells = (r.match(/<td[^>]*>[\s\S]*?<\/td>/g) || []).map(stripTags);
    if (cells.length < 6) continue;
    const [name, mkt, code, industry, products] = cells;
    const market = mkt.includes('코스닥') ? 'KOSDAQ' : mkt.includes('코넥스') ? 'KONEX' : 'KOSPI';
    const suffix = market === 'KOSPI' ? '.KS' : '.KQ';
    out.push({ symbol: code + suffix, code, name, market, country: 'KR', industry, products, etf: false });
  }
  return out;
}

// "NVIDIA Corporation - Common Stock" → "NVIDIA Corporation"
function cleanName(n) {
  return n.split(' - ')[0].replace(/\s+(Class [A-C] )?(Common Stock|Ordinary Shares|Common Shares)\s*$/i, '').trim();
}

function parsePipe(txt) {
  const lines = txt.trim().split(/\r?\n/);
  const head = lines.shift().split('|');
  return lines
    .filter((l) => !l.startsWith('File Creation Time'))
    .map((l) => Object.fromEntries(l.split('|').map((v, i) => [head[i], v])));
}

async function loadUS() {
  const [nq, ot] = await Promise.all([
    get('https://www.nasdaqtrader.com/dynamic/SymDir/nasdaqlisted.txt', { as: 'text' }),
    get('https://www.nasdaqtrader.com/dynamic/SymDir/otherlisted.txt', { as: 'text' }),
  ]);
  const out = [];
  for (const r of parsePipe(nq)) {
    if (r['Test Issue'] === 'Y' || !r.Symbol) continue;
    out.push({ symbol: r.Symbol.replace('.', '-'), code: r.Symbol, name: cleanName(r['Security Name']), market: 'NASDAQ', country: 'US', etf: r.ETF === 'Y' });
  }
  for (const r of parsePipe(ot)) {
    const s = r['ACT Symbol'];
    if (r['Test Issue'] === 'Y' || !s || s.includes('$')) continue;
    out.push({ symbol: s.replace('.', '-'), code: s, name: cleanName(r['Security Name']), market: US_EXCH[r.Exchange] || r.Exchange, country: 'US', etf: r.ETF === 'Y' });
  }
  return out;
}

async function refresh() {
  const [kr, us] = await Promise.allSettled([loadKR(), loadUS()]);
  // 한쪽 목록을 못 받아오면(클라우드 IP 차단 등) 기존 목록을 그대로 유지
  const keep = (c) => universe.filter((s) => s.country === c);
  const list = [...(kr.value?.length ? kr.value : keep('KR')), ...(us.value?.length ? us.value : keep('US'))];
  if (kr.status === 'rejected') console.warn('[symbols] KR 목록 실패:', kr.reason.message);
  if (us.status === 'rejected') console.warn('[symbols] US 목록 실패:', us.reason.message);
  if (list.length) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(list));
    universe = list;
  }
  console.log(`[symbols] 종목 ${universe.length}개 (KR ${kr.value?.length || 0} / US ${us.value?.length || 0})`);
}

async function ensure() {
  if (universe.length) return;
  if (!loading) {
    loading = (async () => {
      try {
        const st = fs.statSync(FILE);
        universe = JSON.parse(fs.readFileSync(FILE, 'utf8'));
        if (Date.now() - st.mtimeMs > MAX_AGE) refresh().catch(() => {});
        return;
      } catch {}
      await refresh();
    })();
  }
  await loading;
}

function withThemes(s) {
  return { ...s, themes: themes.themesOf(s) };
}

async function search(q, limit = 30) {
  await ensure();
  q = (q || '').trim().toUpperCase();
  if (!q) return [];
  const scored = [];
  for (const s of universe) {
    const name = s.name.toUpperCase();
    const code = s.code.toUpperCase();
    let score = -1;
    if (code === q) score = 100;
    else if (name === q) score = 95;
    else if (code.startsWith(q)) score = 80 - code.length;
    else if (name.startsWith(q)) score = 60 - name.length / 10;
    else if (name.includes(q)) score = 40 - name.length / 10;
    if (score >= 0) {
      if (!s.etf) score += 2;
      if (themes.isCurated(s)) score += 6; // 주요 종목 우선
      scored.push([score, s]);
    }
  }
  scored.sort((a, b) => b[0] - a[0]);
  return scored.slice(0, limit).map(([, s]) => withThemes(s));
}

async function lookup(symbol) {
  await ensure();
  const s = universe.find((x) => x.symbol === symbol);
  if (s) return withThemes(s);
  // 목록에 없는 심볼(지수 등)
  const country = /\.(KS|KQ)$/.test(symbol) || ['^KS11', '^KQ11', '^KS200'].includes(symbol) ? 'KR' : 'US';
  return { symbol, code: symbol.replace(/\.(KS|KQ)$/, ''), name: symbol, market: 'INDEX', country, etf: false, themes: themes.themesOf({ symbol }) };
}

async function all() {
  await ensure();
  return universe;
}

module.exports = { search, lookup, ensure, all, refresh };
