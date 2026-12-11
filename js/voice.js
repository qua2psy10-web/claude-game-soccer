// 実況の音声：端末の読み上げ機能（Web Speech API）でしゃべらせる
// 名前は漢字のままだと読み間違えるので、ひらがなの読みを持っておく
const READ = {
  佐藤: 'さとう', 鈴木: 'すずき', 高橋: 'たかはし', 田中: 'たなか', 伊藤: 'いとう', 渡辺: 'わたなべ', 山本: 'やまもと', 中村: 'なかむら',
  小林: 'こばやし', 加藤: 'かとう', 吉田: 'よしだ', 山田: 'やまだ', 佐々木: 'ささき', 山口: 'やまぐち', 松本: 'まつもと', 井上: 'いのうえ',
  木村: 'きむら', 林: 'はやし', 清水: 'しみず', 山崎: 'やまざき', 森: 'もり', 池田: 'いけだ', 橋本: 'はしもと', 阿部: 'あべ',
  石川: 'いしかわ', 前田: 'まえだ', 藤田: 'ふじた', 小川: 'おがわ', 岡田: 'おかだ', 後藤: 'ごとう', 長谷川: 'はせがわ', 村上: 'むらかみ',
  近藤: 'こんどう', 石井: 'いしい', 坂本: 'さかもと', 遠藤: 'えんどう', 青木: 'あおき', 藤井: 'ふじい', 西村: 'にしむら', 福田: 'ふくだ',
  太田: 'おおた', 三浦: 'みうら', 岡本: 'おかもと', 松田: 'まつだ', 中川: 'なかがわ', 中野: 'なかの', 原田: 'はらだ', 小野: 'おの',
  竹内: 'たけうち', 金子: 'かねこ', 和田: 'わだ', 中山: 'なかやま', 石田: 'いしだ', 上田: 'うえだ', 森田: 'もりた', 原: 'はら',
  柴田: 'しばた', 酒井: 'さかい', 工藤: 'くどう', 横山: 'よこやま', 宮崎: 'みやざき', 宮本: 'みやもと', 内田: 'うちだ', 高木: 'たかぎ',
  安藤: 'あんどう', 谷口: 'たにぐち', 大野: 'おおの', 丸山: 'まるやま', 今井: 'いまい', 河野: 'こうの', 藤原: 'ふじわら', 小島: 'こじま',
  久保: 'くぼ', 松井: 'まつい', 千葉: 'ちば', 岩崎: 'いわさき', 桜井: 'さくらい', 野村: 'のむら', 菅原: 'すがわら', 平野: 'ひらの',
  大塚: 'おおつか', 杉山: 'すぎやま',
};
const TEAM_READ = {
  chk: ['ちくせいブレイブス', 'ブレイブス'], wan: ['わんがんユナイテッド', 'ユナイテッド'], hok: ['ほくれいアークティクス', 'アークティクス'],
  gur: ['ぐれんフェニックス', 'フェニックス'], mor: ['しんりんウッズ', 'ウッズ'], gin: ['ぎんろうウルブズ', 'ウルブズ'],
  sou: ['そうかいマリナーズ', 'マリナーズ'], kog: ['おうごんサンズ', 'サンズ'],
};
export const rd = name => READ[name] || name;
export const teamFull = t => (TEAM_READ[t.data.id] || [t.data.name])[0];
export const teamShort = t => (TEAM_READ[t.data.id] || [t.data.name, t.data.name])[1];
export const pick = a => a[Math.floor(Math.random() * a.length)];

export class Voice {
  constructor() {
    this.ss = typeof window !== 'undefined' ? window.speechSynthesis : null;
    this.enabled = true; this.voice = null; this.unlocked = false;
    this.pri = 0; this.speaking = false; this.lastEnd = 0; this.timers = [];
    this.onDuck = null;
    if (this.ss) {
      this.pickVoice();
      try { this.ss.addEventListener('voiceschanged', () => this.pickVoice()); } catch { /* 古い端末 */ }
    }
  }

  // 日本語の声を選ぶ。スポーツ実況らしく男性の声を優先
  pickVoice() {
    const vs = (this.ss.getVoices() || []).filter(v => /^ja/i.test(v.lang));
    const pref = ['Otoya', 'Hattori', 'Kyoko', 'O-ren'];
    this.voice = pref.map(n => vs.find(v => v.name.includes(n))).find(Boolean) || vs[0] || null;
  }

  // iPhoneでは最初の読み上げを画面のタップの中で始める必要がある
  unlock() {
    if (!this.ss || this.unlocked) return;
    this.unlocked = true;
    try {
      const u = new SpeechSynthesisUtterance(' ');
      u.volume = 0; u.lang = 'ja-JP';
      this.ss.speak(u);
    } catch { /* 未対応 */ }
  }

  get quietFor() { return this.speaking ? 0 : (performance.now() - this.lastEnd) / 1000; }

  // pri が高いものは話し中でも割り込む。低いものは話し中なら捨てる
  say(text, pri = 1, o = {}) {
    if (!this.ss || !this.enabled || !text) return false;
    if (this.speaking || this.ss.speaking) {
      if (pri <= this.pri) return false;
      this.ss.cancel();
    }
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'ja-JP';
    if (this.voice) u.voice = this.voice;
    u.rate = o.rate || 1.15; u.pitch = o.pitch || 1; u.volume = 1;
    const done = () => {
      if (this.cur !== u) return;
      this.speaking = false; this.pri = 0; this.lastEnd = performance.now();
      if (this.onDuck) this.onDuck(false);
    };
    u.onend = done; u.onerror = done;
    this.cur = u; this.speaking = true; this.pri = pri;
    if (this.onDuck) this.onDuck(true);
    try { this.ss.speak(u); } catch { done(); return false; }
    // 読み上げが始まらない端末でも止まったままにしない
    const guard = setTimeout(done, 1500 + text.length * 260);
    this.timers.push(guard);
    return true;
  }

  later(ms, fn) { this.timers.push(setTimeout(fn, ms)); }

  stop() {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
    if (this.ss) { try { this.ss.cancel(); } catch { /* 無視 */ } }
    this.speaking = false; this.pri = 0; this.cur = null; this.lastEnd = performance.now();
    if (this.onDuck) this.onDuck(false);
  }
}
