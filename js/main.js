// 画面遷移・描画ループ・カメラ・HUD・リプレイ
import * as THREE from 'three';
import { F, FORMATIONS, TEAMS, DIFFICULTY, pickKits } from './data.js';
import { createRenderer, buildStadium, makeBall, makePlayerMesh, animatePlayer, WEATHER_NAME } from './world.js';
import { Match, TACTICS } from './match.js';
import { Input } from './controls.js';
import { Sound } from './audio.js';
import { Voice, rd, teamFull, teamShort, pick } from './voice.js';
import { loadRecords, saveRecords, clearRecords, emptyRecords, addMatch, addCup, addLeague, topScorers } from './records.js';
import * as L from './league.js';
import * as MT from './myteam.js';
import { createCup, loadCup, saveCup, clearCup, nextMatch, recordUser, standings, winner, played, cupLine, GROUPS, STAGE_NAME } from './tournament.js';

const $ = s => document.querySelector(s);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;

// ---------- 設定の保存 ----------
const PREF_KEY = 'fieldstriker11.prefs';
const prefs = Object.assign({ my: 'chk', cpu: 'wan', form: null, diff: 'normal', len: 5, cam: 1, sound: true, quality: 'high', speed: 0.8, voice: true, rec: {}, weather: 'sunny', time: 'day' },
  (() => { try { return JSON.parse(localStorage.getItem(PREF_KEY)) || {}; } catch { return {}; } })());
const savePrefs = () => { try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); } catch { /* 保存できない環境 */ } };
// オリジナルチームがあればチームの一覧に入れる
let myDraft = MT.loadMyTeam();
if (myDraft) MT.applyMyTeam(myDraft);
for (const k of ['my', 'cpu']) if (!TEAMS.some(t => t.id === prefs[k])) prefs[k] = k === 'my' ? 'chk' : 'wan';

// ---------- 3D ----------
const canvas = $('#gl');
const renderer = createRenderer(canvas);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(34, 1, 0.5, 600);
const env = buildStadium(scene, renderer);
const ballMesh = makeBall(); scene.add(ballMesh);

const ring = new THREE.Mesh(new THREE.RingGeometry(0.55, 0.75, 32), new THREE.MeshBasicMaterial({ color: 0xffcf33, transparent: true, opacity: 0.9, depthWrite: false }));
ring.rotation.x = -Math.PI / 2; ring.position.y = 0.03; scene.add(ring);
const recvRing = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.62, 28), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6, depthWrite: false }));
recvRing.rotation.x = -Math.PI / 2; recvRing.position.y = 0.03; scene.add(recvRing);
const aimArrow = (() => {
  const s = new THREE.Shape();
  s.moveTo(0, -0.25); s.lineTo(3.2, -0.25); s.lineTo(3.2, -0.6); s.lineTo(4.4, 0); s.lineTo(3.2, 0.6); s.lineTo(3.2, 0.25); s.lineTo(0, 0.25);
  const m = new THREE.Mesh(new THREE.ShapeGeometry(s), new THREE.MeshBasicMaterial({ color: 0xffcf33, transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide }));
  m.rotation.x = -Math.PI / 2; m.position.y = 0.04;
  const g = new THREE.Group(); g.add(m); scene.add(g); return g;
})();

function applyQuality() {
  const hi = prefs.quality === 'high';
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, hi ? 2 : 1.25));
  renderer.shadowMap.enabled = hi;
  env.count = hi ? 1 : 0.5; env.makeParticles();
  scene.traverse(o => { if (o.material) o.material.needsUpdate = true; });
  resize();
}
function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
window.addEventListener('orientationchange', () => setTimeout(resize, 200));
document.addEventListener('gesturestart', e => e.preventDefault());
document.addEventListener('dblclick', e => e.preventDefault());

// ---------- 状態 ----------
const input = new Input($('#controls'));
const sound = new Sound();
// iPhoneでは別アプリから戻ると音が止まるので、画面に触れるたびに再開を試みる
const voice = new Voice();
voice.onDuck = on => sound.duck(on);
const applyVoice = () => { voice.enabled = prefs.voice && prefs.sound; if (!voice.enabled) voice.stop(); };
applyVoice();
const wakeAudio = () => { if (sound.ctx) sound.unlock(); voice.unlock(); };
window.addEventListener('pointerdown', wakeAudio, true);
window.addEventListener('touchend', wakeAudio, true);
window.addEventListener('keydown', wakeAudio, true);
sound.enabled = prefs.sound;
let match = null, meshes = [], mode = 'title', paused = false;
let setupMode = 'match', cup = loadCup(), cupMatch = false, records = loadRecords();
let league = L.loadLeague(), lgMatch = false;
let replay = null, acc = 0, last = performance.now();
let clips = [];   // この試合のゴールシーン（名場面集で使う）
const cam = { x: 0, z: 0, shake: 0 };
const CAMS = [{ name: '近い', y: 15, z: 29, fov: 34 }, { name: '標準', y: 21, z: 39, fov: 33 }, { name: '遠い', y: 30, z: 53, fov: 32 }];

function buildMeshes(m) {
  for (const o of meshes) scene.remove(o.root);
  meshes = [];
  for (const t of m.teams) for (const p of t.roster) {
    const mesh = makePlayerMesh(p.info, t.kit, p.role === 'GK', t.data.gk);
    mesh.p = p; scene.add(mesh.root); meshes.push(mesh);
  }
}

// ---------- 天候と時間帯 ----------
const WEATHERS = [['sunny', '晴れ'], ['rain', '雨'], ['snow', '雪'], ['auto', 'おまかせ']];
const TIMES = [['day', 'デイ'], ['night', 'ナイター']];
// おまかせは晴れが多め
const randomWeather = () => { const r = Math.random(); return r < 0.5 ? 'sunny' : r < 0.78 ? 'rain' : 'snow'; };
function resolveEnv() {
  return { weather: prefs.weather === 'auto' ? randomWeather() : prefs.weather, night: prefs.time === 'night' };
}
function envName(w, night) { return `${WEATHER_NAME[w]}・${night ? 'ナイター' : 'デイ'}`; }

function newMatch(opts) {
  const home = TEAMS.find(t => t.id === opts.my), away = TEAMS.find(t => t.id === opts.cpu);
  const kits = pickKits(home, away);
  const weather = opts.weather || 'sunny', night = !!opts.night;
  env.set(weather, night, ballMesh, prefs.quality !== 'high');
  sound.setRain(weather === 'rain');
  match = new Match({ home, away, kits, homeForm: opts.form || home.formation, awayForm: away.formation, difficulty: opts.diff,
    minutes: opts.len, autoplay: !!opts.autoplay, knockout: !!opts.knockout, practice: opts.practice || null, weather, night, input, onEvent: onEvent });
  // ホームの選手の枠をフォーメーションに合わせる
  if (opts.form && opts.form !== home.formation) match.setFormation(match.teams[0], opts.form);
  buildMeshes(match);
  applySpeed();
  replay = null; acc = 0; clips = [];
  cam.x = 0; cam.z = 0;
}

// ---------- 試合のスピード ----------
// ゆっくりにしても、試合時間（3分・5分など）の実際の長さは変わらない
const SPEEDS = [[1, 'ふつう'], [0.8, 'ゆっくり'], [0.65, 'とてもゆっくり']];
const speedName = () => (SPEEDS.find(s => s[0] === prefs.speed) || SPEEDS[1])[1];
function gameSpeed() { return mode === 'match' ? prefs.speed : 1; }
function applySpeed() {
  if (!match) return;
  const sp = gameSpeed();
  match.timeScale = 5400 / (match.minutes * 60 * sp);
  match.fatigue = match.o.practice ? 0 : 5 / match.minutes / sp;
}

// ---------- イベント ----------
let commentTimer = 0, bannerTimer = 0, labelTimer = 0;
function showComment(text) {
  const el = $('#comment'); el.textContent = text; el.classList.add('on');
  clearTimeout(commentTimer); commentTimer = setTimeout(() => el.classList.remove('on'), 3200);
}
function showBanner(text, sub = '', cls = '', ms = 1800, card = null) {
  const el = $('#banner');
  el.className = cls;
  el.querySelector('.t').innerHTML = '';
  if (card) { const c = document.createElement('span'); c.className = 'card'; c.style.background = card; el.querySelector('.t').append(c); }
  el.querySelector('.t').append(document.createTextNode(text));
  el.querySelector('.s').textContent = sub;
  void el.offsetWidth; el.classList.add('on');
  clearTimeout(bannerTimer); bannerTimer = setTimeout(() => el.classList.remove('on'), ms);
}
function showLabel(text) {
  const el = $('#label'); el.textContent = text; el.classList.add('on');
  clearTimeout(labelTimer); labelTimer = setTimeout(() => el.classList.remove('on'), 1400);
}

// ---------- 実況の音声 ----------
// 優先度：5 ゴール ＞ 4 試合の節目・PK ＞ 3 セーブ・カード ＞ 2 シュート ＞ 1 セットプレー ＞ 0.5 選手名
function commentate(type, d) {
  if (!voice.enabled || !match) return;
  const [A, B] = match.teams;
  const nm = p => (p ? rd(p.name) : '');
  const score = () => `${A.stats.goals}対${B.stats.goals}`;
  switch (type) {
    case 'kick':
      if (match.so) break;
      if (d.type === 'shot') voice.say(pick([`${nm(d.p)}、シュート！`, `${nm(d.p)}、打った！`, `${nm(d.p)}、狙った！`]), 2, { rate: 1.25 });
      else if (d.type === 'header') voice.say(`${nm(d.p)}、ヘディング！`, 2, { rate: 1.25 });
      break;
    case 'goal': {
      const t = d.team, mine = t.human;
      if (d.own) voice.say('オウンゴール！', 5, { rate: 1.2 });
      else if (mine) voice.say(pick([`ゴール！ ${nm(d.scorer)}！`, `決めたー！ ${nm(d.scorer)}！`, `ゴール！ ${teamShort(t)}、${nm(d.scorer)}！`]), 5, { rate: 1.2, pitch: 1.15 });
      else voice.say(pick([`ゴール。${teamShort(t)}、${nm(d.scorer)}に決められました`, `決められました。${nm(d.scorer)}のゴールです`]), 5, { rate: 1.1 });
      voice.later(3400, () => { if (mode === 'match') voice.say(`これで${teamShort(A)}、${score()}`, 3); });
      break;
    }
    case 'save':
      if (match.so) break;
      if (d.caught) { if (voice.quietFor > 1) voice.say(pick([`キーパー${nm(d.p)}、キャッチ`, `${nm(d.p)}、がっちり押さえました`]), 1.5); }
      else voice.say(pick([`${nm(d.p)}、ナイスセーブ！`, `止めた！ キーパー${nm(d.p)}！`, `${nm(d.p)}、はじき出した！`]), 3, { rate: 1.2 });
      break;
    case 'post': voice.say(d.bar ? 'クロスバー！' : 'ポスト！', 3, { rate: 1.2 }); break;
    case 'loop': voice.say(pick([`${nm(d.p)}、ループシュート！`, `浮かせた、${nm(d.p)}！`]), 2.5, { rate: 1.25 }); break;
    case 'cut': if (d.fooled) voice.say(pick([`${nm(d.p)}、切り返した！`, `うまい、${nm(d.p)}！`, `${nm(d.fooled)}をかわした！`]), 1.2, { rate: 1.2 }); break;
    case 'ooh': if (!match.so) voice.say(pick(['惜しい！', 'わずかに外れました', '枠をとらえられません', 'あー、惜しい！']), 2); break;
    case 'foul':
      if (d.type === 'penalty') voice.say('ファウル！ PKです！', 4, { rate: 1.2 });
      else if (!d.card) voice.say(pick(['ファウルです', `${nm(d.off)}のファウル`]), 1);
      break;
    case 'card':
      if (d.color === 'yellow') voice.say(`イエローカード。${nm(d.p)}`, 3);
      else voice.say(`レッドカード！ ${nm(d.p)}、退場です`, 4);
      break;
    case 'offside': voice.say('オフサイドです', 2); break;
    case 'tactic': {
      const ts = teamShort(d.team);
      const L = d.cpu ? { attack: `${ts}、前に人数をかけてきました`, defend: `${ts}、守りを固めてきました`, press: `${ts}、前からプレスをかけてきます`, normal: `${ts}、落ち着いた戦い方に戻しました` }
        : { attack: `${ts}、攻撃的に前へ出ます`, defend: `${ts}、守りを固めます`, press: `${ts}、前からボールを奪いに行きます`, normal: `${ts}、いつもの戦い方に戻します` };
      voice.say(L[d.k], 1.5);
      break;
    }
    case 'banner':
      if (d.text === 'コーナーキック') voice.say(pick(['コーナーキック', `${teamShort(match.pending.team)}のコーナーキック`]), 1);
      else if (d.text === 'フリーキック' && !match.pr) voice.say(`${teamShort(match.pending.team)}のフリーキック`, 1);
      else if (d.text === 'ペナルティキック') voice.say(`キッカーは${nm(match.taker)}`, 3);
      break;
    case 'label':
      if (match.so && !match.pr && match.pending && match.pending.shootout && match.taker) {
        const n = match.so.kicks[match.pending.team.side].length + 1;
        voice.say(`${teamShort(match.pending.team)}、${n}人目、${nm(match.taker)}`, 2);
      }
      break;
    case 'practice':
      if (d.res === 'goal') voice.say(pick(['決まった！', 'ゴール！ 見事なフリーキック！', '入った！ ゴール！']), 5, { rate: 1.2, pitch: 1.15 });
      else if (d.res === 'save') voice.say(pick(['キーパーが止めました', 'セーブされました']), 3);
      else if (d.res === 'wall') voice.say(pick(['壁に当たりました', '壁に阻まれました']), 3);
      else if (d.res === 'miss') voice.say(pick(['わずかに外れました', '枠を外れました']), 3);
      else if (d.pass && d.pr.streak % 5 === 0) voice.say(`${d.pr.streak}本つながりました！`, 3, { rate: 1.2 });
      else if (d.broke >= 5) voice.say(`${d.broke}本で途切れました`, 3);
      break;
    case 'half': voice.say(`前半終了。${teamShort(A)}、${score()}`, 4); break;
    case 'shootout': voice.say('決着はPK戦にもつれこみます', 4); break;
    case 'pk':
      if (d.scored) voice.say(pick([`決めました！`, `${nm(d.taker)}、決めた！`, '落ち着いて決めました']), 4, { rate: 1.2 });
      else if (d.saved) voice.say(d.team.human ? pick(['止められた！', `${nm(d.taker)}、キーパーに止められました`]) : pick(['止めた！', 'キーパーが止めた！']), 4, { rate: 1.2 });
      else voice.say(d.team.human ? pick(['外れた！', `${nm(d.taker)}、枠を外しました`]) : pick(['外した！', '枠の外！ 失敗です']), 4, { rate: 1.2 });
      break;
    case 'end': {
      const so = d.so || match.so;
      const diff = A.stats.goals - B.stats.goals || (so ? so.score[0] - so.score[1] : 0);
      let txt;
      if (so) txt = `PK戦、${so.score[0]}対${so.score[1]}。${teamShort(diff > 0 ? A : B)}の勝利です`;
      else if (diff > 0) txt = `試合終了！ ${teamShort(A)}、${score()}で勝利です！`;
      else if (diff < 0) txt = `試合終了。${score()}、${teamShort(A)}は敗れました`;
      else txt = `試合終了。${score()}、引き分けです`;
      // 大会の結果はこのあと記録されるので、優勝かどうかは少し後で見る
      voice.later(600, () => {
        // 「！」で終わる文には「。」を重ねない
        const more = x => { txt = /[！!]$/.test(txt) ? `${txt} ${x}` : `${txt}。${x}`; };
        if (cupMatch && cup && cup.stage === 'done' && cup.champion === cup.my) more('そして、優勝です！');
        if (lgMatch && league) {
          if (league.done && league.rank === 1) more('そして、リーグ優勝です！');
          else if (league.done) more(`最終順位は${league.rank}位でした`);
          else if (L.clinched(league) === league.my && !league.clinchSaid) { league.clinchSaid = true; L.saveLeague(league); more('この結果で、リーグ優勝が決まりました！'); }
          else more(`いま${L.rankOf(league, league.my)}位です`);
        }
        voice.say(txt, 4, diff > 0 ? { pitch: 1.1 } : {});
      });
      break;
    }
  }
}
// ボールの動きに合わせて、手が空いているときに選手名などを入れる
let flowOwner = null, flowChance = null;
function commentateFlow() {
  if (!voice.enabled || match.state !== 'play' || match.so) return;
  const o = match.ball.owner;
  if (o && o !== flowOwner && !o.isGK) {
    flowOwner = o;
    const gd = Math.abs(match.goalX(o.team) - o.x);
    if (gd < 30 && flowChance !== o.team && voice.quietFor > 2) {
      flowChance = o.team;
      voice.say(o.team.human ? pick([`${teamShort(o.team)}、チャンス！`, `${rd(o.name)}、ゴール前！`]) : pick([`${teamShort(o.team)}が攻め込みます`, '危ない！']), 1, { rate: 1.2 });
    } else if (voice.quietFor > 2.5 && Math.random() < 0.45) {
      voice.say(rd(o.name), 0.5, { rate: 1.1 });
    }
    if (gd > 45) flowChance = null;
  } else if (!o) flowOwner = null;
}

function onEvent(type, d) {
  const demo = mode !== 'match';
  if (!demo) commentate(type, d);
  switch (type) {
    case 'kick':
      if (!demo || Math.random() < 0.5) sound.kick(d.power);
      if (!demo && (d.type === 'shot' || d.type === 'header')) sound.rise();
      break;
    case 'whistle': if (!demo) sound.whistle(d.kind); break;
    case 'post': sound.post(); cam.shake = 0.3; break;
    case 'cut': if (!demo) sound.kick(0.15); break;
    case 'net': sound.net(); break;
    case 'ooh': if (!demo) sound.ooh(); break;
    case 'save': if (!demo) { sound.ooh(); if (d.p.team.human) sound.applause(2, 0.16); } break;
    case 'comment': if (!demo) showComment(d.text); break;
    case 'fade': if (!demo) $('#fade').classList.toggle('on', d.on); break;
    case 'banner': if (!demo) showBanner(d.text, d.sub, d.small ? 'small' : '', 1500); break;
    case 'label': if (!demo) showLabel(d.text); break;
    case 'tactic':
      if (demo) break;
      if (!d.cpu) { showLabel(`作戦：${TACTICS[d.k]}`); updateTac(); }
      else showComment(`${d.team.data.name}：${{ attack: '前に人数をかけてきた', defend: '守りを固めてきた', press: '前からプレスをかけてきた', normal: 'いつもの戦い方に戻した' }[d.k]}`);
      break;
    case 'offside': if (!demo) showBanner('オフサイド', d.p.name, 'small', 1500); break;
    case 'foul':
      if (!demo && !d.off.team.human) sound.boo();
      if (!demo && !d.card) showBanner(d.type === 'penalty' ? 'PK！' : 'ファウル', d.off.name, d.type === 'penalty' ? '' : 'small', 1500);
      break;
    case 'card':
      if (!demo) showBanner(d.color === 'yellow' ? 'イエローカード' : (d.second ? '2枚目　退場' : 'レッドカード'), `${d.p.team.data.short}  ${d.p.num} ${d.p.name}`, 'small', 2200, d.color === 'yellow' ? '#ffd400' : '#e53935');
      break;
    case 'goal':
      cam.shake = 0.5;
      if (!demo) {
        sound.cheer();
        showBanner('GOAL!', `${d.own ? 'オウンゴール' : d.scorer.name}　${match.minuteText()}'`, 'goal', 3200);
        updateScore();
      }
      break;
    case 'replay':
      startReplay();
      break;
    case 'half': if (!demo) setTimeout(() => showHalf(false), 1600); break;
    case 'end':
      if (!demo) {
        if (cupMatch) {
          // 大会の結果はすぐに保存する（結果画面で閉じても失われないように）
          const [a, b] = match.score();
          recordUser(cup, a, b, match.so ? match.so.score.slice() : null);
          if (cup.stage === 'done' && !cup.counted) { cup.counted = true; addCup(records, cup); }
          saveCup(cup);
        }
        if (lgMatch) {
          const [a, b] = match.score();
          L.recordUser(league, a, b);
          if (league.done && !league.counted) { league.counted = true; addLeague(records, league); }
          L.saveLeague(league);
        }
        recordMatch();
        setTimeout(() => showHalf(true), 2000);
      }
      break;
    case 'practice':
      if (!demo) {
        const pr = d.pr;
        updateScore();
        if (d.res) {
          if (d.scored) { sound.cheer(); showBanner('GOAL!', `成功 ${pr.ok}/${pr.n}`, 'goal', 1600); }
          else { sound.ooh(); showBanner({ save: 'セーブされた', wall: '壁に当たった', miss: '外れた' }[d.res], `成功 ${pr.ok}/${pr.n}`, 'small', 1500); }
          saveRecord('fk', pr.best);
        } else if (d.pass) {
          if (pr.streak >= 3) showLabel(`連続パス ${pr.streak}本`);
          if (pr.streak % 5 === 0) sound.applause(1.5, 0.14);
          saveRecord('pass', pr.best);
        } else if (d.broke) {
          if (d.broke >= 3) showBanner(`${d.broke}本で途切れた`, `最高 ${pr.best}本`, 'small', 1600);
        } else if (pr.kind === 'pk') saveRecord('pk', pr.ok);
      }
      break;
    case 'shootout':
      if (!demo) {
        showBanner('PK戦', `${d.first.data.name}から蹴ります`, '', 2600);
        updateScore();
      }
      break;
    case 'pk':
      if (!demo) {
        if (d.scored) { if (d.team.human) sound.cheer(); else sound.ooh(); }
        else { sound.ooh(); if (!d.team.human) sound.applause(2, 0.16); }
        showBanner(d.scored ? '成功' : '失敗', `${d.team.data.short}  ${d.taker.name}`, 'small', 1500);
        updatePk();
      }
      break;
    case 'sub': if (!demo) showLabel(`交代  ${d.out.name} → ${d.in.name}`); break;
  }
}

// ---------- リプレイ ----------
// ゴールの4秒前から1秒後まで（ゴールの瞬間から何コマたったかで測る）
function goalWindow() {
  const rec = match.rec;
  const sinceGoal = match.goalRec != null ? rec.total - match.goalRec : Math.round(match.stateT * 30);
  return { sinceGoal, start: Math.min(rec.count - 1, sinceGoal + 120), end: Math.max(0, sinceGoal - 30) };
}
function startReplay() {
  const { start, end } = goalWindow();
  replay = { cur: start, end, speed: 0.55, view: Math.random() < 0.5 ? 0 : 1 };
  if (mode !== 'match') { replay = null; match.afterReplay(); return; }
  saveClip();
  $('#replayTag').classList.remove('hidden'); $('#skip').classList.remove('hidden');
  $('#controls').classList.add('hidden'); $('#mini').classList.add('hidden'); $('#tag').classList.add('hidden');
  input.reset();
}
function endReplay() {
  if (replay && replay.reel) { nextClip(); return; }
  replay = null;
  $('#replayTag').classList.add('hidden'); $('#skip').classList.add('hidden');
  $('#controls').classList.remove('hidden'); $('#mini').classList.remove('hidden');
  match.afterReplay();
}
$('#skip').addEventListener('pointerdown', e => { e.stopPropagation(); if (replay) endReplay(); });

// ---------- 名場面集 ----------
// ゴールが決まるたびに、その場面のコマを写し取っておく（試合中だけ。保存はしない）
function saveClip() {
  if (!match || match.pr || match.o.autoplay) return;
  const rec = match.rec, { sinceGoal, start, end } = goalWindow();
  const n = start - end + 1, st = rec.stride, buf = new Float32Array(n * st);
  for (let i = 0; i < n; i++) { const o = rec.frame(start - i); buf.set(rec.buf.subarray(o, o + st), i * st); }
  const ev = match.events[match.events.length - 1] || { min: match.minuteText(), team: 0, name: '' };
  clips.push({ buf, n, stride: st, goalAt: start - sinceGoal, min: ev.min, team: ev.team, name: ev.name, score: match.score(), half: match.half });
}
let reel = null;
function startReel() {
  if (!clips.length) return;
  reel = { i: -1, back: $('#halftime').dataset.final ? 'final' : 'half' };
  show(null);
  document.body.classList.add('reel');
  $('#replayTag').classList.remove('hidden'); $('#mini').classList.add('hidden'); $('#tag').classList.add('hidden');
  $('#reelClose').classList.remove('hidden'); $('#skip').classList.remove('hidden');
  voice.stop();
  voice.say(reel.back === 'final' ? 'この試合の名場面です' : '前半の名場面です', 2);
  nextClip();
}
function nextClip() {
  reel.i++;
  if (reel.i >= clips.length) { endReel(); return; }
  const c = clips[reel.i], [A, B] = match.teams;
  replay = { reel: true, clip: c, cur: 0, end: c.n - 1, speed: 0.7, view: reel.i % 2, cheered: false };
  $('#replayTag').textContent = `名場面 ${reel.i + 1}/${clips.length}`;
  $('#skip').textContent = reel.i + 1 < clips.length ? '次へ ▶' : '終わる ▶';
  const og = c.name.endsWith('(OG)');
  showBanner(`${c.min}'　${og ? 'オウンゴール' : c.name}`, `${A.data.short} ${c.score[0]} - ${c.score[1]} ${B.data.short}`, 'small', 2600);
  const mins = c.min.includes('+') ? `${c.min.split('+')[0]}分過ぎ` : `${c.min}分`;
  const who = og ? 'オウンゴール' : `${rd(c.name)}のゴール`;
  voice.later(reel.i === 0 ? 1600 : 200, () => { if (reel) voice.say(`${mins}、${who}`, 2); });
}
function endReel(back = true) {
  replay = null; reel = null;
  document.body.classList.remove('reel');
  $('#replayTag').textContent = 'REPLAY'; $('#replayTag').classList.add('hidden');
  $('#skip').textContent = 'スキップ ▶'; $('#skip').classList.add('hidden'); $('#reelClose').classList.add('hidden');
  $('#mini').classList.remove('hidden');
  voice.stop();
  if (back) show('#halftime');
}
$('#reelClose').addEventListener('pointerdown', e => { e.stopPropagation(); if (reel) endReel(); });
$('#htReel').addEventListener('click', () => { sound.click(); startReel(); });
function syncFromClip(c, i) {
  const B = c.buf, o = i * c.stride;
  let k = o + 3;
  for (const m of meshes) {
    m.root.visible = B[k + 7] > 0.5;
    if (m.root.visible) {
      m.root.position.set(B[k], 0, B[k + 1]);
      m.root.rotation.y = Math.PI / 2 - B[k + 2];
      animatePlayer(m, B[k + 3], B[k + 6], B[k + 4], B[k + 5]);
    }
    k += 8;
  }
  setBall(B[o], B[o + 1], B[o + 2], 0);
  return { x: B[o], y: B[o + 1], z: B[o + 2] };
}

// ---------- HUD ----------
function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function updateScore() {
  if (!match) return;
  const [a, b] = match.teams;
  const reds = t => '<span class="rc"></span>'.repeat(t.stats.red);
  lastClockText = '';
  const pr = match.pr;
  if (pr) {
    const chip = `<span class="chip" style="background:${a.kit.shirt}"></span>`;
    const box = (title, main, sub) => `<div class="tm">${chip}${title}</div><div class="sc">${main}</div><div class="clk">${sub}</div>`;
    if (pr.kind === 'pk') $('#sb').innerHTML = box('PK練習', `キック ${pr.ok}/${pr.n}`, `セーブ ${pr.gok}/${pr.gn}`);
    else if (pr.kind === 'fk') $('#sb').innerHTML = box('FK練習', `成功 ${pr.ok}/${pr.n}`, `連続 ${pr.run}・最高 ${pr.best}`);
    else $('#sb').innerHTML = box('パス回し', `連続 ${pr.streak}`, `最高 ${pr.best}`);
    $('#pkbar').classList.add('hidden');
    return;
  }
  $('#sb').innerHTML = `<div class="tm"><span class="chip" style="background:${a.kit.shirt}"></span>${esc(a.data.short)}${reds(a)}</div>` +
    `<div class="sc">${a.stats.goals} - ${b.stats.goals}</div>` +
    `<div class="tm">${esc(b.data.short)}${reds(b)}<span class="chip" style="background:${b.kit.shirt}"></span></div>` +
    `<div class="clk" id="clk"></div>`;
  updatePk();
}
function updatePk() {
  const so = match && !match.pr && match.so, el = $('#pkbar');
  el.classList.toggle('hidden', !so);
  if (!so) return;
  const row = i => {
    const k = so.kicks[i], n = Math.max(5, k.length, so.kicks[1 - i].length);
    let dots = '';
    for (let j = 0; j < n; j++) dots += `<i class="${j < k.length ? (k[j] ? 'o' : 'x') : ''}"></i>`;
    return `<span>${esc(match.teams[i].data.short)} ${so.score[i]}</span><span class="k">${dots}</span>`;
  };
  el.innerHTML = row(0) + row(1);
}
let lastClockText = '';
function updateClock() {
  const m = match;
  if (m.pr) return;
  if (m.so) { if (lastClockText !== 'PK') { lastClockText = 'PK'; const el = $('#clk'); if (el) el.textContent = 'PK戦'; } return; }
  const mins = Math.floor(m.clock / 60), secs = Math.floor(m.clock % 60);
  const base = m.half === 1 ? 45 : 90;
  const txt = mins >= base ? `${base}+${mins - base + 1}'` : `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  if (txt !== lastClockText) { lastClockText = txt; const el = $('#clk'); if (el) el.textContent = txt; }
}

const LABELS = {
  attack: ['パス', 'シュート', 'スルー', 'ロング'],
  attackLoop: ['パス', 'シュート', 'スルー', 'ループ'],
  mate: ['パス要求', 'シュート', 'スルー', 'ロング'],
  defend: ['切替', 'スライ<br>ディング', 'プレス', 'タックル'],
  throwin: ['スロー', 'ロング<br>スロー', 'スロー', 'ロング<br>スロー'],
  corner: ['ショート', 'クロス', 'スルー', 'クロス'],
  fk: ['パス', 'シュート', 'スルー', 'ロング'],
  ifk: ['パス', 'ロング', 'スルー', 'ロング'],
  pk: ['', 'シュート', '', ''],
  pkdef: ['', '', '', ''],
  none: ['', '', '', ''],
};
let lastLabels = '';
function updateButtons() {
  const m = match;
  let key = 'defend', hint = '';
  if (m.state === 'set') {
    const pd = m.pending;
    if (pd.team.human && m.taker && !m.taker.isGK) {
      key = { throwin: 'throwin', corner: 'corner', penalty: 'pk', freekick: pd.indirect ? 'ifk' : 'fk', kickoff: 'attack' }[pd.type] || 'attack';
      hint = pd.type === 'penalty' ? 'スティックで狙い、シュート長押しで強さ'
        : m.o.practice === 'fk' ? 'スティック上下で左右、シュート長押しで強さ' : 'スティックで向きを決めてボタン';
    } else if (pd.type === 'penalty' && !pd.team.human) { key = 'pkdef'; hint = 'スティックの上下でGKが跳ぶ方向を選ぶ'; }
    else key = 'none';
  } else if (m.so || m.o.practice === 'fk') key = 'none';
  else if (m.ball.owner === m.active) key = m.active && m.loopZone(m.active) ? 'attackLoop' : 'attack';
  else if (m.ball.owner && m.ball.owner.team.human) key = 'mate';
  else if (m.pass && m.pass.from.team.human) key = 'mate';
  const sig = key + hint;
  if (sig !== lastLabels) {
    lastLabels = sig;
    const L = LABELS[key];
    ['b1', 'b2', 'b3', 'b4'].forEach((id, i) => {
      const el = document.querySelector(`[data-btn=${id}]`);
      el.innerHTML = L[i]; el.classList.toggle('dim', !L[i]);
    });
    $('#hint').textContent = hint; $('#hint').classList.toggle('hidden', !hint);
  }
}

const miniCtx = $('#mini').getContext('2d');
function drawMini() {
  const c = miniCtx, W = 312, H = 202, m = match;
  const sx = W / (F.L + 6), sz = H / (F.W + 6);
  const X = x => (x + F.HL + 3) * sx, Z = z => (z + F.HW + 3) * sz;
  c.clearRect(0, 0, W, H);
  c.fillStyle = 'rgba(16,60,28,.78)'; c.fillRect(0, 0, W, H);
  c.strokeStyle = 'rgba(255,255,255,.55)'; c.lineWidth = 1.5;
  c.strokeRect(X(-F.HL), Z(-F.HW), F.L * sx, F.W * sz);
  c.beginPath(); c.moveTo(X(0), Z(-F.HW)); c.lineTo(X(0), Z(F.HW)); c.stroke();
  c.beginPath(); c.arc(X(0), Z(0), F.circle * sx, 0, Math.PI * 2); c.stroke();
  for (const s of [-1, 1]) c.strokeRect(s > 0 ? X(F.HL - F.boxD) : X(-F.HL), Z(-F.boxHW), F.boxD * sx, F.boxHW * 2 * sz);
  for (const t of m.teams) {
    c.fillStyle = t.kit.shirt;
    for (const p of t.players) {
      c.beginPath(); c.arc(X(p.x), Z(p.z), p === m.active ? 6 : 4.5, 0, Math.PI * 2); c.fill();
      if (p === m.active) { c.strokeStyle = '#ffcf33'; c.lineWidth = 2.5; c.stroke(); }
      else { c.strokeStyle = 'rgba(0,0,0,.6)'; c.lineWidth = 1; c.stroke(); }
    }
  }
  c.fillStyle = '#fff'; c.beginPath(); c.arc(X(m.ball.x), Z(m.ball.z), 3.5, 0, Math.PI * 2); c.fill();
}

const tagEl = $('#tag'), v3 = new THREE.Vector3();
function updateTag() {
  const p = match.active;
  if (!p || replay || match.state === 'goal' || mode !== 'match') { tagEl.classList.add('hidden'); return; }
  v3.set(p.x, 2.25, p.z).project(camera);
  if (v3.z > 1) { tagEl.classList.add('hidden'); return; }
  tagEl.classList.remove('hidden');
  tagEl.style.left = ((v3.x + 1) / 2 * window.innerWidth) + 'px';
  tagEl.style.top = ((1 - v3.y) / 2 * window.innerHeight) + 'px';
  const nm = tagEl.querySelector('.nm');
  const txt = `${p.num} ${p.name}`;
  if (nm.textContent !== txt) nm.textContent = txt;
  const bar = tagEl.querySelector('.bar i');
  bar.style.width = (p.stamina * 100).toFixed(0) + '%';
  bar.style.background = p.stamina > 0.6 ? '#7CFC00' : p.stamina > 0.4 ? '#ffcf33' : '#ff5a36';
}

// ---------- 描画の同期 ----------
const ballQ = new THREE.Quaternion(), axis = new THREE.Vector3(), prevBall = new THREE.Vector3();
function syncFromMatch(dt) {
  for (const m of meshes) {
    const p = m.p;
    m.root.visible = p.onPitch && !p.off;
    if (!m.root.visible) continue;
    m.root.position.set(p.x, 0, p.z);
    m.root.rotation.y = Math.PI / 2 - p.face;
    animatePlayer(m, p.phase, p.speed || 0, p.pose, p.poseT);
  }
  setBall(match.ball.x, match.ball.y, match.ball.z, dt);
}
function setBall(x, y, z, dt) {
  const dx = x - prevBall.x, dz = z - prevBall.z, d = Math.hypot(dx, dz);
  if (d > 0.001 && d < 5) {
    axis.set(dz, 0, -dx).normalize();
    ballQ.setFromAxisAngle(axis, d / 0.165);
    ballMesh.quaternion.premultiply(ballQ);
  }
  ballMesh.position.set(x, Math.max(y, 0.11) + 0.055, z);
  prevBall.set(x, 0, z);
}
function syncFromFrame(back) {
  const rec = match.rec, B = rec.buf;
  const o = rec.frame(back);
  let k = o + 3;
  for (const m of meshes) {
    m.root.visible = B[k + 7] > 0.5;
    if (m.root.visible) {
      m.root.position.set(B[k], 0, B[k + 1]);
      m.root.rotation.y = Math.PI / 2 - B[k + 2];
      animatePlayer(m, B[k + 3], B[k + 6], B[k + 4], B[k + 5]);
    }
    k += 8;
  }
  setBall(B[o], B[o + 1], B[o + 2], 0);
  return { x: B[o], y: B[o + 1], z: B[o + 2] };
}

// ---------- カメラ ----------
const look = new THREE.Vector3();
function updateCamera(dt, bx, bz, special) {
  const c = CAMS[prefs.cam];
  const aspect = camera.aspect;
  let fov = c.fov * (aspect < 1.5 ? 1.5 / aspect : 1);
  if (mode === 'title') {
    const t = performance.now() / 1000;
    cam.x = lerp(cam.x, clamp(bx, -30, 30), dt * 1.5);
    camera.position.set(cam.x + Math.sin(t * 0.07) * 30, 24, 46 + Math.cos(t * 0.07) * 8);
    look.set(cam.x * 0.8, 0, 0); camera.lookAt(look);
    if (camera.fov !== 38) { camera.fov = 38; camera.updateProjectionMatrix(); }
    return;
  }
  if (special === 'replay') {
    const s = Math.sign(bx) || 1;
    if (replay.view === 0) camera.position.set(s * (F.HL + 16), 7, bz * 0.5 - 10 * s);
    else camera.position.set(bx - s * 9, 3.2, bz + 13);
    look.set(bx, 0.8, bz); camera.lookAt(look);
    if (Math.abs(camera.fov - 40) > 0.1) { camera.fov = 40; camera.updateProjectionMatrix(); }
    return;
  }
  // PK戦はペナルティエリアに寄った固定の画角にする
  const pk = !!(match && match.so);
  const tx = pk ? F.HL - 10 : clamp(bx * 0.92, -F.HL + 20, F.HL - 20);
  cam.x = lerp(cam.x, tx, Math.min(1, dt * 2.6));
  cam.z = lerp(cam.z, pk ? 0 : bz, Math.min(1, dt * 2));
  let y = c.y, z = c.z;
  if (pk) { y *= 0.6; z *= 0.6; }
  if (special === 'goal') { y *= 0.6; z *= 0.6; fov *= 0.9; }
  const sh = cam.shake > 0 ? (Math.random() - 0.5) * cam.shake : 0;
  cam.shake = Math.max(0, cam.shake - dt);
  camera.position.set(cam.x + sh, y + sh, z + cam.z * 0.45);
  look.set(cam.x, 0, cam.z * 0.9 - 2.5); camera.lookAt(look);
  if (Math.abs(camera.fov - fov) > 0.05) { camera.fov = lerp(camera.fov, fov, Math.min(1, dt * 3)); camera.updateProjectionMatrix(); }
}

// ---------- メインループ ----------
const STEP = 1 / 60;
function frame(now) {
  requestAnimationFrame(frame);
  let dt = Math.min(0.1, (now - last) / 1000); last = now;
  if (!match) { renderer.render(scene, camera); return; }
  let bx = match.ball.x, bz = match.ball.z, special = null;

  if (replay && replay.reel) {
    replay.cur += dt * 30 * replay.speed;
    if (replay.cur >= replay.end) nextClip();
    if (replay) {
      const c = replay.clip, b = syncFromClip(c, Math.min(c.n - 1, Math.floor(replay.cur)));
      if (!replay.cheered && replay.cur >= c.goalAt) { replay.cheered = true; sound.cheer(); }
      bx = b.x; bz = b.z; special = 'replay';
    }
  } else if (replay) {
    replay.cur -= dt * 30 * replay.speed;
    if (replay.cur <= replay.end) { endReplay(); }
    else { const b = syncFromFrame(Math.round(replay.cur)); bx = b.x; bz = b.z; special = 'replay'; }
  }
  if (!replay) {
    if (!paused && mode !== 'menu') {
      input.poll(dt);
      acc += dt * gameSpeed();
      let n = 0;
      while (acc >= STEP && n < 5) {
        match.update(STEP, mode === 'match' ? input : null);
        input.consume();
        acc -= STEP; n++;
        if (replay) break;
      }
      if (acc > STEP * 5) acc = 0;
      if (mode === 'title') {
        if (match.state === 'half') match.resumeSecondHalf();
        if (match.state === 'end') startDemo();
      }
    }
    if (!replay) { syncFromMatch(dt); bx = match.ball.x; bz = match.ball.z; if (match.state === 'goal' && match.scorer) { bx = match.scorer.x; bz = match.scorer.z; special = 'goal'; } }
  }
  updateCamera(dt, bx, bz, special);
  env.update(dt, cam.x);
  updateTac();

  if (mode === 'match') {
    const a = match.active;
    const showRing = a && !replay && (match.state === 'play' || match.state === 'set');
    ring.visible = !!showRing;
    if (showRing) { ring.position.x = a.x; ring.position.z = a.z; ring.scale.setScalar(1 + Math.sin(now / 160) * 0.06); }
    let r = match.pass && match.pass.to && !match.ball.owner && match.pass.to !== a ? match.pass.to : null;
    // ドリブル中は、今パスを出したら受ける味方を薄く示す
    let preview = false;
    if (!r && a && match.state === 'play' && match.ball.owner === a && !replay) {
      const mag = Math.hypot(input.x, input.y);
      const dx = mag > 0.25 ? input.x / mag : Math.cos(a.face), dz = mag > 0.25 ? input.y / mag : Math.sin(a.face);
      r = match.findTarget(a, dx, dz, 'ground', true) || match.findTarget(a, dx, dz, 'ground', mag > 0.25 ? 'wide' : false);
      preview = !!r;
    }
    recvRing.material.opacity = preview ? 0.55 : 0.7; recvRing.scale.setScalar(preview ? 1.4 : 1);
    recvRing.visible = !!r && !replay;
    if (r) { recvRing.position.x = r.x; recvRing.position.z = r.z; }
    const tk = match.taker;
    const aiming = !replay && match.state === 'set' && tk && tk.team.human && !tk.isGK && match.pending.type !== 'penalty';
    aimArrow.visible = !!aiming;
    if (aiming) { aimArrow.position.set(match.ball.x, 0, match.ball.z); aimArrow.rotation.y = -Math.atan2(match.aim.z, match.aim.x); }
    if (!replay) {
      updateClock(); updateButtons(); drawMini(); commentateFlow();
      const ch = match.shotCharging && input.btn.b2.down;
      $('#power').classList.toggle('hidden', !ch);
      if (ch) $('#power i').style.width = (clamp(input.btn.b2.held / 0.85, 0.15, 1) * 100) + '%';
      const gx = Math.abs(match.ball.x);
      const live = match.state === 'play' || match.state === 'set';
      sound.setExcitement(clamp((gx - 25) / 27, 0, 1), live);
      sound.update(dt, live && !paused);
    }
    updateTag();
  } else { ring.visible = recvRing.visible = aimArrow.visible = false; }
  renderer.render(scene, camera);
}

// ---------- 通算成績 ----------
function recordMatch() {
  if (!match || match.pr || match.o.autoplay) return;
  const [A, B] = match.teams;
  addMatch(records, {
    my: A.data.id, opp: B.data.id, gf: A.stats.goals, ga: B.stats.goals, pk: match.so ? match.so.score.slice() : null, cup: cupMatch, lg: lgMatch,
    weather: match.o.weather || 'sunny', night: !!match.o.night,
    scorers: match.events.filter(e => e.team === 0 && !e.name.endsWith('(OG)')).map(e => e.name),
  });
  saveRecords(records);
}
const pct = (a, b) => (b ? Math.round(a / b * 100) : 0);
const gd = s => { const v = s.gf - s.ga; return `${v > 0 ? '+' : ''}${v}`; };
const md = d => { const [, m, dd] = d.split('-'); return `${+m}/${+dd}`; };
function renderRecords() {
  const r = records, a = r.all;
  $('#recSub').textContent = a.p ? '最後まで戦った試合・大会・リーグ戦を記録しています（練習は含みません）' : '';
  if (!a.p) {
    $('#recBody').innerHTML = '<div class="empty">まだ記録がありません。<br>試合・大会・リーグ戦の試合を最後まで戦うと、ここに勝敗や得点が記録されます。</div>';
    $('#recClear').classList.add('hidden');
    return;
  }
  $('#recClear').classList.remove('hidden');
  const tile = (v, l, c = '') => `<div class="tile ${c}"><b>${v}</b><small>${l}</small></div>`;
  let h = `<div class="tiles">${tile(a.p, '試合')}${tile(a.w, '勝ち', 'win')}${tile(a.d, '引き分け')}${tile(a.l, '負け', 'lose')}` +
    `${tile(pct(a.w, a.p) + '%', '勝率')}${tile(a.gf, '得点')}${tile(a.ga, '失点')}</div>`;
  const c = r.cups, run = r.run;
  const now = run.win >= 2 ? `${run.win}連勝中` : run.unbeaten >= 2 ? `${run.unbeaten}試合負けなし` : '';
  const facts = [
    ['連勝・無敗', `最長${run.bestWin}連勝　最長${run.bestUnbeaten}試合負けなし${now ? `（いま${now}）` : ''}`],
    ['大会', c.n ? `${c.n}回出場　優勝${c.won}回　準優勝${c.final}回　ベスト4 ${c.semi}回` : 'まだ最後まで戦った大会はありません'],
    ['リーグ戦', r.leagues.n ? `${r.leagues.n}回完走　優勝${r.leagues.won}回　最高${r.leagues.best}位` : 'まだ最後まで戦ったリーグ戦はありません'],
    ['PK戦', a.pkw + a.pkl ? `${a.pkw}勝${a.pkl}敗` : 'なし'],
    ['最大の勝ち', r.best ? `${r.best.gf}-${r.best.ga}　${esc(teamOf(r.best.my).short)} 対 ${esc(teamOf(r.best.opp).name)}（${md(r.best.date)}）` : 'まだありません'],
  ];
  const left = `<dl class="facts">${facts.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>` +
    `<table class="gtab"><caption>使ったチーム</caption><tr><th style="text-align:left">チーム</th><th>試</th><th>勝</th><th>分</th><th>敗</th><th>得失</th><th>優勝</th></tr>` +
    Object.entries(r.team).sort((x, y) => y[1].p - x[1].p).map(([id, s]) => `<tr><td class="tn">${chipOf(id)}${esc(teamOf(id).name)}</td><td>${s.p}</td><td>${s.w}</td><td>${s.d}</td><td>${s.l}</td><td>${gd(s)}</td><td class="pt">${(c.byTeam[id] || 0) + (r.leagues.byTeam[id] || 0)}</td></tr>`).join('') + '</table>' +
    `<table class="gtab"><caption>相手別</caption><tr><th style="text-align:left">相手</th><th>試</th><th>勝</th><th>分</th><th>敗</th><th>得失</th></tr>` +
    Object.entries(r.vs).sort((x, y) => y[1].p - x[1].p).map(([id, s]) => `<tr><td class="tn">${chipOf(id)}${esc(teamOf(id).name)}</td><td>${s.p}</td><td>${s.w}</td><td>${s.d}</td><td>${s.l}</td><td>${gd(s)}</td></tr>`).join('') + '</table>';
  const sc = topScorers(r);
  const wx = x => `${WEATHER_NAME[x.w] || '晴れ'}${x.n ? '・夜' : ''}`;
  const right = `<table class="gtab"><caption>得点ランキング</caption>${sc.length ? sc.map((x, i) => `<tr><td>${i + 1}</td><td class="tn">${chipOf(x.team)}${esc(x.name)}</td><td style="color:var(--dim)">${esc(teamOf(x.team).short)}</td><td class="pt">${x.g}点</td></tr>`).join('') : '<tr><td>まだ得点がありません</td></tr>'}</table>` +
    `<div class="sec">最近の試合</div><div class="recent">${r.recent.map(x => {
      const res = x.gf > x.ga ? 'w' : x.gf < x.ga ? 'l' : 'd';
      const pk = x.pk ? `（PK ${x.pk[0]}-${x.pk[1]}）` : '';
      return `<span class="l">${md(x.date)}${x.cup ? '・大会' : x.lg ? '・リーグ' : ''}</span><span class="r ${res}">${{ w: '勝', d: '分', l: '敗' }[res]}</span>` +
        `<span>${esc(teamOf(x.my).short)} 対 ${esc(teamOf(x.opp).name)}</span><span class="sc">${x.gf}-${x.ga}${pk}</span><span class="l">${wx(x)}</span>`;
    }).join('')}</div>`;
  h += `<div class="grid2"><div>${left}</div><div>${right}</div></div>`;
  $('#recBody').innerHTML = h;
}
let recClearArmed = false;
$('#toRecords').addEventListener('click', () => { sound.init(); sound.setEnabled(prefs.sound); sound.click(); recClearArmed = false; $('#recClear').textContent = '記録を消す'; renderRecords(); show('#records'); });
$('#recBack').addEventListener('click', () => show('#title'));
$('#recClear').addEventListener('click', () => {
  // 誤って消さないよう、2回押したら消す
  if (!recClearArmed) { recClearArmed = true; $('#recClear').textContent = 'もう一度押すと消えます'; return; }
  recClearArmed = false; clearRecords(); records = emptyRecords(); $('#recClear').textContent = '記録を消す'; renderRecords();
});

// ---------- 作戦 ----------
let tacTimer = 0, tacSig = '';
function tacAvailable() { return mode === 'match' && match && !match.pr && !match.so && !replay && !paused && !match.o.autoplay; }
function updateTac() {
  const ok = tacAvailable();
  const k = match ? match.teams[0].tactic : 'normal';
  const sig = `${ok}${k}`;
  if (sig === tacSig) return;
  tacSig = sig;
  $('#tacBtn').classList.toggle('hidden', !ok);
  $('#tacBtn').classList.toggle('on', k !== 'normal');
  $('#tacCur').textContent = TACTICS[k];
  for (const b of document.querySelectorAll('#tacPanel button')) b.classList.toggle('sel', b.dataset.k === k);
  if (!ok) closeTac();
}
function closeTac() { $('#tacPanel').classList.add('hidden'); clearTimeout(tacTimer); }
function openTac() {
  $('#tacPanel').classList.remove('hidden');
  clearTimeout(tacTimer); tacTimer = setTimeout(closeTac, 5000);
}
function chooseTac(k) {
  if (!tacAvailable()) return;
  match.setTactic(match.teams[0], k);
  sound.click(); closeTac(); updateTac();
}
$('#tacBtn').addEventListener('pointerdown', e => {
  e.stopPropagation();
  if (!tacAvailable()) return;
  if ($('#tacPanel').classList.contains('hidden')) openTac(); else closeTac();
});
$('#tacPanel').addEventListener('pointerdown', e => { e.stopPropagation(); const b = e.target.closest('button'); if (b) chooseTac(b.dataset.k); });

// ---------- 画面遷移 ----------
const screens = ['#title', '#setup', '#help', '#pause', '#subs', '#halftime', '#cup', '#league', '#practice', '#records', '#maker'];
function show(id) { for (const s of screens) $(s).classList.toggle('hidden', s !== id); }

function startDemo() {
  const ids = TEAMS.map(t => t.id);
  const a = ids[Math.floor(Math.random() * ids.length)];
  let b; do { b = ids[Math.floor(Math.random() * ids.length)]; } while (b === a);
  // タイトル画面の裏の試合は、天候と時間帯を毎回変える
  newMatch({ my: a, cpu: b, diff: 'normal', len: 3, autoplay: true, weather: randomWeather(), night: Math.random() < 0.45 });
}

function toTitle(screen = '#title') {
  if (reel) endReel(false);
  mode = 'title'; paused = false; cupMatch = false; lgMatch = false;
  voice.stop();
  $('#hud').classList.add('hidden'); $('#controls').classList.add('hidden'); $('#fade').classList.remove('on');
  if (screen === '#cup') renderCup();
  if (screen === '#league') renderLeague();
  if (screen === '#practice') renderPractice();
  show(screen);
  startDemo();
  sound.setExcitement(0.2, true);
}

function teamIcon(t) {
  const k = t.kit;
  return `<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M10 4l-7 4 3 7 3-1v15h14V14l3 1 3-7-7-4c-1 2-3 3-6 3s-5-1-6-3z" fill="${k.shirt}" stroke="rgba(255,255,255,.7)" stroke-width="1.2"/><path d="M12 22h8" stroke="${k.num}" stroke-width="2.5"/></svg>`;
}
function renderSetup() {
  const mk = (el, key, nameEl) => {
    const make = key === 'my' ? `<button class="team make" data-make="1"><span class="plus">${myDraft ? '✎' : '＋'}</span><span class="n">${myDraft ? '編集' : '作る'}</span></button>` : '';
    el.innerHTML = TEAMS.map(t => `<button class="team${prefs[key] === t.id ? ' sel' : ''}" data-id="${t.id}">${teamIcon(t)}<span class="n">${esc(t.short)}</span><span class="r">${'★'.repeat(Math.round((t.rating - 70) / 3.5))}</span></button>`).join('') + make;
    el.classList.toggle('wide', TEAMS.length + (make ? 1 : 0) > 8);
    const t = TEAMS.find(x => x.id === prefs[key]);
    nameEl.innerHTML = `${esc(t.name)}<small>総合${t.rating}・${{ balanced: 'バランス', possession: 'パスでつなぐ', counter: '速攻', press: '前から奪う' }[t.style]}</small>`;
  };
  mk($('#myTeams'), 'my', $('#myName'));
  mk($('#cpuTeams'), 'cpu', $('#cpuName'));
  const isCup = setupMode === 'cup', isLg = setupMode === 'league';
  $('#cpuCol').classList.toggle('hidden', isCup || isLg); $('#cupInfo').classList.toggle('hidden', !isCup); $('#lgInfo').classList.toggle('hidden', !isLg);
  $('#kickoff').textContent = isCup ? '大会をはじめる' : isLg ? 'リーグ戦をはじめる' : 'キックオフ';
  if (!prefs.legs) prefs.legs = 2;
  $('#legsSeg').innerHTML = [[1, '7試合（各1回）'], [2, '14試合（ホーム＆アウェー）']].map(([v, n]) => `<button data-g="${v}" class="${v === prefs.legs ? 'sel' : ''}">${n}</button>`).join('');
  const my = TEAMS.find(t => t.id === prefs.my);
  const form = prefs.form || my.formation;
  $('#formSeg').innerHTML = Object.keys(FORMATIONS).map(f => `<button data-f="${f}" class="${f === form ? 'sel' : ''}">${f}</button>`).join('');
  $('#diffSeg').innerHTML = Object.entries(DIFFICULTY).map(([k, v]) => `<button data-d="${k}" class="${k === prefs.diff ? 'sel' : ''}">${v.label}</button>`).join('');
  $('#lenSeg').innerHTML = [3, 5, 10].map(n => `<button data-l="${n}" class="${n === prefs.len ? 'sel' : ''}">${n}分</button>`).join('');
  $('#speedSeg').innerHTML = SPEEDS.map(([v, n]) => `<button data-s="${v}" class="${v === prefs.speed ? 'sel' : ''}">${n}</button>`).join('');
  renderEnvSegs('#wxSeg', '#timeSeg');
}
function renderEnvSegs(w, t) {
  $(w).innerHTML = WEATHERS.map(([k, n]) => `<button data-w="${k}" class="${k === prefs.weather ? 'sel' : ''}">${n}</button>`).join('');
  $(t).innerHTML = TIMES.map(([k, n]) => `<button data-t="${k}" class="${k === prefs.time ? 'sel' : ''}">${n}</button>`).join('');
}
function bindEnvSegs(w, t, rerender) {
  $(w).addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; prefs.weather = b.dataset.w; sound.click(); savePrefs(); rerender(); });
  $(t).addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; prefs.time = b.dataset.t; sound.click(); savePrefs(); rerender(); });
}
$('#myTeams').addEventListener('click', e => { const b = e.target.closest('.team'); if (!b) return; if (b.dataset.make) { sound.click(); openMaker('#setup'); return; } prefs.my = b.dataset.id; prefs.form = null; if (prefs.cpu === prefs.my) prefs.cpu = TEAMS.find(t => t.id !== prefs.my).id; sound.click(); renderSetup(); });
$('#cpuTeams').addEventListener('click', e => { const b = e.target.closest('.team'); if (!b) return; if (b.dataset.id === prefs.my) return; prefs.cpu = b.dataset.id; sound.click(); renderSetup(); });
$('#formSeg').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; prefs.form = b.dataset.f; sound.click(); renderSetup(); });
$('#diffSeg').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; prefs.diff = b.dataset.d; sound.click(); renderSetup(); });
$('#lenSeg').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; prefs.len = +b.dataset.l; sound.click(); renderSetup(); });
$('#speedSeg').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; prefs.speed = +b.dataset.s; sound.click(); renderSetup(); });
bindEnvSegs('#wxSeg', '#timeSeg', () => renderSetup());
$('#legsSeg').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; prefs.legs = +b.dataset.g; sound.click(); savePrefs(); renderSetup(); });

$('#toSetup').addEventListener('click', () => { sound.init(); sound.setEnabled(prefs.sound); sound.click(); setupMode = 'match'; renderSetup(); show('#setup'); });
$('#toCup').addEventListener('click', () => {
  sound.init(); sound.setEnabled(prefs.sound); sound.click();
  if (cup && cup.stage !== 'done') { renderCup(); show('#cup'); }
  else { setupMode = 'cup'; renderSetup(); show('#setup'); }
});
$('#toLeague').addEventListener('click', () => {
  sound.init(); sound.setEnabled(prefs.sound); sound.click();
  if (league && !league.done) { renderLeague(); show('#league'); }
  else { setupMode = 'league'; renderSetup(); show('#setup'); }
});
$('#setupBack').addEventListener('click', () => show('#title'));
let helpReturn = '#title';
$('#toHelp').addEventListener('click', () => { sound.init(); helpReturn = '#title'; show('#help'); });
$('#openHelp2').addEventListener('click', () => { helpReturn = '#pause'; show('#help'); });
$('#helpBack').addEventListener('click', () => show(helpReturn));

$('#kickoff').addEventListener('click', () => {
  sound.init(); sound.setEnabled(prefs.sound);
  savePrefs();
  if (setupMode === 'cup') {
    cup = createCup({ my: prefs.my, form: prefs.form, diff: prefs.diff, len: prefs.len });
    saveCup(cup);
    renderCup(); show('#cup');
    return;
  }
  if (setupMode === 'league') {
    league = L.createLeague({ my: prefs.my, form: prefs.form, diff: prefs.diff, len: prefs.len, legs: prefs.legs || 2 });
    L.saveLeague(league);
    renderLeague(); show('#league');
    return;
  }
  if (prefs.cpu === prefs.my) return;
  cupMatch = false; lgMatch = false;
  startMatch({ my: prefs.my, cpu: prefs.cpu, form: prefs.form, diff: prefs.diff, len: prefs.len });
});
let lastOpts = null;
function startMatch(opts) {
  // 「おまかせ」はここで天候を決める（やり直しのときは同じ天候のまま）
  if (!opts.weather) Object.assign(opts, resolveEnv());
  lastOpts = opts;
  newMatch(opts);
  mode = 'match'; paused = false; applySpeed();
  show(null);
  $('#hud').classList.remove('hidden'); $('#controls').classList.remove('hidden'); $('#mini').classList.remove('hidden');
  input.reset(); lastLabels = ''; lastClockText = '';
  updateScore();
  sound.whistle('long');
  voice.stop();
  const intro = cupMatch ? ({ group: `大会、第${cup.round}節。`, semi: '準決勝です。', final: 'いよいよ決勝です。' }[cup.stage] || '')
    : lgMatch ? `リーグ戦、第${league.round}節。${league.round === league.rounds ? '最終節です。' : ''}` : '';
  const prIntro = { pk: 'PKの練習です', fk: 'フリーキックの練習です', pass: 'パス回しの練習です。何本つなげられるでしょうか' }[opts.practice];
  const envLine = { 'sunny-day': '', 'sunny-night': 'ナイトゲームです。', 'rain-day': '雨が降っています。ボールがよく滑りそうです。', 'rain-night': '雨のナイトゲーム。ボールがよく滑りそうです。',
    'snow-day': '雪が舞っています。ボールが止まりやすいピッチです。', 'snow-night': '雪の舞うナイトゲームです。' }[`${opts.weather}-${opts.night ? 'night' : 'day'}`] || '';
  voice.later(900, () => { if (mode === 'match') voice.say(prIntro || `${intro}${envLine}${teamFull(match.teams[0])}対${teamFull(match.teams[1])}、まもなくキックオフです`, 2); });
  if (opts.practice) showComment({ pk: 'PK練習：蹴る番と守る番が交互に来ます', fk: 'FK練習：壁を越えてゴールの隅を狙おう', pass: 'パス回し：相手に取られずに何本つなげられるか' }[opts.practice]);
  else showComment(`${cupMatch ? `${cupLine(cup)}　${match.teams[0].data.name} 対 ${match.teams[1].data.name}` : lgMatch ? `リーグ戦 ${L.leagueLine(league)}　${match.teams[0].data.name} 対 ${match.teams[1].data.name}` : `${match.teams[0].data.name} 対 ${match.teams[1].data.name}、まもなくキックオフ`}（${envName(opts.weather, opts.night)}）`);
  try { if (document.documentElement.requestFullscreen && !document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {}); } catch { /* 全画面不可 */ }
}

function pause() {
  if (mode !== 'match' || paused) return;
  paused = true; input.reset();
  $('#camBtn').textContent = `カメラ：${CAMS[prefs.cam].name}`;
  $('#sndBtn').textContent = `サウンド：${prefs.sound ? 'オン' : 'オフ'}`;
  $('#voiceBtn').textContent = `実況：${prefs.voice ? 'オン' : 'オフ'}`;
  voice.stop();
  $('#qualBtn').textContent = `画質：${prefs.quality === 'high' ? '高' : '軽量'}`;
  $('#speedBtn').textContent = `スピード：${speedName()}`;
  $('#openSubs').classList.toggle('hidden', !!match.so || !!match.pr);
  $('#quit').textContent = match.pr ? '練習をやめる' : cupMatch || lgMatch ? '試合をやめる（記録しない）' : '試合をやめる';
  $('#controls').classList.add('hidden');
  sound.setExcitement(0, false);
  show('#pause');
}
function resume() {
  paused = false; show(null); input.reset();
  if (!replay) $('#controls').classList.remove('hidden');
  last = performance.now();
}
$('#pauseBtn').addEventListener('pointerdown', e => { e.stopPropagation(); pause(); });
$('#resume').addEventListener('click', resume);
$('#camBtn').addEventListener('click', () => { prefs.cam = (prefs.cam + 1) % 3; savePrefs(); $('#camBtn').textContent = `カメラ：${CAMS[prefs.cam].name}`; });
$('#sndBtn').addEventListener('click', () => { prefs.sound = !prefs.sound; sound.setEnabled(prefs.sound); applyVoice(); savePrefs(); $('#sndBtn').textContent = `サウンド：${prefs.sound ? 'オン' : 'オフ'}`; });
$('#voiceBtn').addEventListener('click', () => { prefs.voice = !prefs.voice; applyVoice(); savePrefs(); $('#voiceBtn').textContent = `実況：${prefs.voice ? 'オン' : 'オフ'}`; });
$('#speedBtn').addEventListener('click', () => {
  const i = SPEEDS.findIndex(s => s[0] === prefs.speed);
  prefs.speed = SPEEDS[(i + 1) % SPEEDS.length][0];
  savePrefs(); applySpeed(); $('#speedBtn').textContent = `スピード：${speedName()}`;
});
$('#qualBtn').addEventListener('click', () => { prefs.quality = prefs.quality === 'high' ? 'low' : 'high'; savePrefs(); applyQuality(); $('#qualBtn').textContent = `画質：${prefs.quality === 'high' ? '高' : '軽量'}`; });
$('#quit').addEventListener('click', () => toTitle(match && match.pr ? '#practice' : cupMatch ? '#cup' : lgMatch ? '#league' : '#title'));
document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
window.addEventListener('keydown', e => {
  if (e.code === 'KeyT' && tacAvailable()) { const ks = Object.keys(TACTICS); chooseTac(ks[(ks.indexOf(match.teams[0].tactic) + 1) % ks.length]); return; }
  if (e.code === 'Escape' || e.code === 'KeyP') { if (paused && !$('#pause').classList.contains('hidden')) resume(); else pause(); } });

// ---------- 交代 ----------
let subReturn = '#pause', selOut = null;
const POS = (m, p) => p.slot >= 0 ? FORMATIONS[m.teams[0].formation][p.slot][3] : p.role;
function renderSubs() {
  const t = match.teams[0];
  $('#subsLeft').textContent = `残り${t.subsLeft}人`;
  $('#formSeg2').innerHTML = Object.keys(FORMATIONS).map(f => `<button data-f="${f}" class="${f === t.formation ? 'sel' : ''}">${f}</button>`).join('');
  const row = (p, i, sel) => `<button class="pl${sel ? ' sel' : ''}" data-i="${i}"><span class="pos">${POS(match, p)}</span><b>${p.num}</b> ${esc(p.name)}${p.yellow ? '<span class="yc"></span>' : ''}<span class="st"><i style="width:${(p.stamina * 100).toFixed(0)}%"></i></span></button>`;
  const on = t.players.slice().sort((a, b) => a.slot - b.slot);
  $('#onList').innerHTML = on.map(p => row(p, t.roster.indexOf(p), p === selOut)).join('');
  $('#benchList').innerHTML = t.bench.map(p => row(p, t.roster.indexOf(p), false).replace('class="pos">' + POS(match, p), `class="pos">${p.role}`)).join('') || '<div class="sec">控えはいません</div>';
}
function openSubs(from) { subReturn = from; selOut = null; renderSubs(); show('#subs'); }
$('#openSubs').addEventListener('click', () => openSubs('#pause'));
$('#subsDone').addEventListener('click', () => { if (subReturn === '#halftime') showHalf(false); else show('#pause'); });
$('#formSeg2').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; match.setFormation(match.teams[0], b.dataset.f); renderSubs(); });
$('#onList').addEventListener('click', e => { const b = e.target.closest('.pl'); if (!b) return; const p = match.teams[0].roster[+b.dataset.i]; selOut = selOut === p ? null : p; renderSubs(); });
$('#benchList').addEventListener('click', e => {
  const b = e.target.closest('.pl'); if (!b || !selOut) return;
  const t = match.teams[0], inP = t.roster[+b.dataset.i];
  if (match.substitute(t, selOut, inP)) { selOut = null; buildMeshes(match); renderSubs(); updateScore(); }
});

// ---------- ハーフタイム / 試合終了 ----------
function statRows() {
  const [a, b] = match.teams.map(t => t.stats);
  const poss = a.poss + b.poss || 1;
  const pc = s => s.passes ? Math.round(s.passOk / s.passes * 100) + '%' : '-';
  const rows = [
    [Math.round(a.poss / poss * 100) + '%', 'ボール支配率', Math.round(b.poss / poss * 100) + '%'],
    [`${a.shots} (${a.onTarget})`, 'シュート（枠内）', `${b.shots} (${b.onTarget})`],
    [pc(a), 'パス成功率', pc(b)], [a.corners, 'コーナーキック', b.corners], [a.fouls, 'ファウル', b.fouls],
    [a.offsides, 'オフサイド', b.offsides], [a.yellow + ' / ' + a.red, '警告 / 退場', b.yellow + ' / ' + b.red],
  ];
  return rows.map(r => `<tr><td>${r[0]}</td><td>${r[1]}</td><td>${r[2]}</td></tr>`).join('');
}
function showHalf(final) {
  if (mode !== 'match') return;
  paused = true;
  $('#controls').classList.add('hidden');
  const [a, b] = match.teams;
  $('#htTitle').textContent = final ? '試合終了' : 'ハーフタイム';
  $('#htScore').innerHTML = `<span class="nm">${esc(a.data.name)}</span><span>${a.stats.goals} - ${b.stats.goals}</span><span class="nm">${esc(b.data.name)}</span>`;
  const sc = side => match.events.filter(e => e.team === side).map(e => `${esc(e.name)} ${e.min}'`).join('<br>');
  $('#htScorers').innerHTML = `<div>${sc(0)}</div><div>${sc(1)}</div>`;
  $('#htStats').innerHTML = statRows();
  $('#htSubs').textContent = final ? 'タイトルへ' : '選手交代';
  $('#htGo').textContent = final ? (cupMatch ? '大会の画面へ' : lgMatch ? 'リーグの画面へ' : 'もう一度') : '後半開始';
  $('#halftime').dataset.final = final ? '1' : '';
  $('#htReel').classList.toggle('hidden', !clips.length);
  $('#htReel').textContent = `名場面（${clips.length}）`;
  if (final) {
    const so = match.so;
    const diff = a.stats.goals - b.stats.goals || (so ? so.score[0] - so.score[1] : 0);
    const r = diff > 0 ? '勝利！' : diff < 0 ? '敗戦' : '引き分け';
    $('#htTitle').textContent = so ? `PK戦 ${so.score[0]}-${so.score[1]}　${r}` : `試合終了　${r}`;
  }
  sound.setExcitement(0, false);
  show('#halftime');
}
$('#htGo').addEventListener('click', () => {
  if ($('#halftime').dataset.final) {
    if (cupMatch) { toTitle('#cup'); return; }
    if (lgMatch) { toTitle('#league'); return; }
    startMatch(lastOpts); return;
  }
  match.resumeSecondHalf();
  voice.later(700, () => voice.say('後半、キックオフです', 2));
  paused = false; show(null); $('#controls').classList.remove('hidden'); input.reset(); last = performance.now();
  sound.whistle('long');
});
$('#htSubs').addEventListener('click', () => {
  if ($('#halftime').dataset.final) toTitle(); else openSubs('#halftime');
});

// ---------- 大会モード ----------
const teamOf = id => TEAMS.find(t => t.id === id);
function chipOf(id) { return `<span class="chip" style="background:${teamOf(id).kit.shirt}"></span>`; }
function resultRow(m, label = '') {
  const w = winner(m), mine = id => (id === cup.my ? ' mine' : '');
  const sc = played(m) ? `${m.hs} - ${m.as}${m.pk ? `<br><small>PK ${m.pk[0]}-${m.pk[1]}</small>` : ''}` : 'vs';
  return `<span class="l">${label}</span><span class="h${w === m.h ? ' w' : ''}${mine(m.h)}">${esc(teamOf(m.h).short)}</span>` +
    `<span class="sc">${sc}</span><span class="${w === m.a ? 'w' : ''}${mine(m.a)}">${esc(teamOf(m.a).short)}</span>`;
}
function renderCup() {
  const c = cup;
  $('#cupTitle').textContent = cupLine(c);
  $('#cupMe').innerHTML = `${teamIcon(teamOf(c.my))}${esc(teamOf(c.my).name)}`;
  $('#cupGroups').innerHTML = GROUPS.map(g => {
    const rows = standings(c, g).map((r, i) => `<tr class="${i < 2 ? 'q' : ''}${r.id === c.my ? ' mine' : ''}"><td>${i + 1}</td>` +
      `<td class="tn">${chipOf(r.id)}${esc(teamOf(r.id).name)}</td><td>${r.p}</td><td>${r.w}</td><td>${r.d}</td><td>${r.l}</td>` +
      `<td>${r.gf - r.ga > 0 ? '+' : ''}${r.gf - r.ga}</td><td class="pt">${r.pts}</td></tr>`).join('');
    return `<table class="gtab"><caption>グループ${g}</caption><tr><th></th><th style="text-align:left">チーム</th><th>試</th><th>勝</th><th>分</th><th>敗</th><th>得失</th><th>点</th></tr>${rows}</table>`;
  }).join('');
  let side = '';
  const nm = nextMatch(c);
  if (c.stage === 'done') {
    side += `<div class="champ card2"><small>優勝</small><div class="t">${esc(teamOf(c.champion).name)}</div><small>${c.champion === c.my ? 'おめでとうございます！' : `あなたの成績：${cupLine(c)}`}</small></div>`;
  } else if (nm) {
    const opp = teamOf(nm.h === c.my ? nm.a : nm.h);
    const style = { balanced: 'バランス', possession: 'パスでつなぐ', counter: '速攻', press: '前から奪う' }[opp.style];
    side += `<div class="card2"><small>次の試合　${c.stage === 'group' ? `第${c.round}節` : STAGE_NAME[c.stage]}${c.stage !== 'group' ? '（引き分けならPK戦）' : ''}</small>` +
      `<div class="vs"><span>${esc(teamOf(c.my).name)}</span><b>VS</b><span>${esc(opp.name)}</span></div><small>相手：総合${opp.rating}・${style}</small></div>`;
  }
  if (c.stage === 'group') {
    const mine = c.matches.filter(m => m.h === c.my || m.a === c.my);
    side += `<div class="sec">あなたの日程</div><div class="res">${mine.map(m => resultRow(m, `第${m.r}節`)).join('')}</div>`;
    if (c.last.length) side += `<div class="sec" style="margin-top:8px">第${c.round - 1}節の結果</div><div class="res">${c.last.map(i => c.matches[i]).filter(m => m.h !== c.my && m.a !== c.my).map(m => resultRow(m, `${m.g}組`)).join('')}</div>`;
  } else {
    side += `<div class="sec">決勝トーナメント</div><div class="res">${c.semis.map((m, i) => resultRow(m, `準決勝${i + 1}`)).join('')}${c.final ? resultRow(c.final, '決勝') : ''}</div>`;
  }
  $('#cupSide').innerHTML = side;
  $('#cupPlay').textContent = c.stage === 'done' ? '新しい大会' : c.stage === 'group' ? `第${c.round}節を戦う` : `${STAGE_NAME[c.stage]}を戦う`;
  $('#cupQuit').classList.toggle('hidden', c.stage === 'done');
  $('#cupQuit').textContent = '大会をやめる'; quitArmed = false;
  if (c.stage === 'done' && c.champion === c.my && !c.celebrated) { c.celebrated = true; saveCup(c); sound.cheer(); }
}
let quitArmed = false;
$('#cupPlay').addEventListener('click', () => {
  sound.init(); sound.setEnabled(prefs.sound);
  if (cup.stage === 'done') { clearCup(); cup = null; setupMode = 'cup'; renderSetup(); show('#setup'); return; }
  const m = nextMatch(cup);
  if (!m) return;
  cupMatch = true; lgMatch = false;
  startMatch({ my: cup.my, cpu: m.h === cup.my ? m.a : m.h, form: cup.form, diff: cup.diff, len: cup.len, knockout: cup.stage !== 'group' });
});
$('#cupHome').addEventListener('click', () => { sound.click(); show('#title'); });
$('#cupQuit').addEventListener('click', () => {
  // 押し間違いを防ぐため2回押しで確定
  if (!quitArmed) { quitArmed = true; $('#cupQuit').textContent = 'もう一度押すとやめます'; setTimeout(() => { if (quitArmed) { quitArmed = false; $('#cupQuit').textContent = '大会をやめる'; } }, 3000); return; }
  quitArmed = false; clearCup(); cup = null; sound.click(); show('#title');
});

// ---------- チーム作り ----------
let draft = null, makerBack = '#setup';
function openMaker(back) {
  makerBack = back;
  const d = myDraft || MT.defaultTeam();
  draft = JSON.parse(JSON.stringify(d));
  renderMaker(true);
  show('#maker');
}
function renderMaker(full) {
  const d = draft, t = MT.toTeam(d);
  $('#mkPreview').innerHTML = `${teamIcon(t)}<span>${esc(d.short || 'ORG')}</span>`;
  if (full) { $('#mkName').value = d.name; $('#mkShort').value = d.short; }
  const sw = (list, cur, k) => list.map(c => `<button class="swatch${c === cur ? ' sel' : ''}" data-${k}="${c}" style="background:${c}" aria-label="色"></button>`).join('');
  $('#mkShirt').innerHTML = sw(MT.SHIRTS, d.shirt, 'shirt');
  $('#mkShorts').innerHTML = sw(MT.SHORTS, d.shorts, 'shorts');
  $('#mkPow').innerHTML = MT.POWERS.map(([v, n]) => `<button data-p="${v}" class="${v === d.rating ? 'sel' : ''}">${n}</button>`).join('');
  $('#mkStyle').innerHTML = MT.STYLES.map(([v, n]) => `<button data-st="${v}" class="${v === d.style ? 'sel' : ''}">${n}</button>`).join('');
  $('#mkForm').innerHTML = Object.keys(FORMATIONS).map(f => `<button data-f="${f}" class="${f === d.formation ? 'sel' : ''}">${f}</button>`).join('');
  if (full) {
    const rs = MT.roles(d.formation), nums = MT.numbers(d);
    $('#mkPlayers').innerHTML = rs.map((r, i) => `${i === 11 ? '<div class="sub">控え</div>' : ''}<label class="mkp"><span class="pos">${r}</span><b>${nums[i]}</b><input data-i="${i}" maxlength="6" value="${esc(d.names[i] || '')}" autocomplete="off" enterkeyhint="next"></label>`).join('');
  }
}
$('#mkName').addEventListener('input', e => { draft.name = e.target.value; });
$('#mkShort').addEventListener('input', e => { const v = e.target.value.toUpperCase(); if (v !== e.target.value) e.target.value = v; draft.short = v; renderMaker(false); });
$('#mkShirt').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; draft.shirt = b.dataset.shirt; sound.click(); renderMaker(false); });
$('#mkShorts').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; draft.shorts = b.dataset.shorts; sound.click(); renderMaker(false); });
$('#mkPow').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; draft.rating = +b.dataset.p; sound.click(); renderMaker(false); });
$('#mkStyle').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; draft.style = b.dataset.st; sound.click(); renderMaker(false); });
$('#mkForm').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; draft.formation = b.dataset.f; sound.click(); renderMaker(true); });
$('#mkPlayers').addEventListener('input', e => { const i = e.target.dataset.i; if (i != null) draft.names[+i] = e.target.value; });
$('#mkRandom').addEventListener('click', () => { sound.click(); draft.names = MT.randomNames(); renderMaker(true); });
$('#mkBack').addEventListener('click', () => { sound.click(); show(makerBack); });
$('#mkSave').addEventListener('click', () => {
  const d = draft;
  d.name = MT.clean(d.name, 12) || 'マイチーム';
  d.short = MT.clean(d.short, 3).toUpperCase() || 'ORG';
  // 空欄や同じ名前は、おまかせの名前で埋める
  const used = new Set(), spare = MT.randomNames(40);
  d.names = d.names.map(n => {
    let v = MT.clean(n, 6);
    if (!v || used.has(v)) { do { v = spare.shift(); } while (used.has(v)); }
    used.add(v); return v;
  });
  myDraft = d; MT.saveMyTeam(d); MT.applyMyTeam(d);
  prefs.my = MT.MY_ID; prefs.form = null;
  if (prefs.cpu === prefs.my) prefs.cpu = 'chk';
  savePrefs(); sound.click();
  if (makerBack === '#practice') renderPractice(); else renderSetup();
  show(makerBack);
});

// ---------- リーグ戦 ----------
const FORM_MARK = { w: '<i class="fw">勝</i>', d: '<i class="fd">分</i>', l: '<i class="fl">敗</i>' };
function lgRow(m, label = true) {
  const my = league.my, mine = id => (id === my ? ' mine' : '');
  const w = played(m) ? (m.hs > m.as ? m.h : m.hs < m.as ? m.a : null) : null;
  const sc = played(m) ? `${m.hs} - ${m.as}` : 'vs';
  return `<span class="l">${label ? `第${m.r}節` : ''}</span><span class="h${w === m.h ? ' w' : ''}${mine(m.h)}">${esc(teamOf(m.h).short)}</span>` +
    `<span class="sc">${sc}</span><span class="${w === m.a ? 'w' : ''}${mine(m.a)}">${esc(teamOf(m.a).short)}</span>`;
}
function renderLeague() {
  const lg = league, t = L.table(lg);
  $('#lgTitle').textContent = L.leagueLine(lg);
  $('#lgMe').innerHTML = `${teamIcon(teamOf(lg.my))}${esc(teamOf(lg.my).name)}`;
  $('#lgTable').innerHTML = `<table class="gtab ltab"><tr><th></th><th style="text-align:left">チーム</th><th>試</th><th>勝</th><th>分</th><th>敗</th><th>得</th><th>失</th><th>差</th><th>点</th><th class="fm">直近</th></tr>` +
    t.map((r, i) => `<tr class="${i === 0 ? 'q' : ''}${r.id === lg.my ? ' mine' : ''}"><td>${i + 1}</td><td class="tn">${chipOf(r.id)}${esc(teamOf(r.id).name)}</td>` +
      `<td>${r.p}</td><td>${r.w}</td><td>${r.d}</td><td>${r.l}</td><td>${r.gf}</td><td>${r.ga}</td><td>${r.gf - r.ga > 0 ? '+' : ''}${r.gf - r.ga}</td><td class="pt">${r.pts}</td>` +
      `<td class="fm">${r.form.slice(-3).map(f => FORM_MARK[f]).join('')}</td></tr>`).join('') + '</table>';
  let side = '';
  const nm = L.nextMatch(lg);
  const cl = !lg.done && L.clinched(lg);
  if (lg.done) {
    side += `<div class="champ card2"><small>リーグ優勝</small><div class="t">${esc(teamOf(lg.champion).name)}</div><small>${lg.rank === 1 ? 'おめでとうございます！' : `あなたの最終順位：${lg.rank}位（${t.length}チーム中）`}</small></div>`;
  } else if (nm) {
    const oppId = nm.h === lg.my ? nm.a : nm.h, opp = teamOf(oppId);
    const style = { balanced: 'バランス', possession: 'パスでつなぐ', counter: '速攻', press: '前から奪う' }[opp.style];
    const started = lg.matches.some(played);
    const after = L.myMatches(lg).filter(m => !played(m) && m !== nm).slice(0, 2)
      .map(m => `第${m.r}節 ${esc(teamOf(m.h === lg.my ? m.a : m.h).short)}（${m.h === lg.my ? 'H' : 'A'}）`).join('　');
    side += `<div class="card2"><small>次の試合　第${lg.round}節${lg.round === lg.rounds ? '（最終節）' : ''}　${nm.h === lg.my ? 'ホーム' : 'アウェー'}</small>` +
      `<div class="vs"><span>${esc(teamOf(lg.my).name)}</span><b>VS</b><span>${esc(opp.name)}</span></div>` +
      `<small>相手：${started ? `いま${L.rankOf(lg, oppId)}位・` : ''}総合${opp.rating}・${style}</small>` +
      `${after ? `<small class="after">このあと：${after}</small>` : ''}</div>`;
    if (cl) side += `<div class="card2 clinch">${cl === lg.my ? 'リーグ優勝が決まりました！　残りの試合も戦えます' : `${esc(teamOf(cl).name)}の優勝が決まりました`}</div>`;
  }
  if (lg.last.length) {
    const r = lg.matches[lg.last[0]].r;
    side += `<div class="sec">第${r}節の結果</div><div class="res">${lg.last.map(i => lgRow(lg.matches[i], false)).join('')}</div>`;
  }
  const done = L.myMatches(lg).filter(played);
  if (done.length) {
    const s = done.reduce((a, m) => { const my = m.h === lg.my ? m.hs : m.as, op = m.h === lg.my ? m.as : m.hs; a[my > op ? 'w' : my < op ? 'l' : 'd']++; return a; }, { w: 0, d: 0, l: 0 });
    side += `<div class="sec" style="margin-top:8px">あなたの成績</div><div class="lgsum">${s.w}勝 ${s.d}分 ${s.l}敗<span>${t.find(r => r.id === lg.my).form.slice(-7).map(f => FORM_MARK[f]).join('')}</span></div>`;
  }
  $('#lgSide').innerHTML = side;
  $('#lgPlay').textContent = lg.done ? '新しいリーグ戦' : `第${lg.round}節を戦う`;
  $('#lgQuit').classList.toggle('hidden', lg.done);
  $('#lgQuit').textContent = 'リーグ戦をやめる'; lgQuitArmed = false;
  if (lg.done && lg.rank === 1 && !lg.celebrated) { lg.celebrated = true; L.saveLeague(lg); sound.cheer(); }
}
let lgQuitArmed = false;
$('#lgPlay').addEventListener('click', () => {
  sound.init(); sound.setEnabled(prefs.sound);
  if (league.done) { L.clearLeague(); league = null; setupMode = 'league'; renderSetup(); show('#setup'); return; }
  const m = L.nextMatch(league);
  if (!m) return;
  lgMatch = true; cupMatch = false;
  startMatch({ my: league.my, cpu: m.h === league.my ? m.a : m.h, form: league.form, diff: league.diff, len: league.len });
});
$('#lgHome').addEventListener('click', () => { sound.click(); show('#title'); });
$('#lgQuit').addEventListener('click', () => {
  // 押し間違いを防ぐため2回押しで確定
  if (!lgQuitArmed) { lgQuitArmed = true; $('#lgQuit').textContent = 'もう一度押すとやめます'; setTimeout(() => { if (lgQuitArmed) { lgQuitArmed = false; $('#lgQuit').textContent = 'リーグ戦をやめる'; } }, 3000); return; }
  lgQuitArmed = false; L.clearLeague(); league = null; sound.click(); show('#title');
});

// ---------- 練習モード ----------
function saveRecord(k, v) {
  prefs.rec = prefs.rec || {};
  if (v > (prefs.rec[k] || 0)) { prefs.rec[k] = v; savePrefs(); }
}
function renderPractice() {
  $('#prTeams').innerHTML = TEAMS.map(t => `<button class="team${prefs.my === t.id ? ' sel' : ''}" data-id="${t.id}">${teamIcon(t)}<span class="n">${esc(t.short)}</span></button>`).join('');
  $('#prTeams').classList.toggle('wide', TEAMS.length > 8);
  $('#prDiff').innerHTML = Object.entries(DIFFICULTY).map(([k, v]) => `<button data-d="${k}" class="${k === prefs.diff ? 'sel' : ''}">${v.label}</button>`).join('');
  renderEnvSegs('#prWx', '#prTime');
  const r = prefs.rec || {};
  $('#prRecPk').textContent = r.pk ? `これまでの最高：${r.pk}本成功` : '';
  $('#prRecFk').textContent = r.fk ? `これまでの最高：${r.fk}本連続成功` : '';
  $('#prRecPass').textContent = r.pass ? `これまでの最高：${r.pass}本連続` : '';
}
$('#toPractice').addEventListener('click', () => { sound.init(); sound.setEnabled(prefs.sound); sound.click(); renderPractice(); show('#practice'); });
$('#prBack').addEventListener('click', () => { sound.click(); show('#title'); });
$('#prTeams').addEventListener('click', e => { const b = e.target.closest('.team'); if (!b) return; prefs.my = b.dataset.id; prefs.form = null; if (prefs.cpu === prefs.my) prefs.cpu = TEAMS.find(t => t.id !== prefs.my).id; sound.click(); savePrefs(); renderPractice(); });
$('#prDiff').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; prefs.diff = b.dataset.d; sound.click(); savePrefs(); renderPractice(); });
bindEnvSegs('#prWx', '#prTime', () => renderPractice());
$('#prCards').addEventListener('click', e => {
  const c = e.target.closest('.prcard'); if (!c) return;
  sound.init(); sound.setEnabled(prefs.sound);
  const cpu = prefs.cpu !== prefs.my ? prefs.cpu : TEAMS.find(t => t.id !== prefs.my).id;
  cupMatch = false;
  startMatch({ my: prefs.my, cpu, form: prefs.form, diff: prefs.diff, len: 5, practice: c.dataset.k });
});

// ---------- 起動 ----------
applyQuality();
$('#loading').remove();
toTitle();
requestAnimationFrame(t => { last = t; frame(t); });
window.__game = { get match() { return match; }, get cup() { return cup; }, get league() { return league; }, get records() { return records; }, input, prefs, sound, env, ball: ballMesh };
