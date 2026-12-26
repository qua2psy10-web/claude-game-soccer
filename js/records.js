// 通算成績：最後まで戦った試合と大会の結果をブラウザに保存する
const KEY = 'fieldstriker11.records';
const blank = () => ({ p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pkw: 0, pkl: 0 });

export function emptyRecords() {
  return { v: 1, all: blank(), team: {}, vs: {}, scorers: {}, cups: { n: 0, won: 0, final: 0, semi: 0, group: 0, byTeam: {} },
    leagues: { n: 0, won: 0, best: 0, byTeam: {} },
    run: { win: 0, unbeaten: 0, bestWin: 0, bestUnbeaten: 0 }, best: null, recent: [] };
}

export function loadRecords() {
  try {
    const r = JSON.parse(localStorage.getItem(KEY));
    if (r && r.v === 1) return Object.assign(emptyRecords(), r);
  } catch { /* 読めないときは空から */ }
  return emptyRecords();
}
export function saveRecords(r) { try { localStorage.setItem(KEY, JSON.stringify(r)); } catch { /* 保存できない環境 */ } }
export function clearRecords() { try { localStorage.removeItem(KEY); } catch { /* 無視 */ } }

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

// m: { my, opp, gf, ga, pk: [自分, 相手] | null, cup: bool, lg: bool, weather, night, scorers: [選手名…] }
export function addMatch(r, m) {
  const res = m.gf > m.ga ? 'w' : m.gf < m.ga ? 'l' : 'd';
  const add = s => {
    s.p++; s[res]++; s.gf += m.gf; s.ga += m.ga;
    if (m.pk) { if (m.pk[0] > m.pk[1]) s.pkw++; else s.pkl++; }
  };
  add(r.all);
  add(r.team[m.my] || (r.team[m.my] = blank()));
  add(r.vs[m.opp] || (r.vs[m.opp] = blank()));
  for (const n of m.scorers) { const k = `${m.my}|${n}`; r.scorers[k] = (r.scorers[k] || 0) + 1; }
  // 連勝・無敗（PK戦で勝った試合は引き分けとして数える）
  const run = r.run;
  run.win = res === 'w' ? run.win + 1 : 0;
  run.unbeaten = res === 'l' ? 0 : run.unbeaten + 1;
  run.bestWin = Math.max(run.bestWin, run.win);
  run.bestUnbeaten = Math.max(run.bestUnbeaten, run.unbeaten);
  const date = today();
  const margin = m.gf - m.ga;
  if (margin > 0 && (!r.best || margin > r.best.gf - r.best.ga || (margin === r.best.gf - r.best.ga && m.gf > r.best.gf))) {
    r.best = { my: m.my, opp: m.opp, gf: m.gf, ga: m.ga, date };
  }
  r.recent.unshift({ date, my: m.my, opp: m.opp, gf: m.gf, ga: m.ga, pk: m.pk, cup: !!m.cup, lg: !!m.lg, w: m.weather, n: !!m.night });
  r.recent = r.recent.slice(0, 10);
  return res;
}

// 大会が終わったときに1回だけ呼ぶ
export function addCup(r, cup) {
  const c = r.cups;
  c.n++;
  if (cup.champion === cup.my) { c.won++; c.byTeam[cup.my] = (c.byTeam[cup.my] || 0) + 1; }
  else if (cup.out === 'final') c.final++;
  else if (cup.out === 'semi') c.semi++;
  else c.group++;
}

// リーグ戦が終わったときに1回だけ呼ぶ
export function addLeague(r, lg) {
  const c = r.leagues;
  c.n++;
  if (lg.rank === 1) { c.won++; c.byTeam[lg.my] = (c.byTeam[lg.my] || 0) + 1; }
  c.best = c.best ? Math.min(c.best, lg.rank) : lg.rank;
}

export function topScorers(r, n = 5) {
  return Object.entries(r.scorers).map(([k, g]) => { const [team, name] = k.split('|'); return { team, name, g }; })
    .sort((a, b) => b.g - a.g || a.name.localeCompare(b.name, 'ja')).slice(0, n);
}
