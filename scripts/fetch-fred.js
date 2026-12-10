// GitHub Actions 에서 하루 1회 실행: FRED 시계열을 받아 JSON 으로 저장
// (FRED 가 Render 클라우드 서버의 접속을 막아서, GitHub 서버가 대신 받아 `data` 브랜치에 올림)
// 사용: FRED_API_KEY=... node scripts/fetch-fred.js out/fred.json
// 키가 없으면 FRED 접속 가능 여부만 확인하고 파일은 만들지 않음
const fs = require('fs');
const path = require('path');

// 앱에서 쓰는 FRED 시계열 (2단계 지표 포함)
const SERIES = {
  T10Y2Y: '장단기 금리차 10Y-2Y',
  BAMLH0A0HYM2: '하이일드 스프레드 (ICE BofA)',
  DGS10: '미 10년물',
  DGS2: '미 2년물',
  WALCL: '연준 총자산',
  RRPONTSYD: '역레포(RRP)',
  WTREGEN: 'TGA(재무부 일반계정)',
};
const DAYS = 420;

async function fetchSeries(id, key) {
  const start = new Date(Date.now() - DAYS * 86400000).toISOString().slice(0, 10);
  const url = `https://api.stlouisfed.org/fred/series/observations?series_id=${id}&file_type=json&observation_start=${start}&api_key=${key}`;
  const r = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const j = await r.json();
  return (j.observations || []).filter((o) => o.value !== '.' && isFinite(+o.value)).map((o) => [o.date, +o.value]);
}

(async () => {
  const out = process.argv[2] || 'fred.json';
  const key = process.env.FRED_API_KEY;
  // 접속 확인 (키 없이 요청하면 400 = 서버까지는 닿음)
  const t = Date.now();
  try {
    const r = await fetch('https://api.stlouisfed.org/fred/series?series_id=T10Y2Y&file_type=json', { signal: AbortSignal.timeout(20000) });
    console.log(`FRED 접속: HTTP ${r.status} (${Date.now() - t}ms) — 400 이면 정상(키 없이 요청했기 때문)`);
  } catch (e) {
    console.log(`FRED 접속 실패: ${e.name} ${e.message} (${Date.now() - t}ms)`);
    process.exitCode = 1;
    return;
  }
  if (!key) {
    console.log('FRED_API_KEY 시크릿이 없어 데이터는 받지 않음 (접속 확인만)');
    return;
  }
  const data = { updatedAt: new Date().toISOString(), series: {}, errors: {} };
  for (const id of Object.keys(SERIES)) {
    try {
      data.series[id] = await fetchSeries(id, key);
      console.log(`${id}: ${data.series[id].length}개, 마지막 ${JSON.stringify(data.series[id].at(-1))}`);
    } catch (e) {
      data.errors[id] = e.message;
      console.log(`${id}: 실패 ${e.message}`);
    }
  }
  if (!Object.keys(data.series).length) { process.exitCode = 1; return; }
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(data));
  console.log(`저장: ${out}`);
})();
