// 大会モード：8チームを2組に分けた総当たり → 各組上位2チームで準決勝・決勝
import { TEAMS } from './data.js';

const KEY = 'fieldstriker11.cup';
const rnd = Math.random;
const team = id => TEAMS.find(t => t.id === id);
export const GROUPS = ['A', 'B'];
export const STAGE_NAME = { group: 'グループリーグ', semi: '準決勝', final: '決勝', done: '大会終了' };

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

export function createCup({ my, form, diff, len }) {
  const others = shuffle(TEAMS.map(t => t.id).filter(id => id !== my));
  const myGroup = rnd() < 0.5 ? 'A' : 'B';
  const groups = { A: [], B: [] };
  groups[myGroup] = [my, ...others.slice(0, 3)];
  groups[myGroup === 'A' ? 'B' : 'A'] = others.slice(3, 7);
  const matches = [];
  for (const g of GROUPS) {
    const [a, b, c, d] = groups[g];
    // 各節の組み合わせ。先頭のチームはいつも1試合目
    [[[a, b], [c, d]], [[a, c], [b, d]], [[a, d], [b, c]]].forEach((round, r) =>
      round.forEach(([h, w]) => matches.push({ stage: 'group', g, r: r + 1, h, a: w, hs: null, as: null, pk: null })));
  }
  return { v: 1, my, form, diff, len, myGroup, groups, matches, round: 1, stage: 'group', last: [], champion: null, out: null };
}

export function saveCup(cup) { try { localStorage.setItem(KEY, JSON.stringify(cup)); } catch { /* 保存できない環境 */ } }
export function loadCup() {
  try { const c = JSON.parse(localStorage.getItem(KEY)); return c && c.v === 1 ? c : null; } catch { return null; }
}
export function clearCup() { try { localStorage.removeItem(KEY); } catch { /* 保存できない環境 */ } }

export const played = m => m.hs !== null;
export function winner(m) {
  if (!played(m)) return null;
  if (m.hs !== m.as) return m.hs > m.as ? m.h : m.a;
  if (m.pk) return m.pk[0] > m.pk[1] ? m.h : m.a;
  return null;
}

// 順位表：勝点 → 得失点差 → 総得点 → 直接対決 → 組分けの順
export function standings(cup, g) {
  const rows = cup.groups[g].map((id, i) => ({ id, i, p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pts: 0 }));
  const row = id => rows.find(r => r.id === id);
  for (const m of cup.matches) {
    if (m.g !== g || !played(m)) continue;
    const h = row(m.h), a = row(m.a);
    h.p++; a.p++; h.gf += m.hs; h.ga += m.as; a.gf += m.as; a.ga += m.hs;
    if (m.hs > m.as) { h.w++; a.l++; h.pts += 3; } else if (m.hs < m.as) { a.w++; h.l++; a.pts += 3; } else { h.d++; a.d++; h.pts++; a.pts++; }
  }
  const h2h = (x, y) => {
    const m = cup.matches.find(q => q.g === g && played(q) && (q.h === x.id && q.a === y.id || q.h === y.id && q.a === x.id));
    if (!m || m.hs === m.as) return 0;
    return winner(m) === x.id ? -1 : 1;
  };
  rows.sort((x, y) => y.pts - x.pts || (y.gf - y.ga) - (x.gf - x.ga) || y.gf - x.gf || h2h(x, y) || x.i - y.i);
  return rows;
}

// CPU同士の試合：総合力の差で得点の期待値を変える
function goals(lambda) {
  const L = Math.exp(-lambda); let k = 0, p = 1;
  do { k++; p *= rnd(); } while (p > L);
  return k - 1;
}
export function simMatch(m, knockout) {
  const rh = team(m.h).rating, ra = team(m.a).rating;
  m.hs = goals(1.3 * Math.exp((rh - ra) * 0.06));
  m.as = goals(1.3 * Math.exp((ra - rh) * 0.06));
  if (knockout && m.hs === m.as) m.pk = simShootout();
  return m;
}
function simShootout() {
  const s = [0, 0], n = [0, 0];
  for (let k = 0; ; k++) {
    const i = k % 2;
    if (rnd() < 0.76) s[i]++;
    n[i]++;
    const rem = j => Math.max(0, 5 - n[j]);
    if (n[0] <= 5 && n[1] <= 5) {
      if (s[0] + rem(0) < s[1] || s[1] + rem(1) < s[0]) return s;
      if (n[0] === 5 && n[1] === 5 && s[0] !== s[1]) return s;
    } else if (n[0] === n[1] && s[0] !== s[1]) return s;
  }
}

// あなたの次の試合（なければ null）
export function nextMatch(cup) {
  if (cup.stage === 'done') return null;
  if (cup.stage === 'group') return cup.matches.find(m => m.r === cup.round && (m.h === cup.my || m.a === cup.my) && !played(m)) || null;
  const list = cup.stage === 'semi' ? cup.semis : [cup.final];
  return list.find(m => (m.h === cup.my || m.a === cup.my) && !played(m)) || null;
}

// あなたの試合結果を記録し、同じ節（ラウンド）の他の試合を進めて次の段階へ
export function recordUser(cup, myGoals, oppGoals, pk) {
  const m = nextMatch(cup);
  if (!m) return cup;
  const home = m.h === cup.my;
  m.hs = home ? myGoals : oppGoals; m.as = home ? oppGoals : myGoals;
  m.pk = pk ? (home ? [pk[0], pk[1]] : [pk[1], pk[0]]) : null;
  if (cup.stage === 'group') {
    const round = cup.matches.filter(q => q.r === cup.round);
    round.forEach(q => { if (!played(q)) simMatch(q, false); });
    cup.last = round.map(q => cup.matches.indexOf(q));
    cup.round++;
    if (cup.round > 3) startKnockout(cup);
  } else if (cup.stage === 'semi') {
    cup.semis.forEach(q => { if (!played(q)) simMatch(q, true); });
    cup.last = [];
    toFinal(cup);
  } else if (cup.stage === 'final') {
    finish(cup);
  }
  return cup;
}

function startKnockout(cup) {
  const A = standings(cup, 'A'), B = standings(cup, 'B');
  const pair = (x, y) => (y === cup.my ? { h: y, a: x } : { h: x, a: y });
  cup.semis = [
    { stage: 'semi', label: 'A組1位 vs B組2位', ...pair(A[0].id, B[1].id), hs: null, as: null, pk: null },
    { stage: 'semi', label: 'B組1位 vs A組2位', ...pair(B[0].id, A[1].id), hs: null, as: null, pk: null },
  ];
  cup.stage = 'semi';
  if (!cup.semis.some(m => m.h === cup.my || m.a === cup.my)) {
    // グループで敗退：残りは結果だけ進める
    cup.out = 'group';
    cup.semis.forEach(q => simMatch(q, true));
    toFinal(cup);
  }
}

function toFinal(cup) {
  const [w1, w2] = cup.semis.map(winner);
  cup.final = { stage: 'final', label: '決勝', ...(w2 === cup.my ? { h: w2, a: w1 } : { h: w1, a: w2 }), hs: null, as: null, pk: null };
  cup.stage = 'final';
  if (w1 !== cup.my && w2 !== cup.my) {
    if (!cup.out) cup.out = 'semi';
    simMatch(cup.final, true);
    finish(cup);
  }
}

function finish(cup) {
  cup.champion = winner(cup.final);
  if (cup.champion !== cup.my && !cup.out) cup.out = 'final';
  cup.stage = 'done';
}

// 大会の中でのあなたの順位などの説明
export function cupLine(cup) {
  if (cup.stage === 'done') {
    if (cup.champion === cup.my) return '優勝！';
    return { group: 'グループリーグ敗退', semi: '準決勝で敗退', final: '準優勝' }[cup.out] || '';
  }
  if (cup.stage === 'group') return `グループ${cup.myGroup}　第${cup.round}節`;
  return STAGE_NAME[cup.stage];
}
