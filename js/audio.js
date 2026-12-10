// 効果音はすべてWeb Audioで合成する（音声ファイル不要）
export class Sound {
  constructor() { this.ctx = null; this.enabled = true; this.excite = 0; }

  init() {
    if (this.ctx) { this.ctx.resume?.(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try { this.ctx = new AC(); } catch { return; }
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
    const src = c.createBufferSource();
    src.buffer = buf; src.loop = true;
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 600; bp.Q.value = 0.6;
    this.crowdFilter = bp;
    this.crowdGain = c.createGain(); this.crowdGain.gain.value = 0.0;
    src.connect(bp).connect(this.crowdGain).connect(this.master);
    src.start();
    this.crowdBase = 0.22;
  }

  setEnabled(on) {
    this.enabled = on;
    if (this.master) this.master.gain.setTargetAtTime(on ? 0.9 : 0, this.ctx.currentTime, 0.05);
  }

  // 0〜1：ゴール前に近いほど観客が沸く
  setExcitement(v, active = true) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const g = active ? this.crowdBase + v * 0.25 : 0.05;
    this.crowdGain.gain.setTargetAtTime(g, t, 0.4);
    this.crowdFilter.frequency.setTargetAtTime(500 + v * 500, t, 0.5);
  }

  _noise(dur, freq, q, gain, type = 'bandpass', attack = 0.005) {
    const c = this.ctx, t = c.currentTime;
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
    for (let i = 0; i < 3; i++) {
      const n = this._noise(4.5, 700 + i * 500, 0.7, 0.6, 'bandpass', 0.3);
      n.f.frequency.linearRampToValueAtTime(1200 + i * 600, n.t + 1);
    }
  }

  boo() {
    if (!this.ctx) return;
    const n = this._noise(1.4, 220, 2, 0.4, 'bandpass', 0.2);
    n.f.frequency.linearRampToValueAtTime(160, n.t + 1.3);
  }

  click() { if (this.ctx) this._tone(880, 0.06, 0.12, 'sine'); }
}
