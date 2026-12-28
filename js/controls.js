// タッチ操作（左：バーチャルスティック／右：ボタン）とキーボード操作
export class Input {
  constructor(root) {
    this.x = 0; this.y = 0;               // スティック：右が+x、画面上が-y
    this.btn = {};                         // id -> {down, t, pressed, released, held}
    for (const id of ['b1', 'b2', 'b3', 'b4', 'dash']) this.btn[id] = { down: false, t: 0, pressed: false, released: false, held: 0 };
    this.joyId = null; this.keys = new Set();
    this.enabled = false;
    this.root = root;
    this.base = root.querySelector('#joyBase');
    this.knob = root.querySelector('#joyKnob');
    this.zone = root.querySelector('#joyZone');
    this.ptrBtn = new Map();
    this._bind();
  }

  _bind() {
    const z = this.zone;
    z.addEventListener('pointerdown', e => {
      if (this.joyId !== null) return;
      e.preventDefault();
      this.joyId = e.pointerId;
      const r = z.getBoundingClientRect();
      this.cx = e.clientX; this.cy = e.clientY;
      this.base.style.left = (e.clientX - r.left) + 'px';
      this.base.style.top = (e.clientY - r.top) + 'px';
      this.base.classList.add('on');
      this._moveJoy(e);
    });
    window.addEventListener('pointermove', e => { if (e.pointerId === this.joyId) this._moveJoy(e); });
    const endJoy = e => {
      if (e.pointerId === this.joyId) {
        this.joyId = null; this.jx = 0; this.jy = 0;
        this.knob.style.transform = 'translate(-50%,-50%)';
        this.base.classList.remove('on');
      }
      const id = this.ptrBtn.get(e.pointerId);
      if (id) { this.ptrBtn.delete(e.pointerId); this._release(id); }
    };
    window.addEventListener('pointerup', endJoy);
    window.addEventListener('pointercancel', endJoy);

    for (const el of this.root.querySelectorAll('[data-btn]')) {
      const id = el.dataset.btn;
      el.addEventListener('pointerdown', e => {
        e.preventDefault(); e.stopPropagation();
        this.ptrBtn.set(e.pointerId, id);
        this._press(id);
      });
    }

    const map = { KeyJ: 'b1', KeyK: 'b2', KeyL: 'b3', KeyI: 'b4', ShiftLeft: 'dash', ShiftRight: 'dash', Space: 'b1' };
    // 文字を入力している欄ではゲームの操作にしない
    const typing = e => e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
    window.addEventListener('keydown', e => {
      if (e.repeat || typing(e)) return;
      this.keys.add(e.code);
      if (map[e.code]) { this._press(map[e.code]); e.preventDefault(); }
    });
    window.addEventListener('keyup', e => {
      this.keys.delete(e.code);
      if (typing(e)) return;
      if (map[e.code]) this._release(map[e.code]);
    });
    window.addEventListener('blur', () => { this.keys.clear(); for (const id in this.btn) this._release(id); });
  }

  _moveJoy(e) {
    const R = 52;
    let dx = e.clientX - this.cx, dy = e.clientY - this.cy;
    const d = Math.hypot(dx, dy);
    if (d > R) { dx *= R / d; dy *= R / d; }
    this.knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
    const m = Math.hypot(dx, dy) / R;
    this.jx = m < 0.18 ? 0 : dx / R;
    this.jy = m < 0.18 ? 0 : dy / R;
  }

  _press(id) {
    const b = this.btn[id];
    if (!b || b.down) return;
    b.down = true; b.pressed = true; b.held = 0;
    this.root.querySelector(`[data-btn="${id}"]`)?.classList.add('down');
  }
  _release(id) {
    const b = this.btn[id];
    if (!b || !b.down) return;
    b.down = false; b.released = true;
    this.root.querySelector(`[data-btn="${id}"]`)?.classList.remove('down');
  }

  // 1フレームの最初に呼ぶ
  poll(dt) {
    let kx = 0, ky = 0;
    const k = this.keys;
    if (k.has('ArrowLeft') || k.has('KeyA')) kx -= 1;
    if (k.has('ArrowRight') || k.has('KeyD')) kx += 1;
    if (k.has('ArrowUp') || k.has('KeyW')) ky -= 1;
    if (k.has('ArrowDown') || k.has('KeyS')) ky += 1;
    if (kx || ky) { const m = Math.hypot(kx, ky); this.x = kx / m; this.y = ky / m; }
    else { this.x = this.jx || 0; this.y = this.jy || 0; }
    for (const id in this.btn) if (this.btn[id].down) this.btn[id].held += dt;
  }

  // シミュレーション側がエッジを読み終えたら消す
  consume() { for (const id in this.btn) { this.btn[id].pressed = false; this.btn[id].released = false; } }

  reset() {
    for (const id in this.btn) { const b = this.btn[id]; b.down = b.pressed = b.released = false; b.held = 0; }
    this.root.querySelectorAll('[data-btn].down').forEach(e => e.classList.remove('down'));
    this.joyId = null; this.jx = this.jy = 0; this.x = this.y = 0;
    this.base.classList.remove('on');
  }
}
