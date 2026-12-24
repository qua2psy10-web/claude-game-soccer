// 効果音はすべてWeb Audioで合成する（音声ファイル不要）
// iPhoneのSafariは消音モード中のWeb Audioを止めるので、「メディア再生」として扱わせる
const SILENT_WAV = 'data:audio/wav;base64,UklGRvQHAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YdAHAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgA==';

export class Sound {
  constructor() { this.ctx = null; this.enabled = true; this.excite = 0; this.html = null; }

  // 画面に触れるたびに呼ぶ。止まっている音を再開させる
  unlock() {
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* 未対応 */ }
    if (!this.html) {
      try {
        const a = new Audio(SILENT_WAV);
        a.loop = true; a.setAttribute('playsinline', ''); a.preload = 'auto';
        this.html = a;
      } catch { /* 未対応 */ }
    }
    if (this.html && this.html.paused) this.html.play().catch(() => {});
    const c = this.ctx;
    if (!c) return;
    if (c.state !== 'running') c.resume().catch(() => {});
    // 1サンプルの無音を鳴らして再生を確定させる
    try { const b = c.createBuffer(1, 1, 22050); const s = c.createBufferSource(); s.buffer = b; s.connect(c.destination); s.start(0); } catch { /* 無視 */ }
  }

  init() {
    if (this.ctx) { this.unlock(); return; }
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* 未対応 */ }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try { this.ctx = new AC(); } catch { return; }
    this.unlock();
    const c = this.ctx;
    this.master = c.createGain();
    this.master.gain.value = this.enabled ? 0.9 : 0;
    this.master.connect(c.destination);

    // 観客のざわめき：ノイズを2系統のフィルタで鳴らし続ける
    const len = c.sampleRate * 3;
    const buf = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let last = 0;
      for (let i = 0; i < len; i++) { last = last * 0.97 + (Math.random() * 2 - 1) * 0.03; d[i] = last * 8 + (Math.random() * 2 - 1) * 0.15; }
    }
    this.noiseBuf = buf;
    this.crowdGain = c.createGain(); this.crowdGain.gain.value = 0.0;
    // 実況が話している間は観客の声を少し下げる
    this.duckGain = c.createGain(); this.duckGain.gain.value = 1;
    this.crowdGain.connect(this.duckGain).connect(this.master);
    const layer = (freq, q, g, rate) => {
      const src = c.createBufferSource();
      src.buffer = buf; src.loop = true; src.playbackRate.value = rate;
      const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = freq; bp.Q.value = q;
      const lg = c.createGain(); lg.gain.value = g;
      src.connect(bp).connect(lg).connect(this.crowdGain);
      src.start(0, Math.random() * 2);
      return bp;
    };
    this.crowdFilter = layer(600, 0.6, 1.0, 1);   // 歓声の中心
    layer(260, 0.9, 0.9, 0.83);                  // 低いどよめき
    this.crowdHigh = layer(1900, 1.2, 0.35, 1.13); // 高い声
    this.crowdBase = 0.34;
    this.chantOn = false; this.chantT = 4; this.beatT = 0;

    // 雨音：高い音域のノイズを流し続け、雨の日だけ聞こえるようにする
    const rs = c.createBufferSource(); rs.buffer = buf; rs.loop = true; rs.playbackRate.value = 1.7;
    const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 2400;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 6000;
    this.rainGain = c.createGain(); this.rainGain.gain.value = 0;
    rs.connect(hp).connect(lp).connect(this.rainGain).connect(this.master);
    rs.start(0, Math.random() * 2);
    this.setRain(this.rainOn);
  }

  setRain(on) {
    this.rainOn = !!on;
    if (this.rainGain) this.rainGain.gain.setTargetAtTime(on ? 0.15 : 0, this.ctx.currentTime, 0.6);
  }

  setEnabled(on) {
    this.enabled = on;
    if (this.html) { if (on) this.html.play().catch(() => {}); else this.html.pause(); }
    if (this.master) this.master.gain.setTargetAtTime(on ? 0.9 : 0, this.ctx.currentTime, 0.05);
  }

  duck(on) {
    if (!this.duckGain) return;
    this.duckGain.gain.setTargetAtTime(on ? 0.5 : 1, this.ctx.currentTime, 0.12);
  }

  // 0〜1：ゴール前に近いほど観客が沸く
  setExcitement(v, active = true) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const g = active ? this.crowdBase + v * 0.35 : 0.05;
    this.crowdGain.gain.setTargetAtTime(g, t, 0.4);
    this.crowdFilter.frequency.setTargetAtTime(500 + v * 500, t, 0.5);
    this.crowdHigh.frequency.setTargetAtTime(1700 + v * 900, t, 0.5);
  }

  _noise(dur, freq, q, gain, type = 'bandpass', attack = 0.005, when = 0) {
    const c = this.ctx, t = c.currentTime + when;
    const s = c.createBufferSource(); s.buffer = this.noiseBuf;
    const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(this.master);
    s.start(t, Math.random() * 2); s.stop(t + dur + 0.05);
    return { f, g, t };
  }

  _tone(freq, dur, gain, type = 'sine', when = 0, slideTo = null) {
    const c = this.ctx, t = c.currentTime + when;
    const o = c.createOscillator(); o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master); o.start(t); o.stop(t + dur + 0.05);
  }

  kick(power = 0.5) {
    if (!this.ctx) return;
    this._noise(0.08, 900 + power * 600, 0.8, 0.35 + power * 0.4);
    this._tone(110 + power * 40, 0.12, 0.4 + power * 0.3, 'sine', 0, 50);
  }

  whistle(kind = 'short') {
    if (!this.ctx) return;
    const pattern = kind === 'long' ? [[0, 0.9]] : kind === 'end' ? [[0, 0.35], [0.45, 0.35], [0.9, 1.1]] :
      kind === 'double' ? [[0, 0.2], [0.28, 0.45]] : [[0, 0.32]];
    for (const [w, d] of pattern) {
      const c = this.ctx, t = c.currentTime + w;
      const o = c.createOscillator(); o.type = 'square'; o.frequency.value = 2650;
      const lfo = c.createOscillator(); lfo.frequency.value = 34;
      const lg = c.createGain(); lg.gain.value = 140;
      lfo.connect(lg).connect(o.frequency);
      const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 2800; f.Q.value = 3;
      const g = c.createGain();
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.16, t + 0.02);
      g.gain.setValueAtTime(0.16, t + d - 0.05); g.gain.linearRampToValueAtTime(0, t + d);
      o.connect(f).connect(g).connect(this.master);
      o.start(t); lfo.start(t); o.stop(t + d + 0.05); lfo.stop(t + d + 0.05);
    }
  }

  post() {
    if (!this.ctx) return;
    this._tone(1150, 0.6, 0.25, 'triangle');
    this._tone(2420, 0.4, 0.12, 'sine');
    this.ooh();
  }

  net() { if (this.ctx) this._noise(0.35, 400, 0.5, 0.3, 'lowpass'); }

  ooh() {
    if (!this.ctx) return;
    const n = this._noise(1.6, 380, 1.5, 0.5, 'bandpass', 0.15);
    n.f.frequency.linearRampToValueAtTime(700, n.t + 0.5);
    n.f.frequency.linearRampToValueAtTime(300, n.t + 1.5);
  }

  cheer() {
    if (!this.ctx) return;
    for (let i = 0; i < 4; i++) {
      const n = this._noise(6, 400 + i * 550, 0.7, 0.65, 'bandpass', 0.25);
      n.f.frequency.linearRampToValueAtTime(900 + i * 700, n.t + 1);
      n.f.frequency.linearRampToValueAtTime(600 + i * 450, n.t + 5);
    }
    this.applause(5, 0.25);
    this.chantOn = true; this.chantT = 14; this.beatT = 3.5;
  }

  boo() {
    if (!this.ctx) return;
    const n = this._noise(1.4, 220, 2, 0.4, 'bandpass', 0.2);
    n.f.frequency.linearRampToValueAtTime(160, n.t + 1.3);
  }

  // 手拍子1回分（大勢の手拍子は少しずつずらして重ねる）
  _clap(when, gain, n = 10) {
    for (let i = 0; i < n; i++) this._noise(0.05, 1400 + Math.random() * 1400, 1.1, gain * (0.5 + Math.random() * 0.5), 'bandpass', 0.002, when + Math.random() * 0.035);
  }
  _drum(when, gain) {
    this._tone(78, 0.22, gain, 'sine', when, 46);
    this._noise(0.12, 180, 0.8, gain * 0.5, 'lowpass', 0.003, when);
  }

  applause(dur = 3, gain = 0.22) {
    if (!this.ctx) return;
    const n = Math.floor(dur * 45);
    for (let i = 0; i < n; i++) {
      const w = Math.random() * dur;
      const fade = 1 - w / dur;
      this._noise(0.05, 1500 + Math.random() * 1500, 1, gain * fade * (0.4 + Math.random() * 0.6), 'bandpass', 0.002, w);
    }
  }

  // シュートの瞬間に観客が沸く
  rise() {
    if (!this.ctx) return;
    for (let i = 0; i < 2; i++) {
      const n = this._noise(1.4, 450 + i * 700, 0.8, 0.42, 'bandpass', 0.25);
      n.f.frequency.linearRampToValueAtTime(800 + i * 900, n.t + 0.6);
    }
  }

  // 応援：太鼓と手拍子が波のように来る
  update(dt, playing) {
    if (!this.ctx) return;
    this.chantT -= dt;
    if (!playing) return;
    if (this.chantOn) {
      this.beatT -= dt;
      if (this.beatT <= 0) {
        // ドン・ドン・パン・パン・パン
        this._drum(0, 0.32); this._drum(0.4, 0.32);
        this._clap(0.8, 0.12); this._clap(1.0, 0.12); this._clap(1.2, 0.14);
        this.beatT = 1.6;
      }
      if (this.chantT <= 0) { this.chantOn = false; this.chantT = 12 + Math.random() * 18; }
    } else if (this.chantT <= 0) {
      this.chantOn = true; this.chantT = 10 + Math.random() * 8; this.beatT = 0;
    }
  }

  click() { if (this.ctx) this._tone(880, 0.06, 0.12, 'sine'); }
}
