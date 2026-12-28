// オリジナルチーム：チーム名・ユニフォームの色・選手の名前を自分で決める
import { TEAMS, FORMATIONS, SURNAMES, makeRoster } from './data.js';

const KEY = 'fieldstriker11.myteam';
export const MY_ID = 'org';

export const SHIRTS = ['#d7263d', '#f26a1b', '#ffcc00', '#2fb35a', '#1f7a3a', '#7cc6fe', '#1c64d8', '#14255c', '#6a3fb5', '#e95f9e', '#f4f4f4', '#1a1a1a'];
export const SHORTS = ['#ffffff', '#1a1a1a', '#14255c', '#d7263d', '#1f7a3a', '#ffcc00'];
export const POWERS = [[78, 'ふつう'], [82, '強い'], [86, 'とても強い']];
export const STYLES = [['balanced', 'バランス'], ['possession', 'パスでつなぐ'], ['counter', '速攻'], ['press', '前から奪う']];

const hex = x => [1, 3, 5].map(i => parseInt(x.slice(i, i + 2), 16));
const lum = x => { const [r, g, b] = hex(x); return 0.299 * r + 0.587 * g + 0.114 * b; };
const dist = (a, b) => { const p = hex(a), q = hex(b); return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); };

// 入力された文字から、画面を崩す記号を取り除く
export const clean = (s, n) => String(s || '').replace(/<[^>]*>/g, '').replace(/[<>&"'`\\]/g, '').trim().slice(0, n);

// 選んだ色から、背番号・ソックス・アウェイ用・GKの色を決める
function kits(t) {
  const shirt = t.shirt, shorts = t.shorts;
  const num = lum(shirt) > 150 ? '#111111' : '#ffffff';
  const kit = { shirt, shorts, socks: shirt, num };
  const away = lum(shirt) > 170
    ? { shirt: '#14255c', shorts: '#14255c', socks: shirt, num: '#ffffff' }
    : { shirt: '#f4f4f4', shorts: shirt, socks: '#f4f4f4', num: shirt };
  const gk = ['#8e24aa', '#00a3a3', '#e5c100', '#f2994a', '#2bb673'].sort((a, b) => dist(b, shirt) - dist(a, shirt))[0];
  return { kit, away, gk };
}

export function randomNames(n = 16) {
  const pool = SURNAMES.slice();
  const out = [];
  for (let i = 0; i < n; i++) out.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
  return out;
}

export function defaultTeam() {
  return { v: 1, name: 'マイチーム', short: 'ORG', shirt: '#6a3fb5', shorts: '#ffffff', rating: 82, style: 'balanced', formation: '4-3-3', names: randomNames() };
}

// 試合で使う形（ほかのチームと同じ形）にする
export function toTeam(d) {
  const ok = (v, list) => list.includes(v) ? v : list[0];
  return { id: MY_ID, custom: true, name: clean(d.name, 12) || 'マイチーム', short: clean(d.short, 3) || 'ORG',
    rating: ok(d.rating, POWERS.map(p => p[0])), style: ok(d.style, STYLES.map(p => p[0])), formation: ok(d.formation, Object.keys(FORMATIONS)),
    names: d.names.map(n => clean(n, 6)), ...kits({ shirt: ok(d.shirt, SHIRTS), shorts: ok(d.shorts, SHORTS) }) };
}

export function loadMyTeam() {
  try { const d = JSON.parse(localStorage.getItem(KEY)); return d && d.v === 1 ? d : null; } catch { return null; }
}
export function saveMyTeam(d) { try { localStorage.setItem(KEY, JSON.stringify(d)); } catch { /* 保存できない環境 */ } }

// チームの一覧に入れる（すでにあれば置き換える）
export function applyMyTeam(d) {
  const t = toTeam(d);
  const i = TEAMS.findIndex(x => x.id === MY_ID);
  if (i >= 0) TEAMS[i] = t; else TEAMS.push(t);
  return t;
}

// 先発11人＋控え5人の役割（並びは makeRoster と同じ）
export function roles(formation) {
  return (FORMATIONS[formation] || FORMATIONS['4-3-3']).map(f => f[3]).concat(['GK', 'DF', 'MF', 'MF', 'FW']);
}
// 背番号（makeRoster と同じ決まり方）
export function numbers(d) { return makeRoster(toTeam(d)).map(p => p.num); }
