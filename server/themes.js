// 카테고리(테마) — themes.json 을 수정하면 서버 재시작 없이 반영됨
const fs = require('fs');
const path = require('path');
const FILE = path.join(__dirname, 'themes.json');

let data = null;
let mtime = 0;
let checked = 0;
function load() {
  if (data && Date.now() - checked < 2000) return data;
  checked = Date.now();
  const st = fs.statSync(FILE);
  if (!data || st.mtimeMs !== mtime) {
    data = JSON.parse(fs.readFileSync(FILE, 'utf8')).themes;
    mtime = st.mtimeMs;
  }
  return data;
}

function themesOf(s) {
  const out = [];
  const isKR = s.country === 'KR';
  for (const t of load()) {
    if (isKR) {
      if (t.members.KR.includes(s.code)) { out.push(t.name); continue; }
      const text = `${s.industry || ''} ${s.products || ''}`;
      if (t.keywords.some((k) => text.includes(k))) out.push(t.name);
    } else if (t.members.US.includes(s.code) || t.members.US.includes(s.symbol)) {
      out.push(t.name);
    }
  }
  return out;
}

/** 테마 전체 구성 종목 (큐레이션 + 키워드 자동편입) */
function members(id, universe) {
  const t = load().find((x) => x.id === id);
  if (!t) return null;
  const list = [];
  const seen = new Set();
  const add = (s) => { if (s && !seen.has(s.symbol)) { seen.add(s.symbol); list.push({ ...s, curated: true }); } };
  for (const code of t.members.KR) add(universe.find((u) => u.country === 'KR' && u.code === code));
  for (const tk of t.members.US) add(universe.find((u) => u.country === 'US' && u.code === tk));
  if (t.keywords.length) {
    for (const u of universe) {
      if (u.country !== 'KR' || seen.has(u.symbol)) continue;
      const text = `${u.industry || ''} ${u.products || ''}`;
      if (t.keywords.some((k) => text.includes(k))) { seen.add(u.symbol); list.push({ ...u, curated: false }); }
    }
  }
  return { id: t.id, name: t.name, icon: t.icon || '📁', desc: t.desc || '', members: list };
}

function isCurated(s) {
  return load().some((t) => (s.country === 'KR' ? t.members.KR : t.members.US).includes(s.code));
}

function list() {
  return load().map((t) => ({ id: t.id, name: t.name, icon: t.icon || '📁', desc: t.desc || '', kr: t.members.KR.length, us: t.members.US.length }));
}

module.exports = { themesOf, members, list, isCurated };
