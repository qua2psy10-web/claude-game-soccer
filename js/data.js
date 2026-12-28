// ピッチ寸法・フォーメーション・架空チームのデータ
export const F = {
  L: 105, W: 68, HL: 52.5, HW: 34,
  goalHW: 3.66, goalH: 2.44, goalDepth: 2.2,
  boxD: 16.5, boxHW: 20.16, sixD: 5.5, sixHW: 9.16,
  spot: 11, circle: 9.15,
};

// [役割, 縦位置(0=自陣ゴールライン〜1=相手ゴールライン), 横位置(-1=左〜1=右), 表示名]
export const FORMATIONS = {
  '4-4-2': [
    ['GK', 0.02, 0, 'GK'],
    ['DF', 0.21, -0.72, 'LB'], ['DF', 0.17, -0.24, 'CB'], ['DF', 0.17, 0.24, 'CB'], ['DF', 0.21, 0.72, 'RB'],
    ['MF', 0.44, -0.74, 'LM'], ['MF', 0.40, -0.22, 'CM'], ['MF', 0.40, 0.22, 'CM'], ['MF', 0.44, 0.74, 'RM'],
    ['FW', 0.64, -0.18, 'ST'], ['FW', 0.64, 0.18, 'ST'],
  ],
  '4-3-3': [
    ['GK', 0.02, 0, 'GK'],
    ['DF', 0.21, -0.72, 'LB'], ['DF', 0.17, -0.24, 'CB'], ['DF', 0.17, 0.24, 'CB'], ['DF', 0.21, 0.72, 'RB'],
    ['MF', 0.36, 0, 'DM'], ['MF', 0.44, -0.36, 'CM'], ['MF', 0.44, 0.36, 'CM'],
    ['FW', 0.63, -0.70, 'LW'], ['FW', 0.67, 0, 'CF'], ['FW', 0.63, 0.70, 'RW'],
  ],
  '4-2-3-1': [
    ['GK', 0.02, 0, 'GK'],
    ['DF', 0.21, -0.72, 'LB'], ['DF', 0.17, -0.24, 'CB'], ['DF', 0.17, 0.24, 'CB'], ['DF', 0.21, 0.72, 'RB'],
    ['MF', 0.35, -0.22, 'DM'], ['MF', 0.35, 0.22, 'DM'],
    ['MF', 0.52, -0.66, 'LM'], ['MF', 0.54, 0, 'AM'], ['MF', 0.52, 0.66, 'RM'],
    ['FW', 0.69, 0, 'CF'],
  ],
  '3-5-2': [
    ['GK', 0.02, 0, 'GK'],
    ['DF', 0.18, -0.46, 'CB'], ['DF', 0.16, 0, 'CB'], ['DF', 0.18, 0.46, 'CB'],
    ['MF', 0.42, -0.84, 'LWB'], ['MF', 0.34, 0, 'DM'], ['MF', 0.45, -0.30, 'CM'], ['MF', 0.45, 0.30, 'CM'], ['MF', 0.42, 0.84, 'RWB'],
    ['FW', 0.65, -0.18, 'ST'], ['FW', 0.65, 0.18, 'ST'],
  ],
  '5-3-2': [
    ['GK', 0.02, 0, 'GK'],
    ['DF', 0.24, -0.84, 'LWB'], ['DF', 0.17, -0.40, 'CB'], ['DF', 0.15, 0, 'CB'], ['DF', 0.17, 0.40, 'CB'], ['DF', 0.24, 0.84, 'RWB'],
    ['MF', 0.40, -0.36, 'CM'], ['MF', 0.37, 0, 'DM'], ['MF', 0.40, 0.36, 'CM'],
    ['FW', 0.63, -0.18, 'ST'], ['FW', 0.63, 0.18, 'ST'],
  ],
};

// style: possession=つなぐ / counter=速攻 / press=前から奪う / balanced
export const TEAMS = [
  { id: 'chk', name: '筑西ブレイブス', short: 'CHK', rating: 80, style: 'balanced', formation: '4-4-2',
    kit: { shirt: '#1c3f94', shorts: '#ffffff', socks: '#1c3f94', num: '#ffd23f' },
    away: { shirt: '#ffd23f', shorts: '#1c3f94', socks: '#ffd23f', num: '#1c3f94' }, gk: '#2bb673' },
  { id: 'wan', name: '湾岸ユナイテッド', short: 'WAN', rating: 84, style: 'possession', formation: '4-3-3',
    kit: { shirt: '#d7263d', shorts: '#ffffff', socks: '#d7263d', num: '#ffffff' },
    away: { shirt: '#f4f4f4', shorts: '#222222', socks: '#f4f4f4', num: '#d7263d' }, gk: '#222222' },
  { id: 'hok', name: '北嶺アークティクス', short: 'HOK', rating: 78, style: 'counter', formation: '4-2-3-1',
    kit: { shirt: '#7cc6fe', shorts: '#ffffff', socks: '#7cc6fe', num: '#0b2545' },
    away: { shirt: '#0b2545', shorts: '#0b2545', socks: '#7cc6fe', num: '#ffffff' }, gk: '#f2994a' },
  { id: 'gur', name: '紅蓮フェニックス', short: 'GUR', rating: 82, style: 'press', formation: '4-3-3',
    kit: { shirt: '#f26a1b', shorts: '#111111', socks: '#f26a1b', num: '#111111' },
    away: { shirt: '#111111', shorts: '#111111', socks: '#f26a1b', num: '#f26a1b' }, gk: '#5b5fc7' },
  { id: 'mor', name: '森林ウッズFC', short: 'MOR', rating: 76, style: 'balanced', formation: '4-4-2',
    kit: { shirt: '#1f7a3a', shorts: '#f0e6c8', socks: '#1f7a3a', num: '#f0e6c8' },
    away: { shirt: '#f0e6c8', shorts: '#1f7a3a', socks: '#f0e6c8', num: '#1f7a3a' }, gk: '#c2185b' },
  { id: 'gin', name: '銀狼ウルブズ', short: 'GIN', rating: 81, style: 'counter', formation: '5-3-2',
    kit: { shirt: '#b8c0c8', shorts: '#1a1a1a', socks: '#1a1a1a', num: '#1a1a1a' },
    away: { shirt: '#1a1a1a', shorts: '#1a1a1a', socks: '#b8c0c8', num: '#b8c0c8' }, gk: '#e5c100' },
  { id: 'sou', name: '蒼海マリナーズ', short: 'SOU', rating: 79, style: 'possession', formation: '3-5-2',
    kit: { shirt: '#0d47a1', shorts: '#0d47a1', socks: '#ffffff', num: '#ffffff' },
    away: { shirt: '#ffffff', shorts: '#ffffff', socks: '#0d47a1', num: '#0d47a1' }, gk: '#8bc34a' },
  { id: 'kog', name: '黄金サンズ', short: 'KOG', rating: 77, style: 'press', formation: '4-2-3-1',
    kit: { shirt: '#ffcc00', shorts: '#111111', socks: '#ffcc00', num: '#111111' },
    away: { shirt: '#5a2a82', shorts: '#5a2a82', socks: '#ffcc00', num: '#ffcc00' }, gk: '#00a3a3' },
];

export const SURNAMES = ['佐藤', '鈴木', '高橋', '田中', '伊藤', '渡辺', '山本', '中村', '小林', '加藤', '吉田', '山田',
  '佐々木', '山口', '松本', '井上', '木村', '林', '清水', '山崎', '森', '池田', '橋本', '阿部', '石川', '前田',
  '藤田', '小川', '岡田', '後藤', '長谷川', '村上', '近藤', '石井', '坂本', '遠藤', '青木', '藤井', '西村', '福田',
  '太田', '三浦', '岡本', '松田', '中川', '中野', '原田', '小野', '竹内', '金子', '和田', '中山', '石田', '上田',
  '森田', '原', '柴田', '酒井', '工藤', '横山', '宮崎', '宮本', '内田', '高木', '安藤', '谷口', '大野', '丸山',
  '今井', '河野', '藤原', '小島', '久保', '松井', '千葉', '岩崎', '桜井', '野村', '菅原', '平野', '大塚', '杉山'];

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SKINS = ['#f1c9a5', '#e0ac69', '#c68642', '#8d5524', '#f5d7bd', '#d9a066'];
const HAIRS = ['#1b1b1b', '#2e1d12', '#4a2f1b', '#7a5230', '#c9a15b', '#111111'];

// チームの選手16人（先発11人＋控え5人）を決定的に生成する
export function makeRoster(team) {
  const r = rng([...team.id].reduce((a, c) => a * 31 + c.charCodeAt(0), 7));
  const form = FORMATIONS[team.formation];
  const roles = form.map(f => f[0]).concat(['GK', 'DF', 'MF', 'MF', 'FW']);
  const used = new Set();
  const nums = { GK: [1, 12], DF: [2, 3, 4, 5, 6, 13, 15], MF: [7, 8, 10, 14, 16, 17, 18], FW: [9, 11, 19, 20, 21] };
  const numIdx = { GK: 0, DF: 0, MF: 0, FW: 0 };
  const base = team.rating / 100;
  return roles.map((role, i) => {
    let name;
    do { name = SURNAMES[Math.floor(r() * SURNAMES.length)]; } while (used.has(name));
    used.add(name);
    // オリジナルチームは自分で付けた名前を使う（能力の決まり方は変えない）
    if (team.names && team.names[i]) name = team.names[i];
    const v = () => (r() - 0.5) * 0.14;
    const sub = i >= 11 ? -0.04 : 0;
    const b = base + sub;
    const st = {
      spd: b + v(), sht: b + v() - 0.1, pas: b + v() - 0.03, dri: b + v() - 0.05,
      tkl: b + v() - 0.08, sta: b + v(), gk: 0.35,
    };
    if (role === 'GK') { st.gk = b + 0.04 + v(); st.spd -= 0.15; st.sht -= 0.3; st.dri -= 0.25; }
    if (role === 'DF') { st.tkl += 0.14; st.sht -= 0.12; st.dri -= 0.05; }
    if (role === 'MF') { st.pas += 0.1; st.dri += 0.04; st.sta += 0.05; }
    if (role === 'FW') { st.sht += 0.16; st.spd += 0.05; st.dri += 0.08; st.tkl -= 0.15; }
    for (const k in st) st[k] = Math.max(0.3, Math.min(0.97, st[k]));
    const list = nums[role];
    const num = list[numIdx[role]++ % list.length];
    return {
      name, role, num, st,
      skin: SKINS[Math.floor(r() * SKINS.length)],
      hair: HAIRS[Math.floor(r() * HAIRS.length)],
      ovr: Math.round(((st.spd + st.sht + st.pas + st.dri + st.tkl) / 5 + (role === 'GK' ? st.gk * 0.5 : 0)) * 100 / (role === 'GK' ? 1.3 : 1)),
    };
  });
}

// ユニフォームの色が近すぎるときはアウェイ用を使う
export function pickKits(home, away) {
  const d = (a, b) => {
    const p = x => [1, 3, 5].map(i => parseInt(x.slice(i, i + 2), 16));
    const [r1, g1, b1] = p(a), [r2, g2, b2] = p(b);
    return Math.hypot(r1 - r2, g1 - g2, b1 - b2);
  };
  const awayKit = d(home.kit.shirt, away.kit.shirt) < 140 ? away.away : away.kit;
  return [home.kit, awayKit];
}

export const DIFFICULTY = {
  easy: { label: 'やさしい', cpu: 0.86, react: 0.32, aggr: 0.6, err: 1.5 },
  normal: { label: 'ふつう', cpu: 1.0, react: 0.2, aggr: 1.0, err: 1.0 },
  hard: { label: 'むずかしい', cpu: 1.1, react: 0.12, aggr: 1.35, err: 0.75 },
};
