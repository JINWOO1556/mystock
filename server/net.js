// 공통 HTTP 유틸: 메모리 캐시 + Yahoo crumb 관리
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36';
const SEC_UA = 'mystock-personal-app contact@example.com'; // SEC는 User-Agent에 연락처 형식 요구

const cache = new Map();

/** ttl(초) 동안 결과를 캐시하는 래퍼 */
async function cached(key, ttlSec, fn) {
  const hit = cache.get(key);
  const now = Date.now();
  if (hit && hit.exp > now) return hit.val;
  if (hit && hit.pending) return hit.pending;
  const pending = fn().then(
    (val) => { cache.set(key, { val, exp: now + ttlSec * 1000 }); return val; },
    (err) => { cache.delete(key); throw err; }
  );
  cache.set(key, { pending, exp: 0 });
  return pending;
}

async function get(url, { headers = {}, as = 'json', timeout = 15000 } = {}) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: '*/*', ...headers },
    signal: AbortSignal.timeout(timeout),
  });
  if (!res.ok) {
    const e = new Error(`HTTP ${res.status} ${url}`);
    e.status = res.status;
    throw e;
  }
  if (as === 'json') return res.json();
  if (as === 'buffer') return Buffer.from(await res.arrayBuffer());
  return res.text();
}

async function post(url, body, { headers = {} } = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'User-Agent': UA, 'Content-Type': 'application/json', Accept: 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
  return res.json();
}

// ---- Yahoo crumb (옵션/quoteSummary/quote 에 필요) ----
let yahooAuth = null; // { cookie, crumb, exp }
let crumbBlockedUntil = process.env.YAHOO_FORCE_BLOCK ? Infinity : 0; // YAHOO_FORCE_BLOCK=1 → 차단 상황 테스트용; // 클라우드 IP는 Yahoo가 429로 막는 경우가 많음 → 막히면 10분간 시도 안 함
async function yahooCrumb(force = false) {
  if (!force && yahooAuth && yahooAuth.exp > Date.now()) return yahooAuth;
  if (Date.now() < crumbBlockedUntil) {
    const e = new Error('Yahoo 인증(crumb) 차단 중');
    e.status = 429;
    throw e;
  }
  const r = await fetch('https://fc.yahoo.com', { headers: { 'User-Agent': UA }, redirect: 'manual' }).catch(() => null);
  const setCookie = r ? r.headers.getSetCookie?.() || [] : [];
  const cookie = setCookie.map((c) => c.split(';')[0]).join('; ');
  let crumb = null;
  let lastErr = null;
  for (const host of ['query2', 'query1']) {
    try {
      crumb = await get(`https://${host}.finance.yahoo.com/v1/test/getcrumb`, { headers: { Cookie: cookie }, as: 'text' });
      if (crumb && crumb.length < 40) break;
      crumb = null;
    } catch (e) { lastErr = e; }
  }
  if (!crumb) {
    crumbBlockedUntil = Date.now() + 10 * 60 * 1000;
    throw lastErr || new Error('Yahoo crumb 발급 실패');
  }
  yahooAuth = { cookie, crumb, exp: Date.now() + 6 * 3600 * 1000 };
  return yahooAuth;
}
const yahooBlocked = () => Date.now() < crumbBlockedUntil;

/** crumb 이 필요한 Yahoo API 호출 (실패 시 1회 재발급) */
async function yahooGet(url) {
  for (let i = 0; i < 2; i++) {
    const { cookie, crumb } = await yahooCrumb(i > 0);
    const sep = url.includes('?') ? '&' : '?';
    try {
      return await get(`${url}${sep}crumb=${encodeURIComponent(crumb)}`, { headers: { Cookie: cookie } });
    } catch (e) {
      if (i === 1 || (e.status !== 401 && e.status !== 403)) throw e;
    }
  }
}

module.exports = { get, post, cached, yahooGet, yahooBlocked, UA, SEC_UA };
