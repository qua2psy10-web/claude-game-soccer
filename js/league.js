// リーグ戦モード：8チームの総当たり（1回戦総当たり7試合、またはホーム＆アウェー14試合）
import { TEAMS } from './data.js';
import { simMatch, played } from './tournament.js';

const KEY = 'fieldstriker11.league';
const rnd = Math.random;
export const SIZE = 8;   // 8チーム（オリジナルチームがあるときは9チームから8チームを選ぶ）

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// 日程：サークル方式。1チームを固定し、残りを1つずつ回す
function schedule(ids, legs) {
  const n = ids.length, fixed = ids[0];
  let rest = ids.slice(1);
  const rounds = [];
  // ホームとアウェーがなるべく交互に、回数も同じくらいになるように決める
  const last = {}, homes = {};
  for (const id of ids) { last[id] = null; homes[id] = 0; }
  const cost = (h, a) => (last[h] === true ? 2 : 0) + (last[a] === false ? 2 : 0) + (homes[h] - homes[a]) * 0.6;
  for (let r = 0; r < n - 1; r++) {
    const arr = [fixed, ...rest], games = [];
    for (let i = 0; i < n / 2; i++) {
      const a = arr[i], b = arr[n - 1 - i];
      const g = cost(a, b) <= cost(b, a) ? [a, b] : [b, a];
      last[g[0]] = true; last[g[1]] = false; homes[g[0]]++;
      games.push(g);
    }
    rounds.push(games);
    rest = [rest[rest.length - 1], ...rest.slice(0, -1)];
  }
  if (legs === 2) {
    const first = rounds.slice();
    for (const g of first) rounds.push(g.map(([h, a]) => [a, h]));
  }
  return rounds;
}

export function createLeague({ my, form, diff, len, legs }) {
  const others = shuffle(TEAMS.map(t => t.id).filter(id => id !== my)).slice(0, SIZE - 1);
  const ids = shuffle([my, ...others]);
  const matches = [];
  schedule(ids, legs).forEach((games, r) => games.forEach(([h, a]) => matches.push({ r: r + 1, h, a, hs: null, as: null })));
  return { v: 1, my, form, diff, len, legs, teams: ids, matches, rounds: (SIZE - 1) * legs, round: 1, last: [], done: false, champion: null, rank: null };
}

export function saveLeague(lg) { try { localStorage.setItem(KEY, JSON.stringify(lg)); } catch { /* 保存できない環境 */ } }
export function loadLeague() {
  try { const l = JSON.parse(localStorage.getItem(KEY)); return l && l.v === 1 ? l : null; } catch { return null; }
}
export function clearLeague() { try { localStorage.removeItem(KEY); } catch { /* 保存できない環境 */ } }

// 順位表：勝点 → 得失点差 → 総得点 → 勝ち数
export function table(lg) {
  const rows = lg.teams.map((id, i) => ({ id, i, p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pts: 0, form: [] }));
  const row = id => rows.find(r => r.id === id);
  for (const m of lg.matches) {
    if (!played(m)) continue;
    const h = row(m.h), a = row(m.a);
    h.p++; a.p++; h.gf += m.hs; h.ga += m.as; a.gf += m.as; a.ga += m.hs;
    if (m.hs > m.as) { h.w++; a.l++; h.pts += 3; h.form.push('w'); a.form.push('l'); }
    else if (m.hs < m.as) { a.w++; h.l++; a.pts += 3; h.form.push('l'); a.form.push('w'); }
    else { h.d++; a.d++; h.pts++; a.pts++; h.form.push('d'); a.form.push('d'); }
  }
  rows.sort((x, y) => y.pts - x.pts || (y.gf - y.ga) - (x.gf - x.ga) || y.gf - x.gf || y.w - x.w || x.i - y.i);
  return rows;
}
export const rankOf = (lg, id) => table(lg).findIndex(r => r.id === id) + 1;

export function nextMatch(lg) {
  if (lg.done) return null;
  return lg.matches.find(m => m.r === lg.round && (m.h === lg.my || m.a === lg.my)) || null;
}
export const myMatches = lg => lg.matches.filter(m => m.h === lg.my || m.a === lg.my);

// あなたの試合結果を記録し、同じ節の他の試合を進める
export function recordUser(lg, myGoals, oppGoals) {
  const m = nextMatch(lg);
  if (!m) return lg;
  const home = m.h === lg.my;
  m.hs = home ? myGoals : oppGoals; m.as = home ? oppGoals : myGoals;
  const round = lg.matches.filter(q => q.r === lg.round);
  round.forEach(q => { if (!played(q)) simMatch(q, false); });
  lg.last = round.map(q => lg.matches.indexOf(q));
  lg.round++;
  if (lg.round > lg.rounds) {
    lg.done = true;
    const t = table(lg);
    lg.champion = t[0].id;
    lg.rank = t.findIndex(r => r.id === lg.my) + 1;
  }
  return lg;
}

// 優勝が決まったか（残り試合で首位に追いつけるチームがない）
export function clinched(lg) {
  const t = table(lg);
  const left = id => lg.matches.filter(m => !played(m) && (m.h === id || m.a === id)).length;
  return t.slice(1).every(r => r.pts + left(r.id) * 3 < t[0].pts) ? t[0].id : null;
}

export function leagueLine(lg) {
  if (lg.done) return lg.rank === 1 ? 'リーグ優勝！' : `最終順位 ${lg.rank}位`;
  return `第${lg.round}節（全${lg.rounds}節）`;
}
