// 試合エンジン：ボール物理、ルール、選手AI、セットプレー、リプレイ記録
import { F, FORMATIONS, makeRoster, DIFFICULTY } from './data.js';

const G = 9.81, BR = 0.11, ROLL = 2.3;
// 作戦：前に出るほど疲れやすい
export const TACTICS = { normal: 'いつもどおり', attack: '攻撃的', defend: '守備的', press: '前から奪う' };
const TACTIC_FATIGUE = { normal: 1, attack: 1.15, defend: 0.85, press: 1.3 };
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const hyp = Math.hypot;
const rnd = Math.random;
const gauss = () => (rnd() + rnd() + rnd() - 1.5) / 0.87;
const angN = a => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };
const pick = a => a[Math.floor(rnd() * a.length)];

export class Player {
  constructor(team, info, idx) {
    this.team = team; this.info = info; this.idx = idx;
    this.name = info.name; this.num = info.num; this.role = info.role; this.st = { ...info.st };
    this.gid = team.side * 16 + idx;
    this.x = 0; this.z = 0; this.vx = 0; this.vz = 0; this.wx = 0; this.wz = 0; this.face = 0;
    this.phase = rnd() * 6; this.pose = 0; this.poseT = 0;
    this.stamina = 1; this.yellow = 0; this.off = false; this.onPitch = false; this.slot = -1;
    this.busy = 0; this.cool = 0; this.decT = 0; this.dribDir = 0; this.sprint = false; this.cutT = 0; this.cutCool = 0;
    this.slideT = 0; this.slideHit = false; this.hands = false; this.holdT = 0;
    this.diveT = 0; this.runT = 0; this.tx = 0; this.tz = 0; this.queued = null; this.wall = false;
    this.goals = 0;
  }
  get isGK() { return this.slot === 0; }
  stat(k) { return Math.min(0.99, this.st[k] * this.team.mult); }
}

export class Match {
  constructor(o) {
    this.o = o;
    this.diff = DIFFICULTY[o.difficulty] || DIFFICULTY.normal;
    // 天候：雨はボールがよく転がり、雪は止まりやすく走りにくい
    const W = { rain: { roll: 0.72, bounce: 0.42, keep: 0.93, spd: 0.98 }, snow: { roll: 1.5, bounce: 0.34, keep: 0.8, spd: 0.93 } }[o.weather] || { roll: 1, bounce: 0.55, keep: 0.88, spd: 1 };
    this.roll = ROLL * W.roll; this.bounce = W.bounce; this.bounceKeep = W.keep; this.spdMul = W.spd;
    this.ev = o.onEvent || (() => {});
    this.teams = [this._team(o.home, 0, !o.autoplay, o.kits[0], o.homeForm), this._team(o.away, 1, false, o.kits[1], o.awayForm)];
    this.teams[0].opp = this.teams[1]; this.teams[1].opp = this.teams[0];
    this.all = [...this.teams[0].roster, ...this.teams[1].roster];
    this.ball = { x: 0, y: BR, z: 0, vx: 0, vy: 0, vz: 0, spin: 0, owner: null, last: null, lastTeam: null, kick: null };
    this.minutes = o.minutes;
    this.timeScale = 5400 / (o.minutes * 60);
    this.fatigue = 5 / o.minutes;
    this.clock = 0; this.half = 1; this.halfEnd = 2700 + 60 + Math.floor(rnd() * 150);
    this.time = 0;
    this.active = null; this.switchCool = 0;
    this.offSet = null; this.offTeam = null;
    this.pass = null; this.fromSet = null;
    this.pred = Array.from({ length: 31 }, () => ({ x: 0, y: 0, z: 0 }));
    this.rec = new Recorder(this.all);
    this.lastComment = -9; this.humanPress = false;
    this.aim = { x: 1, z: 0 };
    this.cpuSubTimes = [60 * 60, 75 * 60];
    this.events = [];
    if (o.practice) this.startPractice();
    else this.goTo('prep', { type: 'kickoff', team: this.teams[0] });
  }

  _team(data, side, human, kit, formation) {
    const t = { side, data, kit, human, formation: formation || data.formation, dir: side === 0 ? 1 : -1, subsLeft: 5,
      style: data.style, tactic: 'normal', mult: human ? 1 : this.diff.cpu, err: human ? 0.95 : this.diff.err,
      stats: { goals: 0, shots: 0, onTarget: 0, passes: 0, passOk: 0, fouls: 0, corners: 0, offsides: 0, yellow: 0, red: 0, poss: 0 } };
    t.roster = makeRoster({ ...data, formation: data.formation }).map((info, i) => new Player(t, info, i));
    // フォーメーションを変えた場合は役割が近い選手を枠へ割り当てる
    t.onPitch = t.roster.slice(0, 11);
    t.bench = t.roster.slice(11);
    this._assignSlots(t);
    return t;
  }

  _assignSlots(t) {
    const form = FORMATIONS[t.formation];
    const pool = t.onPitch.filter(p => !p.off);
    const order = ['GK', 'DF', 'MF', 'FW'];
    const slots = form.map((f, i) => ({ i, role: f[0], y: f[2], x: f[1] }));
    const used = new Set();
    const result = new Array(form.length).fill(null);
    // 同じ役割を優先し、足りない枠は近い役割から
    for (const pass of [0, 1, 2]) {
      for (const s of slots) {
        if (result[s.i]) continue;
        const cand = pool.filter(p => !used.has(p) && Math.abs(order.indexOf(p.role) - order.indexOf(s.role)) <= pass &&
          (s.role === 'GK') === (p.role === 'GK' || pass === 2 && !pool.some(q => !used.has(q) && q.role === 'GK')));
        if (!cand.length) continue;
        cand.sort((a, b) => Math.abs(a.slot >= 0 ? form[Math.min(a.slot, 10)][2] - s.y : 0) - Math.abs(b.slot >= 0 ? form[Math.min(b.slot, 10)][2] - s.y : 0));
        result[s.i] = cand[0]; used.add(cand[0]);
      }
    }
    for (const p of t.roster) { p.onPitch = false; }
    t.onPitch.forEach(p => { if (p.off) p.slot = -1; });
    result.forEach((p, i) => { if (p) { p.slot = i; p.onPitch = true; } });
    t.players = result.filter(Boolean);
  }

  setFormation(t, f) { t.formation = f; this._assignSlots(t); }

  substitute(t, outP, inP) {
    if (t.subsLeft <= 0 || outP.off || !t.bench.includes(inP)) return false;
    const i = t.onPitch.indexOf(outP);
    if (i < 0) return false;
    t.onPitch[i] = inP; t.bench.splice(t.bench.indexOf(inP), 1, outP);
    inP.slot = outP.slot; inP.onPitch = true; outP.onPitch = false; outP.slot = -1;
    inP.x = outP.x; inP.z = outP.z; inP.face = outP.face; inP.vx = inP.vz = 0;
    if (this.ball.owner === outP) this.ball.owner = inP;
    if (this.active === outP) this.active = inP;
    t.subsLeft--;
    t.players = t.players.map(p => (p === outP ? inP : p));
    this.ev('sub', { team: t, out: outP, in: inP });
    this.comment(`${t.data.short} 選手交代　${outP.name} → ${inP.name}`, true);
    return true;
  }

  // ---------------- 便利関数 ----------------
  comment(text, force = false) {
    if (!force && this.time - this.lastComment < 1.6) return;
    this.lastComment = this.time;
    this.ev('comment', { text });
  }
  goalX(t) { return t.dir * F.HL; }           // 攻めるゴール
  ownGoalX(t) { return -t.dir * F.HL; }
  inOwnBox(p, x = p.x, z = p.z) { const u = -x * p.team.dir; return u > F.HL - F.boxD && u < F.HL + 1 && Math.abs(z) < F.boxHW; }
  maxSpeed(p, sprint) {
    const top = 5.5 + p.stat('spd') * 2.9;
    const f = 0.7 + 0.3 * p.stamina;
    return (sprint ? top : top * 0.68) * f * this.spdMul * (this.ball.owner === p ? 0.88 : 1) * (p.cutT > 0 ? 1.15 : 1);
  }
  gk(t) { return t.players.find(p => p.isGK); }
  minuteText() {
    const m = Math.floor(this.clock / 60) + 1;
    const base = this.half === 1 ? 45 : 90;
    if (m > base) return `${base}+${m - base}`;
    return String(m);
  }

  setActive(p) {
    if (!p || p.isGK || !p.team.human || p.off) return;
    if (this.active !== p) { this.active = p; this.switchCool = 0.8; this.ev('active', { p }); }
  }

  // ---------------- 状態遷移 ----------------
  goTo(state, pending) {
    if (this.o.practice === 'pass' && pending) {
      // パス回し練習：相手ボールの再開はすべて自分のボールにする
      if (!pending.team.human) pending = this.prRestart();
      if (state === 'stop') this.prBreak();
    }
    this.state = state; this.stateT = 0;
    if (pending) this.pending = pending;
    if (state === 'prep') { this.arranged = false; this.ev('fade', { on: true }); }
  }

  update(dt, inp) {
    this.time += dt; this.stateT += dt;
    const s = this.state;
    if (s === 'half' || s === 'end' || s === 'replay') return;

    if (s === 'prep') {
      if (!this.arranged && this.stateT > 0.35) { this.arrange(); this.arranged = true; this.ev('fade', { on: false }); }
      if (this.stateT > 0.85) {
        this.goTo('set');
        this.setBanner();
      }
    }

    this.switchCool -= dt;
    this.predictBall();

    if (s === 'play' && !this.so) {
      this.clock += dt * this.timeScale;
      const owner = this.ball.owner;
      const pt = owner ? owner.team : this.ball.lastTeam;
      if (pt) pt.stats.poss += dt;
    }

    // 選手の意思決定
    const control = s === 'play' || s === 'set';
    for (const t of this.teams) for (const p of t.players) {
      if (s === 'play' && (this.so || this.o.practice === 'fk')) {
        // PK戦・FK練習：守るGKだけが反応し、ほかの選手は見守る
        if (p.isGK && t !== this.pending.team) this.gkThink(p, dt);
        else { p.wx *= 0.9; p.wz *= 0.9; p.sprint = false; }
      } else if (s === 'play') {
        if (p === this.active && t.human && !this.o.autoplay) this.humanThink(p, inp, dt);
        else this.think(p, dt);
      } else if (s === 'set') this.setThink(p, inp, dt);
      else if (s === 'goal') this.celebrateThink(p, dt);
      else { p.wx *= 0.9; p.wz *= 0.9; p.sprint = false; }
    }
    if (s === 'play' && !this.so && this.o.practice !== 'fk' && this.active && inp && !this.o.autoplay) this.autoSwitch(inp);
    if (s === 'play' && inp) this.humanPress = inp.btn.b3.down && !this.humanHasBall();

    this.movePlayers(dt);
    this.stepBall(dt);

    if (s === 'play' && this.so) {
      this.soWatch();
    } else if (s === 'play' && this.o.practice === 'fk') {
      this.fkWatch();
    } else if (s === 'play') {
      this.touchCheck();
      this.rules();
      this.cpuSubs();
      this.cpuTactics(dt);
    } else if (s === 'set' && this.state === 'set') {
      // 蹴った直後（同じコマ内で play に移った）ならボールを止めない
      this.holdSetBall();
    } else if (s === 'stop' && this.stateT > (this.so || this.o.practice === 'fk' ? 2.2 : 1.5)) {
      if (this.so) this.soSetup(this.pending.team);
      this.goTo('prep');
    } else if (s === 'stopEnd' && this.stateT > 2.2) {
      this.ev('whistle', { kind: 'end' });
      this.goTo('end'); this.ev('end', { so: this.so });
    } else if (s === 'goal' && this.stateT > 3.6) {
      this.goTo('replay');
      this.ev('replay', {});
    }

    if (control || s === 'goal' || s === 'stop') this.rec.capture(this, dt);
  }

  afterReplay() {
    this.goTo('prep', { type: 'kickoff', team: this.concede });
  }

  resumeSecondHalf() {
    this.half = 2; this.clock = 2700;
    this.halfEnd = 5400 + 60 + Math.floor(rnd() * 200);
    for (const t of this.teams) t.dir *= -1;
    for (const p of this.all) p.stamina = Math.min(1, p.stamina + 0.12);
    this.cpuSub(this.teams[1], 0.75);
    this.goTo('prep', { type: 'kickoff', team: this.teams[1] });
  }

  humanHasBall() {
    const o = this.ball.owner;
    if (this.state === 'set') return this.taker && this.taker.team.human;
    return !!(o && o.team.human);
  }

  // ---------------- ボール予測 ----------------
  predictBall() {
    const b = this.ball;
    let x = b.x, y = b.y, z = b.z, vx = b.vx, vy = b.vy, vz = b.vz;
    if (b.owner) { x = b.x; z = b.z; vx = b.owner.vx; vz = b.owner.vz; vy = 0; y = BR; }
    const h = 0.05;
    for (let i = 0; i <= 30; i++) {
      const pr = this.pred[i]; pr.x = x; pr.y = y; pr.z = z;
      for (let k = 0; k < 2; k++) {
        if (y > BR + 0.02 || vy > 0.3) {
          vy -= G * h; x += vx * h; y += vy * h; z += vz * h;
          if (y < BR) { y = BR; vy = vy < -1.2 ? -vy * this.bounce : 0; vx *= this.bounceKeep; vz *= this.bounceKeep; }
        } else {
          const sp = hyp(vx, vz);
          if (sp > 0) { const ns = Math.max(0, sp - (this.roll + sp * 0.06) * h); vx *= ns / sp; vz *= ns / sp; }
          x += vx * h; z += vz * h;
        }
      }
    }
  }

  // 選手がボールに追いつける時刻と地点
  intercept(p) {
    const sp = this.maxSpeed(p, true);
    for (let i = 0; i <= 30; i++) {
      const pr = this.pred[i];
      if (pr.y > 2.2) continue;
      const d = hyp(pr.x - p.x, pr.z - p.z) - 0.6;
      if (d / sp + 0.2 <= i * 0.1) return { t: i * 0.1, x: pr.x, z: pr.z };
    }
    const l = this.pred[30];
    return { t: 3 + hyp(l.x - p.x, l.z - p.z) / sp, x: l.x, z: l.z };
  }

  // ---------------- 陣形 ----------------
  slotPos(p, attacking) {
    const t = p.team, f = FORMATIONS[t.formation][p.slot];
    const b = this.ball;
    const bt = (b.x * t.dir + F.HL) / F.L;
    let shift = attacking ? 0.07 : -0.04;
    const tac = t.tactic;
    if (tac === 'normal') {
      if (!attacking && t.style === 'press') shift += 0.05;
      if (!attacking && t.style === 'counter') shift -= 0.05;
      if (attacking && t.style === 'counter' && f[0] === 'FW') shift += 0.04;
    } else if (tac === 'attack') {
      // 攻撃的：全体を押し上げ、守備の選手も攻撃に加わる
      shift += attacking ? (f[0] === 'DF' ? 0.09 : 0.06) : 0.05;
    } else if (tac === 'defend') {
      // 守備的：全体を下げ、守備の選手は自陣に残る
      shift -= attacking ? 0.07 : 0.07;
    } else if (tac === 'press') {
      if (!attacking) shift += 0.08;
    }
    let tt = f[1] * 0.56 + bt * 0.44 + shift;
    tt = clamp(tt, 0.07, 0.9);
    if (tac === 'defend') tt = Math.min(tt, f[0] === 'DF' ? 0.44 : f[0] === 'MF' ? 0.64 : 0.9);
    const widen = attacking ? (tac === 'attack' ? 1.12 : 1.05) : (tac === 'defend' ? 0.7 : 0.8);
    let z = f[2] * t.dir * F.HW * 0.82 * widen + b.z * (attacking ? 0.18 : 0.3);
    z = clamp(z, -F.HW + 1.5, F.HW - 1.5);
    let x = (tt * F.L - F.HL) * t.dir;
    return { x, z };
  }

  offsideLine(t) { // 相手の後ろから2人目（攻撃側から見た前進量）
    const d = t.dir;
    const us = t.opp.players.map(q => q.x * d).sort((a, b) => b - a);
    return Math.max(us[1] ?? 0, 0);
  }

  // ---------------- 人間の操作 ----------------
  humanThink(p, inp, dt) {
    if (p.busy > 0) { p.wx = p.wz = 0; return; }
    const jx = inp.x, jz = inp.y;
    const mag = Math.min(1, hyp(jx, jz));
    const sprint = inp.btn.dash.down && mag > 0.3;
    const sp = this.maxSpeed(p, sprint);
    p.sprint = sprint;
    p.wx = jx * sp; p.wz = jz * sp;
    if (mag > 0.25) { this.aim.x = jx / mag; this.aim.z = jz / mag; }
    const B = inp.btn;
    const b = this.ball;
    const dirx = mag > 0.25 ? jx / mag : Math.cos(p.face), dirz = mag > 0.25 ? jz / mag : Math.sin(p.face);

    if (b.owner === p) {
      p.queued = null;
      // 切り返し：ドリブル中にスティックを素早く逆へ倒す
      if (mag > 0.6 && !p.hands) {
        const cx = jx / mag, cz = jz / mag, f = this.flick;
        const live = f && this.time - f.t < 0.25;
        const dot = live ? cx * f.x + cz * f.z : 1;
        if (live && f.hold > 0.15 && dot < -0.35 && p.cutCool <= 0 && p.speed > 1.2) {
          this.cut(p, cx, cz);
          this.flick = { x: cx, z: cz, t: this.time, hold: 0 };
        } else if (live && dot > 0.7) {
          f.hold += dt; f.t = this.time;
          const k = Math.min(1, dt * 4), nx = f.x + (cx - f.x) * k, nz = f.z + (cz - f.z) * k, nm = hyp(nx, nz) || 1;
          f.x = nx / nm; f.z = nz / nm;
        } else this.flick = { x: cx, z: cz, t: this.time, hold: 0 };
      }
      if (B.b1.pressed) this.doPass(p, 'ground', dirx, dirz, mag > 0.25);
      else if (B.b3.pressed) this.doPass(p, 'through', dirx, dirz, mag > 0.25);
      else if (B.b4.pressed && this.loopZone(p)) this.loopShot(p, mag > 0.25 ? jz : null);
      else if (B.b4.pressed) this.doPass(p, 'lob', dirx, dirz, mag > 0.25);
      else if (B.b2.released && this.shotCharging) {
        this.shotCharging = false;
        const power = clamp(B.b2.held / 0.85, 0.15, 1);
        this.shoot(p, power, mag > 0.25 ? jz : null);
      }
      if (B.b2.pressed) this.shotCharging = true;
      return;
    }
    this.shotCharging = false; this.flick = null;
    const ourBall = b.owner && b.owner.team === p.team;
    const incoming = this.pass && this.pass.to === p && !b.owner;
    if (incoming || (ourBall === false && !b.owner && hyp(b.x - p.x, b.z - p.z) < 4)) {
      // ダイレクトプレーの予約
      if (B.b1.pressed) p.queued = { k: 'ground', t: this.time };
      if (B.b2.pressed) p.queued = { k: 'shot', t: this.time };
      if (B.b3.pressed) p.queued = { k: 'through', t: this.time };
      if (B.b4.pressed) p.queued = { k: 'lob', t: this.time };
      if (incoming) {
        // パスを受ける選手は自動でボールを迎えに行く。
        // パスを出したときのスティックが倒れたままだと逆へ走ってしまうので、一度スティックを離すまでは操作を受け付けない
        if (mag < 0.2) this.recvLock = false;
        if (this.recvLock || mag < 0.2) { const ic = this.intercept(p); this.steer(p, ic.x, ic.z, true); }
        return;
      }
    }
    if (!ourBall) {
      if (B.b1.pressed) this.manualSwitch();
      else if (B.b2.pressed) this.startSlide(p);
      else if (B.b4.pressed) this.standTackle(p);
    } else if (B.b1.pressed && b.owner && b.owner !== p && !b.owner.hands) {
      // パス要求：持っている味方がこちらへ出す
      const o = b.owner;
      if (!o.team.human || o !== this.active) { this.execPass(o, p, 'ground'); }
    }
  }

  manualSwitch() {
    const t = this.teams[0];
    const b = this.ball;
    let best = null, bd = 1e9;
    for (const q of t.players) {
      if (q.isGK || q === this.active) continue;
      const ic = this.intercept(q);
      const d = ic.t + hyp(q.x - b.x, q.z - b.z) * 0.02 + ((q.x - b.x) * t.dir > 0 ? 0.4 : 0);
      if (d < bd) { bd = d; best = q; }
    }
    if (best) { this.active = best; this.switchCool = 0.6; this.ev('active', { p: best }); }
  }

  autoSwitch(inp) {
    const b = this.ball, a = this.active, t = a.team;
    if (b.owner && b.owner.team === t) return;
    if (this.pass && this.pass.from.team === t) return;
    if (this.switchCool > 0) return;
    const da = hyp(a.x - b.x, a.z - b.z);
    if (da < 12) return;
    let best = null, bd = 1e9;
    for (const q of t.players) {
      if (q.isGK) continue;
      const d = hyp(q.x - b.x, q.z - b.z);
      if (d < bd) { bd = d; best = q; }
    }
    if (best && best !== a && bd < da * 0.55 && (hyp(inp.x, inp.y) < 0.2 || da > 25)) this.setActive(best);
  }

  // ---------------- AI ----------------
  steer(p, tx, tz, sprint, slow = 1) {
    const dx = tx - p.x, dz = tz - p.z, d = hyp(dx, dz);
    const max = this.maxSpeed(p, sprint) * slow;
    if (d < 0.35) { p.wx = 0; p.wz = 0; p.sprint = false; return; }
    const v = Math.min(max, d * 1.8);
    p.wx = dx / d * v; p.wz = dz / d * v; p.sprint = sprint && v > max * 0.75;
  }

  think(p, dt) {
    if (p.busy > 0 || p.slideT > 0) { if (p.slideT <= 0) { p.wx = p.wz = 0; } return; }
    const b = this.ball, own = b.owner;
    if (p.isGK) return this.gkThink(p, dt);
    if (own === p) return this.onBall(p, dt);
    const t = p.team;
    if (this.pass && this.pass.to === p && !own && this.pass.from.team === t) {
      const ic = this.intercept(p); return this.steer(p, ic.x, ic.z, true);
    }
    if (own && own.team === t) return this.support(p, dt);
    if (own && own.team !== t) return this.defend(p, dt);
    return this.loose(p, dt);
  }

  chasers(t) {
    // チーム内でボールに最速で届く選手（人間操作中の選手は除く）
    if (this._chaseStamp === this.time) return this._chase[t.side];
    this._chaseStamp = this.time; this._chase = [];
    for (const tm of this.teams) {
      let best = null, bt = 1e9, second = null, st2 = 1e9;
      for (const q of tm.players) {
        if (q.isGK && !this.inOwnBox(q, this.pred[5].x, this.pred[5].z)) continue;
        const ic = this.intercept(q);
        q._ic = ic;
        if (ic.t < bt) { second = best; st2 = bt; best = q; bt = ic.t; } else if (ic.t < st2) { second = q; st2 = ic.t; }
      }
      this._chase[tm.side] = { best, second, bt };
    }
    return this._chase[t.side];
  }

  loose(p, dt) {
    const t = p.team, c = this.chasers(t);
    const humanActive = t.human ? this.active : null;
    let chase = c.best === p;
    if (humanActive && c.best === humanActive) chase = false;
    if (humanActive && c.best !== humanActive && c.best === p && humanActive._ic && humanActive._ic.t < p._ic.t * 1.3) chase = false;
    if (chase) return this.steer(p, p._ic.x, p._ic.z, true);
    const att = this.ball.lastTeam === t;
    const sp = this.slotPos(p, att);
    this.steer(p, sp.x, sp.z, false);
  }

  support(p, dt) {
    const t = p.team, b = this.ball, carrier = b.owner;
    let { x, z } = this.slotPos(p, true);
    const line = this.offsideLine(t);
    const role = FORMATIONS[t.formation][p.slot][0];
    p.runT -= dt;
    const cu = carrier.x * t.dir;
    const tac = t.tactic;
    const mfRun = tac === 'attack' ? 0.6 : tac === 'defend' ? 0 : 0.3;
    const runRate = tac === 'attack' ? 0.9 : tac === 'defend' ? 0.25 : 0.5;
    if ((role === 'FW' || (role === 'MF' && rnd() < mfRun)) && p.runT < -2 && cu > -15 && rnd() < dt * runRate) p.runT = 2.6;
    let u = x * t.dir;
    if (p.runT > 0) {
      u = Math.min(line + 7, F.HL - 6);
      if (Math.abs(z) > F.HW - 6) z *= 0.8;
    } else {
      u = Math.min(u, line - 0.6);
    }
    // ボール保持者の近くでパスコースを作る
    const d = hyp(carrier.x - p.x, carrier.z - p.z);
    if (role !== 'DF' && d > 14 && d < 22 && rnd() < 0.5) {
      u = lerp(u, cu + 4, 0.3);
    }
    x = u * t.dir;
    this.steer(p, x, z, p.runT > 0 || hyp(x - p.x, z - p.z) > 8);
  }

  defend(p, dt) {
    const t = p.team, b = this.ball, c = b.owner;
    const gx = this.ownGoalX(t);
    // プレス役を決める
    let presser = false;
    const others = t.players.filter(q => !q.isGK && q !== (t.human ? this.active : null))
      .sort((a, b2) => hyp(a.x - c.x, a.z - c.z) - hyp(b2.x - c.x, b2.z - c.z));
    const dC = hyp(p.x - c.x, p.z - c.z);
    if (t.human) {
      const lvl = this.o.difficulty;
      const ourHalf = (c.x * t.dir) < 0;
      const auto = t.tactic === 'press' || lvl === 'easy' ? true : lvl === 'normal' ? (ourHalf || dC < 7) : (dC < 5 && ourHalf);
      if (others[0] === p && (this.humanPress || auto)) presser = true;
      else if (others[1] === p && (this.humanPress || t.tactic === 'press') && dC < 15) presser = true;
    } else {
      const deep = (c.x * t.dir) < -F.HL * 0.35;
      const pressy = t.tactic === 'press' || (t.tactic === 'normal' && t.style === 'press');
      if (others[0] === p) presser = true;
      else if (others[1] === p && (pressy || deep) && dC < (t.tactic === 'press' ? 20 : 16)) presser = true;
    }
    if (presser && !c.hands) {
      const gd = hyp(gx - c.x, -c.z) || 1;
      const off = dC > 3 ? 1.2 : 0.6;
      const tx = c.x + (gx - c.x) / gd * off, tz = c.z + (0 - c.z) / gd * off;
      this.steer(p, tx + c.vx * 0.25, tz + c.vz * 0.25, dC > 2.5);
      const aggr = t.human ? 0.8 : this.diff.aggr;
      if (dC < 1.7 && rnd() < dt * 1.3 * aggr * (0.5 + p.stat('tkl'))) {
        if (dC > 1.2 && rnd() < 0.18) this.startSlide(p); else this.standTackle(p);
      }
      return;
    }
    let { x, z } = this.slotPos(p, false);
    // マーク：近くの相手を、ゴール側から見る
    let mk = null, md = 11;
    for (const q of t.opp.players) {
      if (q === c || q.isGK) continue;
      const d = hyp(q.x - x, q.z - z);
      if (d < md) { md = d; mk = q; }
    }
    if (mk) {
      const gd = hyp(gx - mk.x, -mk.z) || 1;
      const mx = mk.x + (gx - mk.x) / gd * 1.8, mz = mk.z - mk.z / gd * 1.8;
      const w = (mk.x - gx) * t.dir < 35 ? 0.65 : 0.35;
      x = lerp(x, mx, w); z = lerp(z, mz, w);
    }
    this.steer(p, x, z, hyp(x - p.x, z - p.z) > 6);
  }

  onBall(p, dt) {
    const t = p.team, d = t.dir, gx = d * F.HL;
    const opp = t.opp.players;
    let near = null, nd = 99;
    for (const q of opp) { const dd = hyp(q.x - p.x, q.z - p.z); if (dd < nd) { nd = dd; near = q; } }
    p.decT -= dt;
    if (p.decT <= 0 || (nd < 1.4 && p.decT > 0.2 && rnd() < dt * 3)) {
      if (this.decide(p, nd)) return;
    }
    // 目の前に相手が来たら、ときどき切り返してかわす
    if (near && !near.isGK && nd < 2.4 && (near.x - p.x) * d > 0.3 && p.cutCool <= 0 && p.speed > 2 && rnd() < dt * 0.35 * (0.4 + p.stat('dri'))) {
      const side = Math.sign(p.z - near.z) || (rnd() < 0.5 ? -1 : 1);
      const nx = -d * 0.45, nz = side, nm = hyp(nx, nz);
      this.cut(p, nx / nm, nz / nm);
      return;
    }
    // ドリブル：ゴール方向へ、相手を避けつつ
    const dGoal = hyp(gx - p.x, p.z);
    let hx = d, hz = 0;
    if (dGoal < 30) { hx = (gx - p.x) / dGoal; hz = -p.z / dGoal; }
    else hz = -p.z / F.HW * 0.35 + p.dribDir;
    for (const q of opp) {
      const dx = p.x - q.x, dz = p.z - q.z, dd = hyp(dx, dz);
      if (dd < 6 && dd > 0.01) {
        const ahead = (q.x - p.x) * d > -1;
        const w = (ahead ? 2.2 : 0.8) / (dd * dd);
        hz += dz / dd * w * 1.6; hx += dx / dd * w * 0.5;
      }
    }
    if (Math.abs(p.z) > F.HW - 3) hz -= Math.sign(p.z) * 0.8;
    if (p.x * d > F.HL - 3) hx -= d * 0.8;
    const m = hyp(hx, hz) || 1;
    const sp = this.maxSpeed(p, nd > 4);
    p.wx = hx / m * sp; p.wz = hz / m * sp; p.sprint = nd > 4;
  }

  laneBlock(t, x0, z0, x1, z1) {
    let worst = 0;
    const dx = x1 - x0, dz = z1 - z0, L = hyp(dx, dz) || 1;
    for (const q of t.opp.players) {
      const s = clamp(((q.x - x0) * dx + (q.z - z0) * dz) / (L * L), 0, 1);
      if (s * L < 0.4) continue;
      const px = x0 + dx * s, pz = z0 + dz * s;
      const dd = hyp(q.x - px, q.z - pz);
      const tol = 1.6 + s * L * 0.12;
      if (dd < tol) worst = Math.max(worst, 1 - dd / tol);
    }
    return worst;
  }

  decide(p, pressure) {
    const t = p.team, d = t.dir, gx = d * F.HL, b = this.ball;
    const dGoal = hyp(gx - p.x, p.z);
    const opts = [];
    const err = t.err;
    if (dGoal < 30 && Math.abs(p.z) < 26) {
      const block = this.laneBlock(t, p.x, p.z, gx, 0);
      let s = 0.3 + (1 - dGoal / 32) * 2.0 + (dGoal < 16 ? 0.7 : 0) - block * 0.4 - Math.abs(p.z) / 50;
      if (dGoal > 24) s -= 0.25;
      opts.push({ k: 'shoot', s });
    }
    const line = this.offsideLine(t);
    for (const q of t.players) {
      if (q === p) continue;
      const dx = q.x - p.x, dz = q.z - p.z, dist = hyp(dx, dz);
      if (dist < 4 || dist > 55) continue;
      const prog = (q.x - p.x) * d;
      let open = 12;
      for (const o of t.opp.players) open = Math.min(open, hyp(o.x - q.x, o.z - q.z));
      const offs = q.x * d > line + 0.2 && q.x * d > 0 && q.x * d > b.x * d;
      if (offs) continue;
      const block = this.laneBlock(t, p.x, p.z, q.x, q.z);
      const back = q.isGK ? -0.6 : 0;
      const qGoal = hyp(gx - q.x, q.z);
      let s = 0.2 + prog / 40 + Math.min(open, 8) / 16 - block * 1.1 + back - (dist > 35 ? 0.3 : 0) + (dGoal - qGoal) / 22;
      if (dGoal < 35 && prog < 0) s -= 0.35;
      if (t.style === 'possession') s += 0.12 - (dist > 30 ? 0.2 : 0);
      if (pressure < 2) s += 0.2;
      opts.push({ k: 'ground', q, s });
      if (dist > 18) opts.push({ k: 'lob', q, s: s + block * 0.8 - 0.25 + (t.style === 'counter' ? 0.1 : 0) });
      if (q.runT > 0 && prog > 2) {
        let s2 = 0.55 + (q.x * d - line > -3 ? 0.3 : 0) + (t.style === 'counter' ? 0.2 : 0) - this.laneBlock(t, p.x, p.z, q.x + d * 8, q.z) * 0.8;
        opts.push({ k: 'through', q, s: s2 });
      }
    }
    // ドリブル
    let space = 15;
    for (const o of t.opp.players) {
      const ox = (o.x - p.x) * d, oz = Math.abs(o.z - p.z);
      if (ox > -0.5 && ox < 15 && oz < ox * 0.7 + 2) space = Math.min(space, hyp(ox, oz));
    }
    let ds = 0.2 + space / 15 * 0.75 - (pressure < 1.6 ? 0.35 : 0) + (p.stat('dri') - 0.7) + (dGoal < 38 ? 0.25 : 0);
    if (t.style === 'possession') ds -= 0.1;
    opts.push({ k: 'dribble', s: ds });
    let best = null, bs = -1e9;
    for (const o of opts) { const s = o.s + rnd() * 0.3 * err; if (s > bs) { bs = s; best = o; } }
    if (best.k === 'shoot') {
      // GKが前に出ていればループシュートも選ぶ
      const gk = this.gk(t.opp), out = gk ? (gk.x - gx) * -d : 0;
      if (out > 4.5 && dGoal > 9 && dGoal < 26 && rnd() < 0.3 + p.stat('sht') * 0.3) { this.loopShot(p, null); return true; }
      this.shoot(p, clamp(0.55 + rnd() * 0.35 + (dGoal > 20 ? 0.1 : 0), 0.4, 0.95), null); return true;
    }
    if (best.k === 'dribble') {
      p.decT = 0.35 + rnd() * 0.55; p.dribDir = (rnd() - 0.5) * 0.6; return false;
    }
    this.execPass(p, best.q, best.k);
    return true;
  }

  gkThink(p, dt) {
    const t = p.team, b = this.ball, gx = this.ownGoalX(t), d = t.dir;
    if (p.diveT > 0) return;
    if (p.hands) {
      p.wx = p.wz = 0; p.holdT += dt;
      if (p.holdT > 1.4 + rnd() * 0.02) this.gkDistribute(p);
      return;
    }
    if (b.owner === p) {
      p.wx = p.wz = 0; p.holdT += dt;
      if (p.holdT > 0.6) this.gkDistribute(p);
      return;
    }
    // シュートへの反応
    const k = b.kick;
    if (!b.owner && k && k.team !== t && (k.type === 'shot' || k.type === 'header') && b.vx * -d > 4) {
      // 直接FKは壁でボールが見えにくく、反応が遅れる
      const react = (t.human ? 0.17 : this.diff.react * (1.25 - p.stat('gk'))) + (k.set === 'freekick' ? 0.45 : 0);
      if (this.time - k.t > react) {
        const tt = (p.x - b.x) / b.vx;
        if (k.loop && tt > 0 && tt < 3) {
          // 頭上を越えるボールは、後ろへ下がりながら追う
          const yc = b.y + b.vy * tt - 0.5 * G * tt * tt;
          if (yc > 2.5) {
            const tl = (gx - b.x) / b.vx;
            const zl = b.z + b.vz * Math.max(0, tl);
            this.steer(p, gx + d * 0.4, clamp(zl, -F.goalHW, F.goalHW), false, 0.6);
            return;
          }
        }
        if (tt > 0 && tt < 2) {
          const zc = b.z + b.vz * tt, yc = b.y + b.vy * tt - 0.5 * G * tt * tt;
          const dz = zc - p.z;
          if ((Math.abs(dz) > 1.1 || yc > 2.0) && Math.abs(zc) < F.goalHW + 1.2) {
            const reach = 2.5 + p.stat('gk') * 2.6;
            const v = clamp(Math.abs(dz) / Math.max(tt, 0.25), 2, reach);
            p.diveT = 0.9; p.busy = 1.4; p.pose = dz * d > 0 ? 8 : 3; p.poseT = 0;
            // ダイブの向き：GKはゴールに背を向けている（攻撃方向を向く）
            p.face = d > 0 ? 0 : Math.PI;
            p.pose = (dz * (d > 0 ? 1 : -1)) > 0 ? 8 : 3;
            p.vx = 0; p.vz = Math.sign(dz) * v; p.wx = 0; p.wz = p.vz;
            return;
          }
          this.steer(p, p.x, clamp(zc, -F.goalHW, F.goalHW), true);
          return;
        }
      }
    }
    // こぼれ球の処理
    if (!b.owner) {
      const ic = this.intercept(p);
      const inBox = this.inOwnBox(p, ic.x, ic.z);
      const c = this.chasers(t.opp);
      const oppT = c.best ? c.best._ic.t : 9;
      if (inBox && ic.t < oppT - 0.1 && ic.t < 2.5) return this.steer(p, ic.x, ic.z, true);
    }
    // 1対1では前に出る
    if (b.owner && b.owner.team !== t) {
      const c = b.owner, dd = hyp(c.x - gx, c.z);
      if (dd < 14 && this.inOwnBox(p, c.x, c.z)) {
        const tx = lerp(gx, c.x, 0.55), tz = c.z * 0.55;
        return this.steer(p, tx, tz, true);
      }
      if (dd < 2.2 && hyp(c.x - p.x, c.z - p.z) < 1.6 && rnd() < dt * 2) { this.standTackle(p); return; }
    }
    const dx = b.x - gx, dz = b.z, dd = hyp(dx, dz) || 1;
    const out = clamp(dd * 0.09, 0.6, 4);
    const tx = gx + dx / dd * out, tz = clamp(dz / dd * out * 1.6, -F.goalHW + 0.4, F.goalHW - 0.4);
    this.steer(p, tx, tz, hyp(tx - p.x, tz - p.z) > 3, 0.8);
    if (hyp(p.vx, p.vz) < 0.5) p.face = Math.atan2(b.z - p.z, b.x - p.x);
  }

  gkDistribute(p) {
    const t = p.team, d = t.dir;
    let best = null, bs = -1e9;
    for (const q of t.players) {
      if (q === p) continue;
      const dist = hyp(q.x - p.x, q.z - p.z);
      let open = 12;
      for (const o of t.opp.players) open = Math.min(open, hyp(o.x - q.x, o.z - q.z));
      const s = open / 8 - Math.abs(dist - 22) / 30 + rnd() * 0.4 - this.laneBlock(t, p.x, p.z, q.x, q.z);
      if (s > bs) { bs = s; best = q; }
    }
    const dist = best ? hyp(best.x - p.x, best.z - p.z) : 0;
    if (p.hands) this.ball.y = 1.0;
    p.hands = false;
    if (best && dist < 32 && bs > 0.3) this.execPass(p, best, 'throw');
    else {
      const fw = t.players.filter(q => !q.isGK).sort((a, b) => b.x * d - a.x * d).slice(0, 4);
      this.execPass(p, pick(fw), 'punt');
    }
  }

  celebrateThink(p, dt) {
    const sc = this.scorer;
    if (!sc) { p.wx = p.wz = 0; return; }
    if (p === sc) {
      if (hyp(p.tx - p.x, p.tz - p.z) > 1.5) this.steer(p, p.tx, p.tz, true);
      else { p.wx = p.wz = 0; if (p.pose !== 5) { p.pose = 5; p.poseT = 0; } }
      if (p.pose === 0 && this.stateT > 0.3) { p.pose = 5; p.poseT = 0; }
    } else if (p.team === sc.team && !p.isGK) {
      this.steer(p, sc.x - (sc.x - p.x) * 0.1, sc.z - (sc.z - p.z) * 0.1, true, 0.9);
      if (hyp(sc.x - p.x, sc.z - p.z) < 3 && p.pose !== 5) { p.pose = 5; p.poseT = 0; }
    } else { p.wx *= 0.9; p.wz *= 0.9; }
  }

  // ---------------- キック ----------------
  kick(p, vx, vy, vz, spin, type, target) {
    const b = this.ball;
    if (b.owner && b.owner !== p) return;
    b.owner = null; p.hands = false;
    b.vx = vx; b.vy = vy; b.vz = vz; b.spin = spin;
    b.last = p; b.lastTeam = p.team;
    p.cool = 0.32;
    p.pose = type === 'throwin' ? 6 : type === 'header' ? 7 : 1; p.poseT = 0;
    const exempt = this.fromSet === 'throwin' || this.fromSet === 'corner' || this.fromSet === 'goalkick';
    b.kick = { team: p.team, type, by: p, t: this.time, set: this.fromSet };
    if (exempt) { this.offSet = new Set(); this.offTeam = p.team; } else this.computeOffside(p);
    this.fromSet = null;
    if (type !== 'shot' && type !== 'header' && type !== 'clear' && target) {
      this.pass = { from: p, to: target, t: this.time }; p.team.stats.passes++;
      if (p.team.human && target !== this.active) { this.setActive(target); this.recvLock = true; }
    } else this.pass = null;
    for (const q of p.team.players) q.queued = q === target ? q.queued : null;
    this.ev('kick', { power: clamp(hyp(vx, vy, vz) / 30, 0.1, 1), p, type });
    if (this.state === 'set') this.goTo('play');
  }

  computeOffside(p) {
    const t = p.team, d = t.dir;
    const line = this.offsideLine(t);
    const bu = this.ball.x * d;
    const s = new Set();
    for (const q of t.players) {
      if (q === p) continue;
      const u = q.x * d;
      if (u > 0.3 && u > line + 0.3 && u > bu + 0.3) s.add(q);
    }
    this.offSet = s; this.offTeam = t;
  }

  passErr(p) {
    return (1.08 - p.stat('pas')) * 0.17 * p.team.err * (1.35 - 0.35 * p.stamina);
  }

  findTarget(p, dx, dz, kind, strict) {
    let best = null, bs = -1e9;
    const b = this.ball;
    for (const q of p.team.players) {
      if (q === p) continue;
      const rx = q.x - b.x, rz = q.z - b.z, d = hyp(rx, rz);
      if (d < 2.5) continue;
      const cosA = (rx * dx + rz * dz) / d;
      if (cosA < (strict === 'wide' ? 0.2 : strict ? 0.6 : -0.2)) continue;
      let s = cosA * 3 - d / (kind === 'lob' ? 60 : 28) - this.laneBlock(p.team, b.x, b.z, q.x, q.z) * (kind === 'lob' ? 0.2 : 1.2);
      if (kind === 'lob' && d < 12) s -= 1;
      if (q.isGK) s -= 1.5;
      if (s > bs) { bs = s; best = q; }
    }
    return best;
  }

  doPass(p, kind, dx, dz, hasDir) {
    // スティックの向きに近い味方 → いなければ少し広い範囲から探す。誰もいない方向のときだけ空いた所へ蹴る
    const q = this.findTarget(p, dx, dz, kind, true) || this.findTarget(p, dx, dz, kind, hasDir ? 'wide' : false);
    if (q) return this.execPass(p, q, kind);
    if (!hasDir) {
      const near = p.team.players.filter(o => o !== p && !o.isGK).sort((a, c) => hyp(a.x - p.x, a.z - p.z) - hyp(c.x - p.x, c.z - p.z))[0];
      if (near) return this.execPass(p, near, kind);
    }
    // 受け手がいなければその方向へ蹴り出す
    const err = this.passErr(p) * gauss();
    const a = Math.atan2(dz, dx) + err;
    if (kind === 'lob') this.kick(p, Math.cos(a) * 17, 9, Math.sin(a) * 17, 0, 'lob', null);
    else this.kick(p, Math.cos(a) * 15, 0, Math.sin(a) * 15, 0, 'pass', null);
  }

  execPass(p, q, kind) {
    const b = this.ball, t = p.team;
    if (!q) {
      const a = t.dir > 0 ? 0 : Math.PI;
      return this.kick(p, Math.cos(a) * 14, kind === 'throwin' ? 3 : 0, Math.sin(a) * 14, 0, kind === 'throwin' ? 'throwin' : 'pass', null);
    }
    const err = this.passErr(p) * gauss();
    let tx = q.x, tz = q.z;
    if (kind === 'through') {
      let lx = t.dir * 0.85 + q.vx / 9, lz = q.vz / 9;
      const lm = hyp(lx, lz) || 1; lx /= lm; lz /= lm;
      const lead = 7 + rnd() * 3;
      tx = clamp(q.x + lx * lead, -F.HL + 2, F.HL - 2); tz = clamp(q.z + lz * lead, -F.HW + 1.5, F.HW - 1.5);
      q.runT = Math.max(q.runT, 2.5);
    } else {
      const dd = hyp(q.x - b.x, q.z - b.z);
      const tt = dd / (kind === 'lob' || kind === 'punt' ? 18 : 15);
      tx += q.vx * tt * 0.85; tz += q.vz * tt * 0.85;
    }
    const dx = tx - b.x, dz = tz - b.z, d = hyp(dx, dz) || 1;
    const a = Math.atan2(dz, dx) + err;
    const lenErr = 1 + gauss() * err * 0.6;
    if (kind === 'ground' || kind === 'through' || kind === 'throw') {
      const vEnd = kind === 'through' ? 5 : 8.5;
      let v = Math.sqrt(vEnd * vEnd + 2 * (this.roll + 0.6) * d * lenErr);
      v = clamp(v, 6, 27);
      if (kind === 'throw') {
        // GKのスロー：少し浮かせる
        this.kick(p, Math.cos(a) * v * 0.92, 2.2, Math.sin(a) * v * 0.92, 0, 'pass', q);
      } else this.kick(p, Math.cos(a) * v, 0, Math.sin(a) * v, 0, kind === 'through' ? 'through' : 'pass', q);
    } else {
      // 浮き球：飛行時間から初速を逆算
      const y0 = b.y;
      const dist = d * (kind === 'punt' ? 1 : 0.92) * lenErr;
      const T = kind === 'throwin' ? clamp(0.5 + dist / 22, 0.6, 1.4) : clamp(0.85 + dist / 26, 1.0, kind === 'punt' ? 3.2 : 2.4);
      const vh = dist / T * 1.07;
      const vy = (0.5 * G * T * T - (y0 - BR)) / T;
      this.kick(p, Math.cos(a) * vh, vy, Math.sin(a) * vh, 0, kind === 'throwin' ? 'throwin' : 'lob', q);
    }
  }

  shoot(p, power, aimZ) {
    const t = p.team, b = this.ball, gx = t.dir * F.HL;
    const gk = this.gk(t.opp);
    let tz;
    if (aimZ !== null && aimZ !== undefined && Math.abs(aimZ) > 0.2) tz = clamp(aimZ, -1, 1) * (F.goalHW - (this.fromSet === 'freekick' ? 0.3 : 0.45));
    else {
      const side = gk ? (gk.z > b.z * 0.2 ? -1 : 1) : (rnd() < 0.5 ? -1 : 1);
      tz = side * (F.goalHW - 0.35 - rnd() * 1.1);
    }
    const dist = hyp(gx - b.x, tz - b.z);
    const sht = p.stat('sht');
    let speed = (15 + power * 16) * (0.82 + 0.18 * sht);
    const fk = this.fromSet === 'freekick';
    const fat = 1.3 - 0.3 * p.stamina;
    // 止まったボールを蹴るPK・FKはぶれを小さく
    const pen = this.fromSet === 'penalty' ? 0.6 : this.fromSet === 'freekick' ? 0.6 : 1;
    const spread = (0.35 + dist * 0.05) * (1.25 - sht) * (0.55 + power * 0.7) * t.err * fat * pen;
    tz += gauss() * spread * 2.4;
    let h = 0.35 + power * 1.25 + (power > 0.85 ? (power - 0.85) * 7 : 0) + gauss() * spread * 0.5;
    if (b.y > 0.5) h += 0.3;
    if (fk) {
      // 直接FK：強さでゴールに届く高さが決まる（弱いと低く、強すぎるとバーの上）。
      // 壁（9.15m先）を越える弧になるまで球速を落とす。弱いキックは越えきれずに壁に当たる
      h = 0.45 + power * 2.3 + gauss() * spread * 0.35;
      const dw = Math.min(F.circle + 0.3, dist * 0.6);
      for (let k = 0; k < 5; k++) {
        const tt = dist / (speed * 0.93), tw = dw / (speed * 0.93);
        const vy = (h - b.y + 0.5 * G * tt * tt) / tt;
        if (b.y + vy * tw - 0.5 * G * tw * tw > 2.35) break;
        speed *= 0.95;
      }
    }
    h = Math.max(0.15, h);
    const tt = dist / (speed * 0.93);
    const vy = (h - b.y + 0.5 * G * tt * tt) / tt;
    const dx = gx - b.x, dz = tz - b.z, dd = hyp(dx, dz);
    // FKは狙った側へ少し曲げる
    const spin = fk ? 0 : (rnd() - 0.5) * 0.04;
    t.stats.shots++;
    if (Math.abs(tz) < F.goalHW && h < F.goalH) t.stats.onTarget++;
    this.kick(p, dx / dd * speed, vy, dz / dd * speed, spin, 'shot', null);
    this.comment(pick([`${p.name}、シュート！`, `${p.name}が狙った！`, `打った、${p.name}！`]), true);
  }

  // ---------------- 切り返し ----------------
  cut(p, nx, nz) {
    const b = this.ball;
    const ox = Math.cos(p.face), oz = Math.sin(p.face);
    p.face = Math.atan2(nz, nx);
    const v = 3.4;
    p.vx = nx * v; p.vz = nz * v;
    p.cutT = 0.5; p.cutCool = 1.0;
    b.x = p.x + nx * 0.55; b.z = p.z + nz * 0.55;
    // 近くで向かってきていた相手は逆を取られて一瞬止まる
    let fooled = null;
    for (const q of p.team.opp.players) {
      if (q.isGK || !q.onPitch || q.slideT > 0) continue;
      const dx = q.x - p.x, dz = q.z - p.z, dd = hyp(dx, dz);
      if (dd > 3.6 || dd < 0.01) continue;
      if ((dx * ox + dz * oz) / dd < -0.3) continue;
      const t = clamp(0.32 + (p.stat('dri') - q.stat('tkl')) * 0.8, 0.18, 0.6);
      if (q.busy < t) { q.busy = t; q.vx *= 0.4; q.vz *= 0.4; }
      if (!fooled || dd < hyp(fooled.x - p.x, fooled.z - p.z)) fooled = q;
    }
    this.ev('cut', { p, fooled });
    if (p.team.human || fooled) this.comment(fooled ? `${p.name}、切り返して${fooled.name}をかわした！` : `${p.name}、切り返し`);
  }

  // ループシュートが打てる位置（相手ゴールの正面）
  loopZone(p) {
    const gx = this.goalX(p.team), dGoal = hyp(gx - p.x, p.z);
    return dGoal < 30 && dGoal > 5 && Math.abs(p.z) < 18;
  }

  // ---------------- ループシュート ----------------
  // 前に出たGKの頭上を越え、ゴールライン上でバーの下に落ちる弧を描く
  loopShot(p, aimZ) {
    const t = p.team, b = this.ball, gx = t.dir * F.HL;
    const gk = this.gk(t.opp);
    const sht = p.stat('sht'), fat = 1.3 - 0.3 * p.stamina;
    let tz;
    if (aimZ !== null && aimZ !== undefined && Math.abs(aimZ) > 0.2) tz = clamp(aimZ, -1, 1) * (F.goalHW - 0.9);
    else tz = (gk ? (gk.z > b.z * 0.3 ? -1 : 1) : (rnd() < 0.5 ? -1 : 1)) * (0.6 + rnd() * 1.6);
    const D0 = hyp(gx - b.x, tz - b.z);
    // 浮かせる強さの加減が難しいので、ふつうのシュートよりぶれやすい
    const err = (1.45 - sht) * t.err * fat;
    tz += gauss() * (0.8 + D0 * 0.08) * err;
    const hL = 1.75 + gauss() * (0.7 + D0 * 0.04) * err;
    const dx = gx - b.x, dz = tz - b.z, D = hyp(dx, dz);
    // GKがボールの通り道のどこにいるか
    let g = D * 0.5;
    if (gk) g = clamp(((gk.x - b.x) * dx + (gk.z - b.z) * dz) / D, 0.6, D - 0.4);
    const y0 = b.y, hT = hL - y0, need = 2.95 + gauss() * 0.9 * err - y0;
    const Bmin = G / (2 * 15 * 15), Bmax = G / (2 * 6 * 6);
    let Bq = G / (2 * 11 * 11);   // GKがゴール前にいるときは、ふつうの浮き球（GKに取られやすい）
    if (D - g > 3) {
      // GKは後ろへ下がりながら追うので、その分だけ先まで高さを保つ
      g = Math.min(D - 1.2, g + (D - g) * 0.5 + 0.5);
      const Bneed = (need - hT * g / D) / (g * (D - g));
      Bq = clamp(Math.max(Bneed, Bmin), Bmin, Bmax);
    }
    const hs = Math.sqrt(G / (2 * Bq));
    const A = (hT + Bq * D * D) / D;
    const vy = A * hs, h2 = hs * 1.012;
    t.stats.shots++;
    if (Math.abs(tz) < F.goalHW && hL < F.goalH) t.stats.onTarget++;
    this.kick(p, dx / D * h2, vy, dz / D * h2, 0, 'shot', null);
    this.ball.kick.loop = true;
    this.ev('loop', { p });
    this.comment(pick([`${p.name}、ループシュート！`, `${p.name}、浮かせた！`, `GKの頭上を狙う、${p.name}！`]), true);
  }

  header(p) {
    const t = p.team, b = this.ball, d = t.dir, gx = d * F.HL;
    const dGoal = hyp(gx - b.x, b.z);
    const human = t.human && p === this.active;
    const q = p.queued && this.time - p.queued.t < 0.9 ? p.queued.k : null;
    if ((human && q === 'shot') || (!human && dGoal < 17 && d * b.x > 0) || (human && !q && dGoal < 14)) {
      const gk = this.gk(t.opp);
      const side = gk && gk.z > 0 ? -1 : 1;
      const tz = side * (1 + rnd() * 2) + gauss() * (1.1 - p.stat('sht')) * 2;
      const dx = gx - b.x, dz = tz - b.z, dd = hyp(dx, dz);
      const sp = 11 + p.stat('sht') * 6;
      const tt = dd / sp;
      const vy = (0.4 + rnd() * 1.2 - b.y + 0.5 * G * tt * tt) / tt;
      t.stats.shots++;
      if (Math.abs(tz) < F.goalHW) t.stats.onTarget++;
      this.kick(p, dx / dd * sp, Math.min(vy, 4), dz / dd * sp, 0, 'header', null);
      this.comment(`${p.name}、ヘディング！`, true);
      return;
    }
    if ((b.x - this.ownGoalX(t)) * d < 30) {
      const a = (d > 0 ? 0 : Math.PI) + (rnd() - 0.5) * 1.4;
      this.kick(p, Math.cos(a) * 14, 6, Math.sin(a) * 14, 0, 'clear', null);
      return;
    }
    const mate = this.findTarget(p, Math.cos(p.face), Math.sin(p.face), 'ground', false);
    if (mate) {
      const dx = mate.x - b.x, dz = mate.z - b.z, dd = hyp(dx, dz);
      const sp = clamp(dd * 0.9, 6, 13);
      this.kick(p, dx / dd * sp, 2.5, dz / dd * sp, 0, 'pass', mate);
    } else this.kick(p, Math.cos(p.face) * 10, 3, Math.sin(p.face) * 10, 0, 'clear', null);
  }

  // ---------------- タックル ----------------
  startSlide(p) {
    if (p.busy > 0 || p.slideT > 0) return;
    const b = this.ball;
    const a = Math.atan2(b.z - p.z, b.x - p.x);
    const da = angN(a - p.face);
    if (hyp(b.x - p.x, b.z - p.z) < 6 && Math.abs(da) < 1.2) p.face += da * 0.7;
    p.slideT = 0.62; p.slideHit = false; p.busy = 1.05; p.pose = 2; p.poseT = 0;
    const v = 8.6;
    p.vx = Math.cos(p.face) * v; p.vz = Math.sin(p.face) * v;
    p.wx = p.vx; p.wz = p.vz;
  }

  standTackle(p) {
    if (p.busy > 0) return;
    const b = this.ball, c = b.owner;
    p.pose = 9; p.poseT = 0; p.busy = 0.45;
    p.face = Math.atan2(b.z - p.z, b.x - p.x);
    p.vx = Math.cos(p.face) * 3; p.vz = Math.sin(p.face) * 3;
    if (!c || c.team === p.team || c.hands) { p.busy = 0.35; return; }
    const d = hyp(b.x - p.x, b.z - p.z);
    if (d > 1.7) { p.busy = 0.6; return; }
    const behind = Math.cos(c.face) * (p.x - c.x) + Math.sin(c.face) * (p.z - c.z) < -0.3;
    const prob = 0.42 + (p.stat('tkl') - c.stat('dri')) * 1.1 - (behind ? 0.12 : 0) - (d > 1.2 ? 0.12 : 0);
    if (rnd() < prob) {
      b.owner = null;
      const a = Math.atan2(b.z - p.z, b.x - p.x) + (rnd() - 0.5) * 1.2;
      const v = 3 + rnd() * 4;
      b.vx = Math.cos(a) * v; b.vz = Math.sin(a) * v; b.vy = 0;
      b.last = p; b.lastTeam = p.team; b.kick = { team: p.team, type: 'tackle', by: p, t: this.time };
      this.pass = null;
      c.busy = 0.35; c.cool = 0.45;
      if (rnd() < 0.45) { b.owner = p; p.cool = 0; this.onGain(p); }
      if (p.team !== c.team && p.team !== this.offTeam) this.offSet = null;
      this.comment(pick([`${p.name}がボールを奪った！`, `${p.name}、見事なタックル`, `${c.name}からボールを奪う`]));
      this.ev('tackle', { p });
    } else {
      p.busy = 0.7;
      if (rnd() < (behind ? 0.32 : 0.07)) this.foul(p, c, behind ? 0.35 : 0.1);
    }
  }

  slideUpdate(p, dt) {
    p.slideT -= dt;
    const b = this.ball;
    if (p.slideT > 0.08) {
      const fx = p.x + Math.cos(p.face) * 0.85, fz = p.z + Math.sin(p.face) * 0.85;
      if (!p.slideHit && b.y < 0.6 && hyp(b.x - fx, b.z - fz) < 0.9 && !(b.owner && b.owner.hands) && (!b.owner || b.owner.team !== p.team)) {
        const c = b.owner;
        b.owner = null; this.pass = null;
        const a = p.face + (rnd() - 0.5) * 0.8;
        b.vx = Math.cos(a) * 8; b.vz = Math.sin(a) * 8; b.vy = 0.5;
        b.last = p; b.lastTeam = p.team; b.kick = { team: p.team, type: 'tackle', by: p, t: this.time };
        if (this.offTeam !== p.team) this.offSet = null;
        p.slideHit = true;
        if (c) { c.busy = 0.8; c.pose = 4; c.poseT = 0; c.cool = 0.5; }
        this.comment(`${p.name}、スライディングでカット！`);
        this.ev('tackle', { p });
      }
      if (!p.slideHit && this.state === 'play') {
        for (const q of p.team.opp.players) {
          if (q.busy > 0.5) continue;
          if (hyp(q.x - p.x, q.z - p.z) < 0.95 && (b.owner === q || hyp(b.x - q.x, b.z - q.z) < 2.5)) {
            const behind = Math.cos(q.face) * (p.x - q.x) + Math.sin(q.face) * (p.z - q.z) < -0.2;
            this.foul(p, q, behind ? 0.6 : 0.3);
            break;
          }
        }
      }
    }
    const v = Math.max(0, hyp(p.vx, p.vz) - 9 * dt);
    p.vx = Math.cos(p.face) * v; p.vz = Math.sin(p.face) * v;
    p.wx = p.vx; p.wz = p.vz;
  }

  foul(off, vic, sev) {
    if (this.state !== 'play') return;
    const t = off.team, vt = vic.team;
    t.stats.fouls++;
    vic.pose = 4; vic.poseT = 0; vic.busy = 1.4;
    const b = this.ball;
    if (b.owner === vic) { b.owner = null; }
    this.ev('whistle', { kind: 'short' });
    // 決定機阻止：ゴールまで近く、GK以外に守備者がいない
    const gx = this.ownGoalX(t);
    const dg = hyp(gx - vic.x, vic.z);
    const coverers = t.players.filter(q => !q.isGK && q !== off && (q.x * -t.dir) > (vic.x * -t.dir)).length;
    let card = null;
    if (!off.isGK && dg < 26 && coverers === 0 && b.owner === null && vic === b.last && rnd() < 0.6) card = 'red';
    else if (rnd() < sev) card = 'yellow';
    if (card === 'yellow') { off.yellow++; t.stats.yellow++; if (off.yellow >= 2) card = 'red2'; }
    if (card === 'red' || card === 'red2') { t.stats.red++; if (card === 'red') off.yellow = 2; }
    const inBox = this.inOwnBox(off, vic.x, vic.z);
    const type = inBox ? 'penalty' : 'freekick';
    this.goTo('stop', { type, team: vt, x: clamp(vic.x, -F.HL + 1, F.HL - 1), z: clamp(vic.z, -F.HW + 1, F.HW - 1) });
    this.ev('foul', { off, vic, card, type });
    if (card) {
      this.ev('card', { p: off, color: card === 'yellow' ? 'yellow' : 'red', second: card === 'red2' });
      if (card !== 'yellow') this.sendOff(off);
    }
    const msg = type === 'penalty' ? `ファウル！　PKの判定です！` : `${off.name}のファウル`;
    this.comment(card === 'yellow' ? `${off.name}にイエローカード` : card === 'red' ? `${off.name}、一発退場！` : card === 'red2' ? `${off.name}、2枚目のイエローで退場` : msg, true);
  }

  sendOff(p) {
    p.off = true;
    const t = p.team;
    t.players = t.players.filter(q => q !== p);
    p.onPitch = false;
    if (this.ball.owner === p) this.ball.owner = null;
    if (this.active === p) { this.active = null; this.manualSwitchAny(); }
  }
  manualSwitchAny() {
    const t = this.teams[0];
    const b = this.ball;
    let best = null, bd = 1e9;
    for (const q of t.players) { if (q.isGK) continue; const d = hyp(q.x - b.x, q.z - b.z); if (d < bd) { bd = d; best = q; } }
    this.active = best;
  }

  // ---------------- 物理 ----------------
  movePlayers(dt) {
    for (const t of this.teams) for (const p of t.players) {
      p.cool -= dt; p.busy -= dt; p.poseT += dt; p.diveT -= dt; p.cutT -= dt; p.cutCool -= dt;
      if (p.slideT > 0) this.slideUpdate(p, dt);
      if (p.pose === 2 && p.slideT <= 0 && p.busy <= 0) p.pose = 0;
      if ((p.pose === 1 && p.poseT > 0.35) || (p.pose === 9 && p.poseT > 0.45) || (p.pose === 7 && p.poseT > 0.55) || (p.pose === 6 && p.poseT > 0.5)) p.pose = 0;
      if ((p.pose === 3 || p.pose === 8) && p.busy <= 0) p.pose = 0;
      if (p.pose === 4 && p.busy <= 0) p.pose = 0;
      if (p.pose === 10 && !p.hands) p.pose = 0;
      if (p.hands && p.pose !== 6) p.pose = 10;
      const diving = p.diveT > 0;
      if (diving) {
        p.vz *= (1 - 1.2 * dt);
      } else if (p.slideT <= 0) {
        let wx = p.wx, wz = p.wz;
        if (p.busy > 0 && p.pose !== 9) { wx = 0; wz = 0; }
        const acc = (p.sprint ? 11 : 14) * dt;
        let dx = wx - p.vx, dz = wz - p.vz;
        const dv = hyp(dx, dz);
        if (dv > acc) { dx *= acc / dv; dz *= acc / dv; }
        p.vx += dx; p.vz += dz;
      }
      p.x += p.vx * dt; p.z += p.vz * dt;
      p.x = clamp(p.x, -F.HL - 4, F.HL + 4); p.z = clamp(p.z, -F.HW - 3, F.HW + 3);
      const sp = hyp(p.vx, p.vz);
      if (!diving && p.slideT <= 0 && p.pose !== 4) {
        if (sp > 0.6) {
          const ta = Math.atan2(p.vz, p.vx);
          p.face += angN(ta - p.face) * Math.min(1, dt * 11);
        } else if (this.state === 'play' || this.state === 'set') {
          const b = this.ball;
          const ta = Math.atan2(b.z - p.z, b.x - p.x);
          if (p !== this.taker || this.state !== 'set') p.face += angN(ta - p.face) * Math.min(1, dt * 4);
        }
      }
      p.face = angN(p.face);
      p.phase += sp * dt * 1.75;
      p.speed = sp;
      // スタミナ
      const fat = this.fatigue * (1.25 - p.stat('sta') * 0.5) * TACTIC_FATIGUE[p.team.tactic];
      if (p.sprint && sp > 5) p.stamina -= 0.0042 * fat * dt * 10 / 10;
      else if (sp > 3) p.stamina -= 0.0006 * fat * dt;
      else p.stamina += 0.0035 * dt;
      p.stamina = clamp(p.stamina, 0.2, 1);
    }
    // 選手同士の重なりを解消
    const ps = this.teams[0].players.concat(this.teams[1].players);
    for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) {
      const a = ps[i], c = ps[j];
      const dx = c.x - a.x, dz = c.z - a.z, d = hyp(dx, dz);
      if (d < 0.7 && d > 0.001) {
        const push = (0.7 - d) / 2;
        const ax = dx / d * push, az = dz / d * push;
        const wa = a.diveT > 0 ? 0 : 1, wc = c.diveT > 0 ? 0 : 1;
        a.x -= ax * wa; a.z -= az * wa; c.x += ax * wc; c.z += az * wc;
      }
    }
  }

  stepBall(dt) {
    const b = this.ball;
    const o = b.owner;
    if (o) {
      if (o.hands) {
        b.x = o.x + Math.cos(o.face) * 0.3; b.z = o.z + Math.sin(o.face) * 0.3; b.y = 1.1;
      } else {
        const off = 0.55 + 0.22 * (0.5 + 0.5 * Math.sin(o.phase * 0.5)) * Math.min(1, o.speed / 5);
        const tx = o.x + Math.cos(o.face) * off, tz = o.z + Math.sin(o.face) * off;
        b.x += (tx - b.x) * Math.min(1, dt * 18); b.z += (tz - b.z) * Math.min(1, dt * 18);
        b.y = BR;
      }
      b.vx = o.vx; b.vz = o.vz; b.vy = 0; b.spin = 0;
      return;
    }
    const air = b.y > BR + 0.01 || b.vy > 0.3;
    if (air) {
      b.vy -= G * dt;
      const k = 1 - 0.1 * dt;
      b.vx *= k; b.vz *= k;
      b.vx += -b.vz * b.spin * dt * 6; b.vz += b.vx * b.spin * dt * 6;
      b.spin *= 1 - 0.4 * dt;
    } else {
      b.y = BR; b.vy = 0;
      const sp = hyp(b.vx, b.vz);
      if (sp > 0) { const ns = Math.max(0, sp - (this.roll + sp * 0.06) * dt); b.vx *= ns / sp; b.vz *= ns / sp; }
    }
    b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
    if (b.y < BR) {
      b.y = BR;
      if (b.vy < -1.2) { b.vy = -b.vy * this.bounce; b.vx *= this.bounceKeep; b.vz *= this.bounceKeep; } else b.vy = 0;
    }
    this.goalFrame();
  }

  goalFrame() {
    const b = this.ball;
    for (const s of [-1, 1]) {
      const gx = s * F.HL;
      if (Math.abs(b.x - gx) > 3) continue;
      for (const t of [-1, 1]) {
        const dx = b.x - (gx + s * 0.06), dz = b.z - t * F.goalHW, d = hyp(dx, dz);
        if (d < 0.17 && b.y < F.goalH + 0.06) {
          const nx = dx / d, nz = dz / d, vn = b.vx * nx + b.vz * nz;
          if (vn < 0) {
            b.vx -= 1.75 * vn * nx; b.vz -= 1.75 * vn * nz;
            b.x = gx + s * 0.06 + nx * 0.17; b.z = t * F.goalHW + nz * 0.17;
            if (Math.abs(vn) > 4) { this.ev('post', { bar: false }); this.comment('ポストに当たった！', true); }
          }
        }
      }
      if (Math.abs(b.z) < F.goalHW) {
        const dx = b.x - (gx + s * 0.06), dy = b.y - F.goalH, d = hyp(dx, dy);
        if (d < 0.17) {
          const nx = dx / d, ny = dy / d, vn = b.vx * nx + b.vy * ny;
          if (vn < 0) {
            b.vx -= 1.75 * vn * nx; b.vy -= 1.75 * vn * ny;
            b.x = gx + s * 0.06 + nx * 0.17; b.y = F.goalH + ny * 0.17;
            if (Math.abs(vn) > 4) { this.ev('post', { bar: true }); this.comment('クロスバー直撃！', true); }
          }
        }
      }
      // ネットの内側
      if (s * b.x > F.HL && s * b.x < F.HL + F.goalDepth + 0.5 && Math.abs(b.z) < F.goalHW + 0.2 && b.y < F.goalH + 0.2 && b.inNet === s) {
        const depth = F.goalDepth - (b.y / F.goalH) * F.goalDepth * 0.45 - BR;
        if (s * b.x > F.HL + depth) { b.x = s * (F.HL + depth); b.vx *= -0.12; b.vz *= 0.4; b.vy *= 0.4; if (!b.netHit) { b.netHit = true; this.ev('net', {}); } }
        if (Math.abs(b.z) > F.goalHW - BR) { b.z = Math.sign(b.z) * (F.goalHW - BR); b.vz *= -0.2; }
        if (b.y > F.goalH - BR) { b.y = F.goalH - BR; b.vy = -Math.abs(b.vy) * 0.2; }
      }
    }
  }

  // ---------------- ボールに触る ----------------
  touchCheck(only) {
    const b = this.ball;
    if (b.owner) return;
    let best = null, bd = 9;
    const fresh = b.kick && this.time - b.kick.t < 0.14;
    for (const t of this.teams) for (const p of t.players) {
      if (only && (typeof only === 'function' ? !only(p) : p !== only)) continue;
      if (p.cool > 0) continue;
      if (fresh && t !== b.kick.team) continue;
      if (p.busy > 0 && p.diveT <= 0 && p.pose !== 9) continue;
      const dh = hyp(b.x - p.x, b.z - p.z);
      const gkHands = p.isGK && this.inOwnBox(p) && this.inOwnBox(p, b.x, b.z);
      let reach = 0.75, top = p.wall ? 2.0 : 2.25;
      if (gkHands) {
        reach = p.diveT > 0 ? 1.25 : 1.0; top = 2.6;
        // 頭上を越えたループシュートは、振り向きながらなので届きにくい
        if (b.kick && b.kick.loop && (b.x - p.x) * b.vx > 0) { reach = 0.85; top = 1.9; }
      }
      if (dh < reach && b.y < top) {
        const sc = dh + (b.y > 1 ? 0.2 : 0) + rnd() * 0.15;
        if (sc < bd) { bd = sc; best = p; }
      }
    }
    if (best) this.receive(best);
  }

  receive(p) {
    const b = this.ball, t = p.team;
    const sp = hyp(b.vx, b.vy, b.vz);
    // オフサイド判定
    if (this.offSet && this.offTeam === t && this.offSet.has(p) && b.kick && b.kick.team === t) {
      return this.callOffside(p);
    }
    if (t !== this.offTeam) this.offSet = null;
    const k = b.kick;
    const gkHands = p.isGK && this.inOwnBox(p) && this.inOwnBox(p, b.x, b.z);
    const backPass = k && k.team === t && (k.type === 'pass' || k.type === 'through' || k.type === 'lob');
    if (gkHands && !backPass) {
      const shot = k && k.team !== t && (k.type === 'shot' || k.type === 'header');
      const gkS = p.stat('gk');
      if (shot) {
        // セーブ判定
        const diff = sp - (12 + gkS * 13);
        const dive = p.diveT > 0;
        // PKと、FKで上の隅を狙ったボールはGKが触れても止めきれないことがある
        const pen = k.set === 'penalty' ? 0.3 : k.set === 'freekick' ? 0.08 + (b.y > 1.7 ? 0.17 : 0) : 0;
        const missP = clamp(0.06 + pen + (dive ? 0.12 : 0) + Math.max(0, diff) * 0.025 - gkS * 0.12, 0.02, 0.6 + pen);
        if (rnd() < missP) { p.cool = 0.6; return; }
        if (diff > 0 || (dive && rnd() < 0.55)) {
          // はじく
          const d = t.dir;
          const side = Math.sign(b.z || (rnd() - 0.5));
          if (rnd() < 0.35) { b.vx = -d * (2 + rnd() * 3); b.vz = side * (6 + rnd() * 4); b.vy = 3 + rnd() * 3; }
          else { b.vx = d * (2 + rnd() * 4); b.vz = side * (3 + rnd() * 6); b.vy = 2 + rnd() * 4; }
          b.last = p; b.lastTeam = t; b.kick = { team: t, type: 'save', by: p, t: this.time };
          p.cool = 0.5; this.offSet = null; this.pass = null;
          this.ev('save', { p });
          this.comment(pick([`${p.name}、はじき出した！`, `GK${p.name}のビッグセーブ！`, `止めた！　${p.name}！`]), true);
          return;
        }
        this.ev('save', { p, caught: true });
        this.comment(pick([`${p.name}がしっかりキャッチ`, `GK${p.name}、落ち着いて処理`]), true);
      }
      if (this.pass && this.pass.from.team === t) { t.stats.passOk++; this.prPass(t); }
      b.owner = p; p.hands = true; p.holdT = 0; p.pose = 10; p.poseT = 0;
      b.last = p; b.lastTeam = t; this.pass = null;
      this.onGain(p);
      return;
    }
    if (b.y > 1.05) {
      if (sp < 11 && b.y < 1.7) {
        // 胸トラップ
      } else { this.header(p); return; }
    }
    if (sp > 21 && rnd() < 0.4 + (1 - p.stat('dri')) * 0.4) {
      // トラップミス
      b.vx *= -0.25 + (rnd() - 0.5) * 0.5; b.vz = (rnd() - 0.5) * 8; b.vy = 1.5;
      b.last = p; b.lastTeam = t; b.kick = { team: t, type: 'deflect', by: p, t: this.time };
      p.cool = 0.35; this.pass = null;
      return;
    }
    if (this.pass && this.pass.from.team === t && this.pass.from !== p) { t.stats.passOk++; this.prPass(t); }
    this.pass = null;
    b.owner = p; b.last = p; b.lastTeam = t;
    b.y = BR; b.vy = 0;
    p.decT = 0.12 + rnd() * 0.3;
    this.onGain(p);
    // ダイレクトプレー
    if (t.human && p === this.active && p.queued && this.time - p.queued.t < 0.9) {
      const q = p.queued; p.queued = null;
      const inp = this.o.input;
      const m = hyp(inp.x, inp.y);
      const dx = m > 0.25 ? inp.x / m : t.dir, dz = m > 0.25 ? inp.y / m : 0;
      if (q.k === 'shot') this.shoot(p, 0.7, m > 0.25 ? inp.y : null);
      else if (q.k === 'lob' && this.loopZone(p)) this.loopShot(p, m > 0.25 ? inp.y : null);
      else this.doPass(p, q.k, dx, dz, m > 0.25);
    }
  }

  onGain(p) {
    const t = p.team;
    p.holdT = 0;
    if (this.o.practice === 'pass' && !t.human && this.state === 'play') {
      this.ev('whistle', { kind: 'short' });
      this.goTo('stop', this.prRestart());
      return;
    }
    if (t.human && !p.isGK) this.setActive(p);
    if (this.lastGainTeam !== t) {
      this.lastGainTeam = t;
      if (rnd() < 0.35) this.comment(pick([`${p.name}がボールを持つ`, `${t.data.short}ボール、${p.name}`, `${p.name}が前を向いた`]));
    }
  }

  callOffside(p) {
    const t = p.team;
    t.stats.offsides++;
    this.ev('whistle', { kind: 'short' });
    this.ev('offside', { p });
    this.comment(`${p.name}、オフサイド`, true);
    this.goTo('stop', { type: 'freekick', team: t.opp, x: clamp(p.x, -F.HL + 1, F.HL - 1), z: clamp(p.z, -F.HW + 1, F.HW - 1), indirect: true });
    this.ball.vx *= 0.3; this.ball.vz *= 0.3;
  }

  // ---------------- ルール ----------------
  rules() {
    const b = this.ball;
    if (this.clock >= this.halfEnd && (!b.owner || true)) {
      this.ev('whistle', { kind: this.half === 1 ? 'double' : 'end' });
      if (this.half === 1) { this.goTo('half'); this.ev('half', {}); }
      else if (this.o.knockout && this.teams[0].stats.goals === this.teams[1].stats.goals) this.startShootout();
      else { this.goTo('end'); this.ev('end', {}); }
      return;
    }
    // ゴール判定（ボールが完全にラインを越える）
    for (const s of [-1, 1]) {
      if (s * b.x > F.HL + BR) {
        if (Math.abs(b.z) < F.goalHW - BR * 0.5 && b.y < F.goalH) {
          b.inNet = s; b.netHit = false;
          if (b.owner) b.owner = null;
          const scoring = this.teams.find(t => t.dir === s);
          return this.goal(scoring);
        }
        // ゴールライン外
        if (b.owner) { b.owner = null; }
        const def = this.teams.find(t => t.dir === -s);
        const sz = Math.sign(b.z) || 1;
        if (b.lastTeam === def) {
          this.ev('whistle', { kind: 'short' });
          def.opp.stats.corners++;
          this.comment(pick(['コーナーキックです', `${def.opp.data.short}のコーナーキック`]), true);
          if (b.kick && b.kick.type === 'save') this.ev('ooh', {});
          return this.goTo('stop', { type: 'corner', team: def.opp, x: s * F.HL, z: sz * F.HW });
        }
        if (b.kick && (b.kick.type === 'shot' || b.kick.type === 'header')) { this.ev('ooh', {}); this.comment(pick(['惜しい！　枠の外', 'わずかに外れた！', 'シュートは枠をとらえられず']), true); }
        this.ev('whistle', { kind: 'short' });
        return this.goTo('stop', { type: 'goalkick', team: def, x: s * (F.HL - F.sixD), z: sz * 5 });
      }
    }
    if (Math.abs(b.z) > F.HW + BR) {
      if (b.owner) b.owner = null;
      const team = b.lastTeam ? b.lastTeam.opp : this.teams[0];
      this.ev('whistle', { kind: 'short' });
      return this.goTo('stop', { type: 'throwin', team, x: clamp(b.x, -F.HL + 1, F.HL - 1), z: Math.sign(b.z) * F.HW });
    }
  }

  goal(t) {
    const b = this.ball;
    t.stats.goals++;
    const last = b.last;
    let scorer = last && last.team === t ? last : null;
    const own = !scorer;
    if (!scorer) scorer = t.players.filter(p => !p.isGK).sort((a, c) => hyp(a.x - b.x, a.z - b.z) - hyp(c.x - b.x, c.z - b.z))[0];
    if (!own) scorer.goals++;
    this.scorer = scorer; this.concede = t.opp;
    this.events.push({ min: this.minuteText(), team: t.side, name: own ? `${last ? last.name : ''}(OG)` : scorer.name });
    scorer.tx = clamp(scorer.x * 0.9, -F.HL + 4, F.HL - 4); scorer.tz = Math.sign(scorer.z || 1) * (F.HW - 3);
    this.goalRec = this.rec.total;   // リプレイの起点（ゴールの瞬間のコマ）
    this.goTo('goal');
    this.ev('goal', { team: t, scorer, own, last });
    this.comment(own ? `オウンゴール！` : pick([`ゴール！！　${scorer.name}！`, `決めた！　${scorer.name}のゴール！`, `ネットを揺らした！　${scorer.name}！`]), true);
  }

  // ---------------- セットプレー ----------------
  setBanner() {
    const p = this.pending;
    if (this.o.practice === 'fk') return;   // FK練習は毎回の表示を出さない
    if (p.shootout) {
      if (this.o.practice) return;
      const n = this.so.kicks[p.team.side].length + 1;
      this.ev('label', { text: `PK戦　${p.team.data.short}　${n}人目　${this.taker ? this.taker.name : ''}` });
      return;
    }
    const names = { kickoff: 'キックオフ', throwin: 'スローイン', corner: 'コーナーキック', goalkick: 'ゴールキック', freekick: p.indirect ? '間接フリーキック' : 'フリーキック', penalty: 'ペナルティキック' };
    if (p.type !== 'throwin' && p.type !== 'goalkick') this.ev('banner', { text: names[p.type], sub: p.team.data.name, small: p.type !== 'kickoff' && p.type !== 'penalty' });
    else this.ev('label', { text: names[p.type] });
  }

  arrange() {
    this.onStoppage();
    const pd = this.pending, A = pd.team, D = A.opp, b = this.ball;
    const d = A.dir;
    b.owner = null; b.vx = b.vy = b.vz = 0; b.spin = 0; b.inNet = 0; b.kick = null;
    this.pass = null; this.offSet = null; this.shotCharging = false;
    for (const p of this.all) {
      p.pose = 0; p.poseT = 0; p.busy = 0; p.slideT = 0; p.cutT = 0; p.cutCool = 0; p.diveT = 0; p.hands = false; p.cool = 0;
      p.vx = p.vz = p.wx = p.wz = 0; p.queued = null; p.wall = false; p.runT = -3;
    }
    let spot = { x: pd.x ?? 0, z: pd.z ?? 0 };
    if (pd.type === 'kickoff') spot = { x: 0, z: 0 };
    if (pd.type === 'penalty') spot = { x: d * (F.HL - F.spot), z: 0 };
    if (pd.type === 'corner') spot = { x: Math.sign(pd.x) * (F.HL - 0.4), z: Math.sign(pd.z) * (F.HW - 0.4) };
    if (pd.type === 'goalkick') spot = { x: -d * (F.HL - F.sixD), z: Math.sign(pd.z || 1) * 4.5 };
    if (pd.type === 'throwin') spot = { x: pd.x, z: Math.sign(pd.z) * (F.HW + 0.15) };
    b.x = spot.x; b.z = spot.z; b.y = BR;

    // 基本は陣形位置
    for (const t of this.teams) for (const p of t.players) {
      const sp = this.slotPos(p, t === A);
      p.x = sp.x; p.z = sp.z;
      if (p.isGK) { p.x = this.ownGoalX(t) + t.dir * 1.2; p.z = 0; }
    }

    const outfield = t => t.players.filter(p => !p.isGK);
    let taker;
    const inAttFrame = (t, u, z) => ({ x: t.dir * u, z: t.dir * z });

    if (pd.type === 'kickoff') {
      for (const t of this.teams) for (const p of t.players) {
        const f = FORMATIONS[t.formation][p.slot];
        let u = -Math.max(0.5, (0.5 - Math.min(f[1] * 0.85, 0.47)) * F.L);
        let z = f[2] * F.HW * 0.8 * t.dir;
        p.x = u * t.dir; p.z = z;
        if (t !== A && hyp(p.x, p.z) < F.circle + 0.6) { const m = hyp(p.x, p.z) || 1; p.x = p.x / m * (F.circle + 0.6); p.z = p.z / m * (F.circle + 0.6); }
      }
      const fw = outfield(A).sort((a, c) => FORMATIONS[A.formation][c.slot][1] - FORMATIONS[A.formation][a.slot][1]);
      taker = fw[0];
      taker.x = -d * 0.4; taker.z = 0.3;
      if (fw[1]) { fw[1].x = -d * 1.2; fw[1].z = -2.5 * d; }
    } else if (pd.type === 'penalty') {
      taker = pd.shootout ? this.soTaker(A) : outfield(A).sort((a, c) => c.stat('sht') - a.stat('sht'))[0];
      const gk = this.gk(D);
      if (gk) { gk.x = d * (F.HL - 0.2); gk.z = 0; }
      let i = 0;
      for (const t of this.teams) for (const p of t.players) {
        if (p === taker || p.isGK) continue;
        const u = F.HL - F.boxD - 2 - (i % 3) * 2.5, z = ((i % 7) - 3) * 3.2 + (t === A ? 1.2 : -1.2);
        p.x = d * u; p.z = z; i++;
      }
      taker.x = spot.x - d * 2.2; taker.z = spot.z;
      if (pd.shootout) {
        // 蹴らない選手はセンターサークルで肩を組んで待つ
        for (const t of this.teams) {
          const row = t.players.filter(p => p !== taker && p !== gk && !p.isGK);
          row.forEach((p, k) => { p.x = d * (t === this.teams[0] ? 0.6 : 2.0); p.z = (k - (row.length - 1) / 2) * 1.05; });
        }
        const og = this.gk(A);
        if (og) { og.x = d * (F.HL - 1.5); og.z = -(F.boxHW - 1); }
      }
    } else if (pd.type === 'corner') {
      taker = outfield(A).sort((a, c) => c.stat('pas') - a.stat('pas'))[0];
      const sz = Math.sign(spot.z);
      const attackSpots = [[5.5, -2.5], [8, 1.5], [11, -1], [7, 4], [13, 3], [19, 0]];
      const defSpots = [[4, -2.2], [6.5, 1], [9, -1], [7, 3.5], [11, 2], [4.5, 4], [12, -3.5]];
      const atk = outfield(A).filter(p => p !== taker).sort((a, c) => c.x * d - a.x * d);
      atk.slice(0, attackSpots.length).forEach((p, i) => { p.x = d * (F.HL - attackSpots[i][0]); p.z = attackSpots[i][1] * sz * 1.0; });
      const df = outfield(D).sort((a, c) => (a.x * -D.dir) - (c.x * -D.dir));
      df.slice(0, defSpots.length).forEach((p, i) => { p.x = d * (F.HL - defSpots[i][0]); p.z = defSpots[i][1] * sz; });
      const gk = this.gk(D); if (gk) { gk.x = d * (F.HL - 0.6); gk.z = sz * 0.8; }
      taker.x = spot.x + d * 0.5; taker.z = spot.z + sz * 0.6;
    } else if (pd.type === 'goalkick') {
      taker = this.gk(A) || outfield(A)[0];
      taker.x = spot.x - d * 1.6; taker.z = spot.z;
      for (const p of outfield(D)) if (this.inOwnBox({ team: A, x: p.x, z: p.z }, p.x, p.z)) p.x = -d * (F.HL - F.boxD - 1.5);
    } else if (pd.type === 'throwin') {
      taker = outfield(A).sort((a, c) => hyp(a.x - spot.x, a.z - spot.z) - hyp(c.x - spot.x, c.z - spot.z))[0];
      taker.x = spot.x; taker.z = spot.z + Math.sign(spot.z) * 0.35;
      for (const p of outfield(D)) if (hyp(p.x - spot.x, p.z - spot.z) < 3) p.z -= Math.sign(spot.z) * 3;
    } else if (pd.type === 'freekick') {
      const gx = d * F.HL, dg = hyp(gx - spot.x, spot.z);
      const direct = !pd.indirect && dg < 32;
      taker = direct ? outfield(A).sort((a, c) => c.stat('sht') - a.stat('sht'))[0]
        : outfield(A).sort((a, c) => hyp(a.x - spot.x, a.z - spot.z) - hyp(c.x - spot.x, c.z - spot.z))[0];
      for (const p of outfield(D)) {
        const dd = hyp(p.x - spot.x, p.z - spot.z);
        if (dd < F.circle) { const m = dd || 1; p.x = spot.x + (p.x - spot.x) / m * F.circle; p.z = spot.z + (p.z - spot.z) / m * F.circle; }
      }
      if (dg < 35) {
        const ux = (gx - spot.x) / dg, uz = (0 - spot.z) / dg;
        const n = dg < 22 ? 4 : 3;
        const wall = outfield(D).sort((a, c) => hyp(a.x - spot.x, a.z - spot.z) - hyp(c.x - spot.x, c.z - spot.z)).slice(0, n);
        wall.forEach((p, i) => {
          const off = (i - (n - 1) / 2) * 0.62 + (spot.z > 0 ? -0.5 : 0.5);
          p.x = spot.x + ux * F.circle - uz * off; p.z = spot.z + uz * F.circle + ux * off; p.wall = true;
          p.face = Math.atan2(-uz, -ux);
        });
        const atk = outfield(A).filter(p => p !== taker).sort((a, c) => c.x * d - a.x * d).slice(0, 4);
        atk.forEach((p, i) => { p.x = d * (F.HL - 9 - i * 1.5); p.z = (i - 1.5) * 4; });
      }
      taker.x = spot.x - Math.cos(Math.atan2(-spot.z, gx - spot.x)) * 1.8; taker.z = spot.z - Math.sin(Math.atan2(-spot.z, gx - spot.x)) * 1.8;
    }
    // オフサイド位置からの再開は不自然なので、セットプレー直前に整える
    for (const p of A.players) {
      if (p === taker || pd.type === 'corner' || pd.type === 'penalty') continue;
      const line = Math.max(0, ...D.players.map(q => q.x * d).sort((a, c) => c - a).slice(1, 2));
      if (p.x * d > line - 0.5 && p.x * d > 0 && pd.type !== 'throwin') p.x = (line - 1) * d;
    }
    if (this.o.practice === 'fk' && pd.type === 'freekick') {
      // FK練習：キッカー・壁・GK以外はボールから離れたところで待つ
      let i = 0;
      for (const t of this.teams) for (const p of t.players) {
        if (p === taker || p.wall || (p.isGK && t === D)) continue;
        p.x = spot.x - d * (14 + (i % 2) * 3); p.z = ((i % 10) - 4.5) * 4; i++;
      }
    }
    for (const p of this.all) { p.tx = p.x; p.tz = p.z; if (!p.wall) p.face = Math.atan2(b.z - p.z, b.x - p.x); }
    this.taker = taker;
    this.fromSet = pd.type;
    const into = Math.atan2(-spot.z * 0.3, (pd.type === 'goalkick' ? d : d) * 1);
    taker.face = pd.type === 'throwin' ? Math.atan2(-Math.sign(spot.z), 0) : Math.atan2(b.z - taker.z, b.x - taker.x);
    this.aim.x = Math.cos(taker.face); this.aim.z = Math.sin(taker.face);
    void into;
    if (pd.type === 'throwin') { taker.pose = 6; taker.poseT = 0; }
    if (A.human && !taker.isGK) { this.active = taker; this.ev('active', { p: taker }); }
    else if (A.human && taker.isGK) this.manualSwitchAny();
    else if (!this.active || !this.active.onPitch) this.manualSwitchAny();
    this.setDelay = A.human && !taker.isGK && !this.o.autoplay ? 1e9 : (pd.type === 'kickoff' ? 0.9 : pd.type === 'penalty' ? (pd.shootout ? 2.6 : 1.6) : 1.1 + rnd() * 0.8);
    this.penaltyGuess = 0;
  }

  holdSetBall() {
    const b = this.ball, t = this.taker;
    if (!t) return;
    if (this.pending.type === 'throwin') { b.x = t.x; b.z = Math.sign(t.z) * (F.HW - 0.2); b.y = 2.1; t.pose = 6; t.poseT = 0; }
    else { b.y = BR; }
    b.vx = b.vy = b.vz = 0;
  }

  setThink(p, inp, dt) {
    const pd = this.pending, A = pd.team;
    if (p === this.taker) {
      p.wx = p.wz = 0;
      if (A.human && !p.isGK && inp && !this.o.autoplay) return this.humanSet(p, inp, dt);
      if (this.stateT > this.setDelay) this.cpuSet(p);
      return;
    }
    // 他の選手は所定の位置で待つ
    this.steer(p, p.tx, p.tz, false, 0.6);
    if (pd.type === 'penalty' && p.isGK && p.team !== A && p.team.human && inp) {
      if (Math.abs(inp.y) > 0.3) this.penaltyGuess = Math.sign(inp.y);
      else if (Math.abs(inp.x) > 0.5) this.penaltyGuess = 0;
    }
  }

  humanSet(p, inp, dt) {
    const pd = this.pending;
    const m = hyp(inp.x, inp.y);
    if (m > 0.25) { this.aim.x = inp.x / m; this.aim.z = inp.y / m; }
    if (pd.type !== 'throwin') p.face = Math.atan2(this.aim.z, this.aim.x);
    const B = inp.btn, ax = this.aim.x, az = this.aim.z;
    const canShoot = pd.type === 'freekick' && !pd.indirect || pd.type === 'penalty';
    if (pd.type === 'penalty') {
      if (B.b2.pressed) this.shotCharging = true;
      if (B.b2.released && this.shotCharging) {
        this.shotCharging = false;
        this.penaltyKick(p, clamp(B.b2.held / 0.85, 0.2, 1), m > 0.25 ? inp.y : (rnd() - 0.5));
      }
      return;
    }
    if (B.b1.pressed) this.setKick(p, 'ground', ax, az);
    else if (B.b3.pressed) this.setKick(p, 'through', ax, az);
    else if (B.b4.pressed) this.setKick(p, 'lob', ax, az);
    else if (canShoot) {
      if (B.b2.pressed) this.shotCharging = true;
      if (B.b2.released && this.shotCharging) { this.shotCharging = false; this.shoot(p, clamp(B.b2.held / 0.85, 0.2, 1), m > 0.25 ? inp.y : null); }
    } else if (B.b2.pressed) this.setKick(p, 'lob', ax, az);
  }

  setKick(p, kind, ax, az) {
    const pd = this.pending;
    if (pd.type === 'throwin') {
      const q = this.findTarget(p, ax, az, 'lob', true) || this.findTarget(p, ax, az, 'lob', false);
      if (q && hyp(q.x - p.x, q.z - p.z) < 26) return this.execPass(p, q, 'throwin');
      const a = Math.atan2(az, ax);
      return this.kick(p, Math.cos(a) * 11, 3, Math.sin(a) * 11, 0, 'throwin', null);
    }
    // キックオフは前に誰もいないので、向きに味方がいなければ近くの味方へ
    this.doPass(p, kind, ax, az, pd.type !== 'kickoff');
  }

  penaltyKick(p, power, aim) {
    const gk = this.gk(p.team.opp);
    // CPUのGKは読みで跳ぶ
    if (gk && !gk.team.human) {
      const guess = pick([-1, 0, 1]);
      this.gkPenaltyDive(gk, guess);
    } else if (gk && gk.team.human) {
      this.gkPenaltyDive(gk, this.penaltyGuess);
    }
    this.shoot(p, power, aim);
  }

  gkPenaltyDive(gk, side) {
    if (!gk) return;
    const d = gk.team.dir;
    // 真ん中に残ると決めたGKもその場で構えたまま動かない（キックを見てから反応はしない）
    if (side === 0) { gk.diveT = 0.55; gk.busy = 0.9; gk.vx = gk.vz = gk.wx = gk.wz = 0; gk.face = d > 0 ? 0 : Math.PI; return; }
    gk.diveT = 0.9; gk.busy = 1.5;
    gk.face = d > 0 ? 0 : Math.PI;
    gk.pose = side * d > 0 ? 8 : 3; gk.poseT = 0;
    gk.vz = side * (3.2 + gk.stat('gk') * 1.5); gk.vx = 0; gk.wz = gk.vz; gk.wx = 0;
  }

  cpuSet(p) {
    const pd = this.pending, t = p.team, d = t.dir, b = this.ball;
    const gx = d * F.HL;
    switch (pd.type) {
      case 'kickoff': {
        const mates = t.players.filter(q => q !== p && !q.isGK).sort((a, c) => hyp(a.x - b.x, a.z - b.z) - hyp(c.x - b.x, c.z - b.z));
        return this.execPass(p, mates[0], 'ground');
      }
      case 'penalty': {
        const aim = pick([-0.85, -0.6, 0.6, 0.85, 0.1]);
        this.gkPenaltyDive(this.gk(t.opp), t.opp.human && !this.o.autoplay ? this.penaltyGuess : pick([-1, 0, 1]));
        return this.shoot(p, 0.55 + rnd() * 0.35, aim);
      }
      case 'corner': {
        const box = t.players.filter(q => q !== p && Math.abs(q.z) < F.boxHW && (q.x * d) > F.HL - F.boxD);
        if (box.length && rnd() < 0.8) return this.execPass(p, pick(box), 'lob');
        return this.execPass(p, this.findTarget(p, -d, -Math.sign(b.z), 'ground', false), 'ground');
      }
      case 'goalkick': {
        if (rnd() < 0.35) {
          const df = t.players.filter(q => !q.isGK && FORMATIONS[t.formation][q.slot][0] === 'DF');
          const q = df.sort((a, c) => this.laneBlock(t, b.x, b.z, a.x, a.z) - this.laneBlock(t, b.x, b.z, c.x, c.z))[0];
          if (q) return this.execPass(p, q, 'ground');
        }
        const fw = t.players.filter(q => !q.isGK).sort((a, c) => c.x * d - a.x * d).slice(0, 5);
        return this.execPass(p, pick(fw), 'punt');
      }
      case 'throwin': {
        const mates = t.players.filter(q => q !== p && !q.isGK && hyp(q.x - b.x, q.z - b.z) < 22)
          .sort((a, c) => this.laneBlock(t, b.x, b.z, a.x, a.z) - this.laneBlock(t, b.x, b.z, c.x, c.z));
        if (mates.length) return this.execPass(p, mates[0], 'throwin');
        return this.kick(p, d * 6, 3, -Math.sign(b.z) * 8, 0, 'throwin', null);
      }
      case 'freekick': {
        const dg = hyp(gx - b.x, b.z);
        if (!pd.indirect && dg < 30 && Math.abs(b.z) < 22 && rnd() < 0.75) {
          return this.shoot(p, 0.5 + rnd() * 0.3, pick([-0.85, 0.85]));
        }
        if (dg < 40) {
          const box = t.players.filter(q => q !== p && Math.abs(q.z) < F.boxHW && (q.x * d) > F.HL - F.boxD - 3);
          if (box.length) return this.execPass(p, pick(box), 'lob');
        }
        const q = this.findTarget(p, d, 0, 'ground', false);
        return this.execPass(p, q || t.players[1], 'ground');
      }
    }
  }

  // ---------------- PK戦 ----------------
  startShootout() {
    const first = rnd() < 0.5 ? 0 : 1;
    const order = this.teams.map(t => t.players.filter(p => !p.isGK).sort((a, c) => c.stat('sht') - a.stat('sht')));
    this.so = { score: [0, 0], kicks: [[], []], first, order, winner: -1 };
    this.ev('shootout', { first: this.teams[first] });
    this.comment('決着はPK戦へ', true);
    this.soSetup(this.teams[first]);
    this.goTo('stop', { type: 'penalty', team: this.teams[first], shootout: true });
  }

  // 蹴るチームが常に同じゴール（+x側）を狙うように向きを合わせる
  soSetup(A) { A.dir = 1; A.opp.dir = -1; }

  soTaker(t) {
    const o = this.so.order[t.side].filter(p => p.onPitch && !p.off);
    return o[this.so.kicks[t.side].length % o.length];
  }

  soWatch() {
    const b = this.ball, gk = this.gk(this.pending.team.opp);
    if (b.x > F.HL + BR) {
      const inGoal = Math.abs(b.z) < F.goalHW - BR * 0.5 && b.y < F.goalH;
      if (inGoal) { b.inNet = 1; b.netHit = false; }
      return this.soResult(inGoal);
    }
    if (gk) this.touchCheck(gk);
    const sp = hyp(b.vx, b.vz);
    const back = b.vx < -0.5 && b.x < F.HL - 3;
    if (b.owner || back || Math.abs(b.z) > F.HW || this.stateT > 3.5 || (this.stateT > 0.6 && sp < 0.6)) this.soResult(false);
  }

  soResult(scored) {
    const so = this.so, A = this.pending.team, i = A.side;
    so.kicks[i].push(scored);
    if (scored) so.score[i]++;
    const [ka, kb] = [so.kicks[0].length, so.kicks[1].length], [a, c] = so.score;
    const rem = k => Math.max(0, 5 - so.kicks[k].length);
    let w = -1;
    if (Math.min(ka, kb) < 5 || ka !== kb) {
      if (ka <= 5 && kb <= 5) { if (a + rem(0) < c) w = 1; else if (c + rem(1) < a) w = 0; }
    } else if (a !== c) w = a > c ? 0 : 1;
    const b = this.ball;
    const saved = !scored && !!((b.owner && b.owner.isGK) || (b.kick && b.kick.type === 'save'));
    this.ev('pk', { team: A, scored, saved, taker: this.taker });
    this.comment(scored ? pick([`${this.taker.name}、決めた！`, `${this.taker.name}、冷静に沈めた`]) : pick([`${this.taker.name}、外した！`, `${this.taker.name}のキックは決まらず`]), true);
    if (this.o.practice) {
      // PK練習：自分が蹴る番と守る番を交互に、終わりなく続ける
      const pr = this.pr;
      if (A.human) { pr.n++; if (scored) pr.ok++; } else { pr.gn++; if (!scored) pr.gok++; }
      this.ev('practice', { pr, scored, saved, team: A });
      this.goTo('stop', { type: 'penalty', team: A.opp, shootout: true });
      return;
    }
    if (w >= 0) {
      so.winner = w;
      this.goTo('stopEnd');
      return;
    }
    const fk = so.kicks[so.first].length, sk = so.kicks[1 - so.first].length;
    const next = this.teams[fk === sk ? so.first : 1 - so.first];
    this.goTo('stop', { type: 'penalty', team: next, shootout: true });
  }

  // ---------------- 練習モード ----------------
  startPractice() {
    const k = this.o.practice;
    this.pr = { kind: k, n: 0, ok: 0, gn: 0, gok: 0, streak: 0, best: 0, run: 0, total: 0 };
    this.halfEnd = 1e12; this.cpuSubTimes = [];
    const H = this.teams[0];
    if (k === 'pk') {
      const order = this.teams.map(t => t.players.filter(p => !p.isGK).sort((a, c) => c.stat('sht') - a.stat('sht')));
      this.so = { score: [0, 0], kicks: [[], []], first: 0, order, winner: -1, practice: true };
      this.soSetup(H);
      this.goTo('prep', { type: 'penalty', team: H, shootout: true });
    } else if (k === 'fk') this.goTo('prep', this.fkSpot());
    else this.goTo('prep', { type: 'kickoff', team: H });
  }

  // ゴールから18〜30m、正面から左右40°までのどこか（ペナルティエリアの外）
  fkSpot() {
    const H = this.teams[0], d = H.dir;
    let x, z;
    do {
      const dist = 18 + rnd() * 12, a = (rnd() * 2 - 1) * 0.7;
      x = d * (F.HL - dist * Math.cos(a)); z = dist * Math.sin(a);
    } while (F.HL - x * d < F.boxD + 1.5 && Math.abs(z) < F.boxHW + 1.5);
    return { type: 'freekick', team: H, x, z };
  }

  fkWatch() {
    const b = this.ball, A = this.pending.team, d = A.dir;
    if (b.x * d > F.HL + BR) {
      const inGoal = Math.abs(b.z) < F.goalHW - BR * 0.5 && b.y < F.goalH;
      if (inGoal) { b.inNet = d; b.netHit = false; }
      return this.fkResult(inGoal ? 'goal' : 'miss');
    }
    this.touchCheck(p => p.team !== A);
    if (b.owner) return this.fkResult(b.owner.isGK ? 'save' : 'wall');
    if (b.kick && b.kick.team !== A) {
      if (b.kick.type === 'save') { if (this.stateT > 1.2) return this.fkResult('save'); }
      else return this.fkResult('wall');
    }
    const sp = hyp(b.vx, b.vz);
    if (Math.abs(b.z) > F.HW || this.stateT > 4 || (this.stateT > 0.6 && sp < 0.6)) this.fkResult(b.kick && b.kick.type === 'save' ? 'save' : 'miss');
  }

  fkResult(res) {
    const pr = this.pr, ok = res === 'goal';
    pr.n++; if (ok) { pr.ok++; pr.run++; pr.best = Math.max(pr.best, pr.run); } else pr.run = 0;
    this.ev('practice', { pr, res, scored: ok });
    this.goTo('stop', this.fkSpot());
  }

  // パス回し：自陣の中央付近から自分のボールでやり直す
  prRestart() {
    const H = this.teams[0];
    return { type: 'freekick', team: H, x: -H.dir * 12, z: 0, indirect: true };
  }

  prPass(t) {
    if (this.o.practice !== 'pass' || !t.human) return;
    const pr = this.pr;
    pr.streak++; pr.total++; pr.best = Math.max(pr.best, pr.streak);
    this.ev('practice', { pr, pass: true });
  }

  prBreak() {
    const pr = this.pr;
    if (!pr || !pr.streak) return;
    const n = pr.streak; pr.streak = 0;
    this.ev('practice', { pr, broke: n });
  }

  // ---------------- 作戦 ----------------
  setTactic(t, k) {
    if (!TACTICS[k] || t.tactic === k) return;
    t.tactic = k;
    this.ev('tactic', { team: t, k, cpu: !t.human || !!this.o.autoplay });
  }

  // CPUの監督：終盤、負けていれば攻め、勝っていれば守る
  cpuTactics(dt) {
    if (this.o.practice) return;
    this.tacT = (this.tacT || 0) - dt;
    if (this.tacT > 0) return;
    this.tacT = 4;
    const min = this.clock / 60;
    for (const t of this.teams) {
      if (t.human && !this.o.autoplay) continue;
      const diff = t.stats.goals - t.opp.stats.goals;
      let k = 'normal';
      if (diff < 0 && (min >= 70 || (diff <= -2 && min >= 55))) k = 'attack';
      else if (diff < 0 && min >= 60) k = t.style === 'press' ? 'press' : 'attack';
      else if (diff > 0 && min >= 75) k = 'defend';
      else if (diff === 0 && min >= 84 && !this.o.knockout && t.style !== 'counter') k = 'attack';
      if (k !== t.tactic) this.setTactic(t, k);
    }
  }

  cpuSub(t, thr) {
    if (t.human || t.subsLeft <= 0) return;
    const tired = t.players.filter(p => !p.isGK && p.stamina < thr).sort((a, c) => a.stamina - c.stamina);
    for (const outP of tired.slice(0, 2)) {
      const inP = t.bench.find(q => q.role === outP.role && q.role !== 'GK') || t.bench.find(q => q.role !== 'GK' && !q.off);
      if (inP && t.subsLeft > 0) this.substitute(t, outP, inP);
    }
  }

  cpuSubs() {
    if (this.cpuSubTimes.length && this.clock > this.cpuSubTimes[0] && this.state === 'play') {
      // 次の中断時に交代
      this.pendingCpuSub = true; this.cpuSubTimes.shift();
    }
  }

  onStoppage() {
    if (this.pendingCpuSub) { this.pendingCpuSub = false; this.cpuSub(this.teams[1], 0.8); }
  }

  score() { return [this.teams[0].stats.goals, this.teams[1].stats.goals]; }
}

// 直近12秒の動きを記録してリプレイに使う
class Recorder {
  constructor(players) {
    this.players = players;
    this.N = 360; this.stride = 3 + players.length * 8;
    this.buf = new Float32Array(this.N * this.stride);
    this.head = 0; this.count = 0; this.acc = 0; this.total = 0;
  }
  capture(m, dt) {
    this.acc += dt;
    if (this.acc < 1 / 30) return;
    this.acc -= 1 / 30;
    const o = this.head * this.stride, B = this.buf, b = m.ball;
    B[o] = b.x; B[o + 1] = b.y; B[o + 2] = b.z;
    let k = o + 3;
    for (const p of this.players) {
      B[k] = p.x; B[k + 1] = p.z; B[k + 2] = p.face; B[k + 3] = p.phase; B[k + 4] = p.pose;
      B[k + 5] = p.poseT; B[k + 6] = p.speed || 0; B[k + 7] = p.onPitch ? 1 : 0;
      k += 8;
    }
    this.head = (this.head + 1) % this.N; this.count = Math.min(this.N, this.count + 1); this.total++;
  }
  // back: 何フレーム前か
  frame(back) {
    const i = (this.head - 1 - back + this.N * 2) % this.N;
    return i * this.stride;
  }
}
