// FRED (미 세인트루이스 연준) 경제 시계열 — API 키 필요 (환경변수 FRED_API_KEY)
// 키 발급: https://fredaccount.stlouisfed.org/apikeys (무료)
const { get } = require('../net');

const hasKey = () => !!process.env.FRED_API_KEY;

/** 시계열 관측값 [{date:'YYYY-MM-DD', value:Number}] — 결측('.')은 제외 */
async function series(id, { days = 400 } = {}) {
  if (!hasKey()) {
    const e = new Error('FRED_API_KEY 미설정 (.env 또는 Render 환경변수에 등록 필요)');
    e.code = 'NO_KEY';
    throw e;
  }
  const start = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
  const url = `https://api.stlouisfed.org/fred/series/observations?series_id=${encodeURIComponent(id)}&file_type=json&observation_start=${start}&api_key=${encodeURIComponent(process.env.FRED_API_KEY)}`;
  let j;
  try {
    j = await get(url, { timeout: 20000 });
  } catch (e) {
    // 오류 메시지에 키가 담긴 URL이 들어가지 않도록 정리
    const err = new Error(`FRED 요청 실패 (HTTP ${e.status || e.cause?.code || e.name})`);
    err.status = e.status;
    throw err;
  }
  const out = (j.observations || [])
    .filter((o) => o.value !== '.' && o.value !== '' && isFinite(+o.value))
    .map((o) => ({ date: o.date, value: +o.value }));
  if (!out.length) throw new Error(`FRED ${id} 데이터 없음`);
  return out;
}

module.exports = { series, hasKey };
