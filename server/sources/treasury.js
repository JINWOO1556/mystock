// 미 재무부 공식 국채 수익률 곡선 (일간 CSV, 키 불필요)
// FRED가 클라우드 서버 접속을 막아서(타임아웃) 금리 지표의 대체 소스로 사용
const { get, cached } = require('../net');

const url = (y) => `https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/${y}/all?type=daily_treasury_yield_curve&field_tdr_date_value=${y}&page&_format=csv`;

/** 올해 + 작년 수익률 곡선 → [{date, '2 Yr': 4.78, '10 Yr': 4.92, ...}] (오래된 날짜 → 최신) */
async function curve() {
  return cached('ust:curve', 3600, async () => {
    const y = new Date().getUTCFullYear();
    const texts = await Promise.all([y - 1, y].map((yr) => get(url(yr), { as: 'text', timeout: 20000 }).catch(() => '')));
    const rows = [];
    for (const t of texts) {
      const lines = t.trim().split(/\r?\n/);
      if (lines.length < 2) continue;
      const head = lines[0].split(',').map((h) => h.replace(/"/g, '').trim());
      for (const ln of lines.slice(1)) {
        const c = ln.split(',');
        const [mm, dd, yyyy] = c[0].split('/');
        if (!yyyy) continue;
        const r = { date: `${yyyy}-${mm}-${dd}` };
        head.forEach((h, i) => { if (i && c[i] !== '' && isFinite(+c[i])) r[h] = +c[i]; });
        rows.push(r);
      }
    }
    if (!rows.length) throw new Error('미 재무부 금리 데이터 없음');
    return rows.sort((a, b) => (a.date < b.date ? -1 : 1));
  });
}

/** 만기별 시계열, 또는 두 만기의 차이(예: '10 Yr' − '2 Yr') */
async function series(tenor, minus) {
  const rows = await curve();
  return rows
    .filter((r) => r[tenor] != null && (!minus || r[minus] != null))
    .map((r) => ({ date: r.date, value: Math.round((r[tenor] - (minus ? r[minus] : 0)) * 1000) / 1000 }));
}

module.exports = { curve, series };
